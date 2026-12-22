import {
  MAX_TEACHER_LOANS_LIMIT,
  MEB_DEFAULT_SETTINGS,
  type CancelReservationResponse,
  type CheckoutRequestParsed,
  type CheckoutResponse,
  type CloseLoanAsLostRequestParsed,
  type CloseLoanAsLostResponse,
  type ComputedLoanStatus,
  type CreateReservationParsed,
  type CreateReservationResponse,
  type LoanDetailDto,
  type LoansListQuery,
  type PaginatedLoansResponse,
  type PaginatedTeachersResponse,
  type PaginatedReservationsResponse,
  type RenewLoanRequestParsed,
  type RenewLoanResponse,
  type ReservationDto,
  type ReservationsListQuery,
  type ReturnRequestParsed,
  type ReturnResponse,
  type TeachersListQuery,
  type UserRole,
} from "@farabi/shared";
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import {
  auditLogs,
  catalogRecords,
  copies,
  libraryCards,
  libraryUnits,
  loans,
  memberships,
  readingEntries,
  reservations,
  schoolMaterials,
  schools,
  shelfLocations,
  students,
  users,
  type FarabiDatabase,
} from "../../db/index";
import { transactionWithDeadlockRetry } from "../../db/transaction";
import { AppError } from "../../errors";
import {
  escapeIlikePattern,
  loanWasReturned,
  searchMatches,
  studentMatches,
} from "../inventory-helpers";

type DbTransaction = Parameters<Parameters<FarabiDatabase["transaction"]>[0]>[0];
type DbExecutor = FarabiDatabase | DbTransaction;

const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

export interface CirculationPolicy {
  /** Per student. */
  readonly maxActiveLoans: number;
  readonly maxTeacherLoans: number;
  readonly loanPeriodDays: number;
  readonly maxRenewals: number;
  readonly reservationHoldHours: number;
  readonly blockCheckoutWhenOverdue: boolean;
}

export interface ActorContext {
  readonly userId: string;
  readonly schoolId: string;
  readonly role: UserRole;
}

function addDays(base: Date, days: number): Date {
  return new Date(base.getTime() + days * MS_PER_DAY);
}

function addHours(base: Date, hours: number): Date {
  return new Date(base.getTime() + hours * MS_PER_HOUR);
}

/**
 * Computes the MEB academic year label (e.g. "2026-2027") from a timestamp.
 * August through December belong to YYYY-(YYYY+1); January through July belong to (YYYY-1)-YYYY.
 */
export function computeAcademicYear(date: Date): string {
  const year = date.getUTCFullYear();
  const monthIndex = date.getUTCMonth();
  if (monthIndex >= 7) {
    return `${year}-${year + 1}`;
  }
  return `${year - 1}-${year}`;
}

function isUniqueViolationError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  if ("code" in err && (err as { code?: unknown }).code === "23505") {
    return true;
  }
  if ("cause" in err) {
    return isUniqueViolationError((err as { cause?: unknown }).cause);
  }
  return false;
}

async function getDbNow(executor: DbExecutor): Promise<Date> {
  const res = await executor.execute<{ now: Date | string }>(
    sql`SELECT NOW() AS now`,
  );
  const rawNow = res.rows[0]?.now;
  return rawNow instanceof Date ? rawNow : new Date(rawNow ?? Date.now());
}

/** The teachers' limit in `schools.settings_json`, for lending and for the settings page alike. */
export function resolveMaxTeacherLoans(
  settings: Readonly<Record<string, unknown>>,
): number {
  const stored = settings.maxTeacherLoans;
  return typeof stored === "number" && stored >= 1
    ? Math.min(MAX_TEACHER_LOANS_LIMIT, Math.floor(stored))
    : MEB_DEFAULT_SETTINGS.maxTeacherLoans;
}

export async function resolveSchoolPolicy(
  executor: DbExecutor,
  schoolId: string,
): Promise<CirculationPolicy> {
  const rows = await executor
    .select({ settingsJson: schools.settingsJson })
    .from(schools)
    .where(eq(schools.id, schoolId))
    .limit(1);

  const raw = (rows[0]?.settingsJson ?? {}) as Record<string, unknown>;

  const maxActiveLoans =
    typeof raw.maxActiveLoans === "number" && raw.maxActiveLoans >= 1
      ? Math.floor(raw.maxActiveLoans)
      : typeof raw.maxStudentLoans === "number" && raw.maxStudentLoans >= 1
        ? Math.floor(raw.maxStudentLoans)
        : MEB_DEFAULT_SETTINGS.maxStudentLoans;

  const loanPeriodDays =
    typeof raw.loanPeriodDays === "number" && raw.loanPeriodDays >= 1
      ? Math.floor(raw.loanPeriodDays)
      : typeof raw.loanDays === "number" && raw.loanDays >= 1
        ? Math.floor(raw.loanDays)
        : 14;

  const maxRenewals =
    typeof raw.maxRenewals === "number" && raw.maxRenewals >= 0
      ? Math.floor(raw.maxRenewals)
      : MEB_DEFAULT_SETTINGS.maxRenewals;

  const reservationHoldHours =
    typeof raw.reservationHoldHours === "number" &&
    raw.reservationHoldHours >= 1
      ? Math.floor(raw.reservationHoldHours)
      : MEB_DEFAULT_SETTINGS.reservationHoldHours;

  const blockCheckoutWhenOverdue =
    typeof raw.blockCheckoutWhenOverdue === "boolean"
      ? raw.blockCheckoutWhenOverdue
      : true;

  return {
    maxActiveLoans,
    maxTeacherLoans: resolveMaxTeacherLoans(raw),
    loanPeriodDays,
    maxRenewals,
    reservationHoldHours,
    blockCheckoutWhenOverdue,
  };
}

function computeLoanStatusAndOverdue(
  dueAt: Date,
  returnedAt: Date | null,
  lostAt: Date | null,
  now: Date,
): {
  status: ComputedLoanStatus;
  isOverdue: boolean;
  overdueDays: number;
} {
  if (returnedAt !== null) {
    const status = lostAt !== null ? "lost" : "returned";
    return { status, isOverdue: false, overdueDays: 0 };
  }
  const diffMs = now.getTime() - dueAt.getTime();
  if (diffMs > 0) {
    return {
      status: "overdue",
      isOverdue: true,
      overdueDays: Math.max(1, Math.floor(diffMs / MS_PER_DAY)),
    };
  }
  return { status: "active", isOverdue: false, overdueDays: 0 };
}

async function fetchLoanDetailById(
  executor: DbExecutor,
  schoolId: string,
  loanId: string,
  now: Date,
): Promise<LoanDetailDto> {
  const rows = await executor
    .select({
      id: loans.id,
      copyId: loans.copyId,
      assetNumber: copies.assetNumber,
      schoolMaterialId: copies.schoolMaterialId,
      materialTitle: catalogRecords.title,
      materialAuthor: catalogRecords.author,
      materialIsbn: catalogRecords.isbn,
      studentId: loans.studentId,
      studentFirstName: students.firstName,
      studentLastName: students.lastName,
      studentSchoolNumber: students.schoolNumber,
      studentGrade: students.grade,
      studentSection: students.section,
      teacherUserId: loans.borrowerUserId,
      teacherFullName: users.fullName,
      checkedOutBy: loans.checkedOutBy,
      returnedTo: loans.returnedTo,
      academicYear: loans.academicYear,
      loanedAt: loans.loanedAt,
      dueAt: loans.dueAt,
      returnedAt: loans.returnedAt,
      lostAt: loans.lostAt,
      renewalCount: loans.renewalCount,
    })
    .from(loans)
    .innerJoin(
      copies,
      and(eq(copies.schoolId, loans.schoolId), eq(copies.id, loans.copyId)),
    )
    .innerJoin(
      schoolMaterials,
      and(
        eq(schoolMaterials.schoolId, copies.schoolId),
        eq(schoolMaterials.id, copies.schoolMaterialId),
      ),
    )
    .innerJoin(
      catalogRecords,
      eq(catalogRecords.id, schoolMaterials.catalogRecordId),
    )
    .leftJoin(
      students,
      and(
        eq(students.schoolId, loans.schoolId),
        eq(students.id, loans.studentId),
      ),
    )
    .leftJoin(users, eq(users.id, loans.borrowerUserId))
    .where(and(eq(loans.schoolId, schoolId), eq(loans.id, loanId)))
    .limit(1);

  const row = rows[0];
  if (!row) {
    throw new AppError(404, "LOAN_NOT_FOUND", "Ödünç kaydı bulunamadı.");
  }

  const computed = computeLoanStatusAndOverdue(
    row.dueAt,
    row.returnedAt,
    row.lostAt,
    now,
  );
  const studentFullName =
    row.studentFirstName !== null && row.studentLastName !== null
      ? `${row.studentFirstName} ${row.studentLastName}`
      : null;

  return {
    id: row.id,
    copyId: row.copyId,
    assetNumber: row.assetNumber,
    schoolMaterialId: row.schoolMaterialId,
    materialTitle: row.materialTitle,
    materialAuthor: row.materialAuthor,
    materialIsbn: row.materialIsbn,
    studentId: row.studentId,
    studentFullName,
    studentSchoolNumber: row.studentSchoolNumber,
    studentGrade: row.studentGrade,
    studentSection: row.studentSection,
    teacherUserId: row.teacherUserId,
    teacherFullName: row.teacherFullName,
    checkedOutBy: row.checkedOutBy,
    returnedTo: row.returnedTo,
    academicYear: row.academicYear,
    loanedAt: row.loanedAt.toISOString(),
    dueAt: row.dueAt.toISOString(),
    returnedAt: row.returnedAt ? row.returnedAt.toISOString() : null,
    lostAt: row.lostAt ? row.lostAt.toISOString() : null,
    renewalCount: row.renewalCount,
    status: computed.status,
    isOverdue: computed.isOverdue,
    overdueDays: computed.overdueDays,
  };
}

async function fetchReservationDtoById(
  executor: DbExecutor,
  schoolId: string,
  reservationId: string,
): Promise<ReservationDto> {
  const rows = await executor
    .select({
      id: reservations.id,
      schoolMaterialId: reservations.schoolMaterialId,
      materialTitle: catalogRecords.title,
      materialAuthor: catalogRecords.author,
      materialIsbn: catalogRecords.isbn,
      studentId: reservations.studentId,
      studentFirstName: students.firstName,
      studentLastName: students.lastName,
      studentSchoolNumber: students.schoolNumber,
      assignedCopyId: reservations.assignedCopyId,
      assignedCopyAssetNumber: copies.assetNumber,
      queuePosition: reservations.queuePosition,
      status: reservations.status,
      expiresAt: reservations.expiresAt,
      createdAt: reservations.createdAt,
    })
    .from(reservations)
    .innerJoin(
      schoolMaterials,
      and(
        eq(schoolMaterials.schoolId, reservations.schoolId),
        eq(schoolMaterials.id, reservations.schoolMaterialId),
      ),
    )
    .innerJoin(
      catalogRecords,
      eq(catalogRecords.id, schoolMaterials.catalogRecordId),
    )
    .innerJoin(
      students,
      and(
        eq(students.schoolId, reservations.schoolId),
        eq(students.id, reservations.studentId),
      ),
    )
    .leftJoin(
      copies,
      and(
        eq(copies.schoolId, reservations.schoolId),
        eq(copies.id, reservations.assignedCopyId),
      ),
    )
    .where(
      and(
        eq(reservations.schoolId, schoolId),
        eq(reservations.id, reservationId),
      ),
    )
    .limit(1);

  const row = rows[0];
  if (!row) {
    throw new AppError(
      404,
      "RESERVATION_NOT_FOUND",
      "Rezervasyon kaydı bulunamadı.",
    );
  }

  return {
    id: row.id,
    schoolMaterialId: row.schoolMaterialId,
    materialTitle: row.materialTitle,
    materialAuthor: row.materialAuthor,
    materialIsbn: row.materialIsbn,
    studentId: row.studentId,
    studentFullName: `${row.studentFirstName} ${row.studentLastName}`,
    studentSchoolNumber: row.studentSchoolNumber,
    assignedCopyId: row.assignedCopyId,
    assignedCopyAssetNumber: row.assignedCopyAssetNumber,
    queuePosition: row.queuePosition,
    status: row.status,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

async function findCallerStudentRecord(
  executor: DbExecutor,
  schoolId: string,
  userId: string,
): Promise<{ id: string; isActive: boolean } | null> {
  const rows = await executor
    .select({ id: students.id, isActive: students.isActive })
    .from(students)
    .where(and(eq(students.schoolId, schoolId), eq(students.userId, userId)))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Promotes the oldest 'waiting' FIFO reservation of an active student onto the given physical copy,
 * or marks the copy 'available' if no waiting reservation exists or the copy/material is not loanable.
 * Assumes the caller holds FOR UPDATE locks on both `copies` and `school_materials` inside `tx`.
 */
async function promoteNextWaitingOrReleaseCopyInTx(
  tx: DbTransaction,
  params: {
    schoolId: string;
    actorUserId: string | null;
    copy: {
      id: string;
      assetNumber: string;
      schoolMaterialId: string;
      loanStatus: string;
      condition: "good" | "damaged" | "under_repair";
    };
    isMaterialLoanable: boolean;
    now: Date;
    policy: CirculationPolicy;
    trigger: string;
  },
): Promise<{
  nextLoanStatus: "available" | "reserved";
  promotedReservationId: string | null;
}> {
  if (params.copy.condition === "good" && params.isMaterialLoanable) {
    const waitingRows = await tx
      .select({ id: reservations.id, studentId: reservations.studentId })
      .from(reservations)
      .innerJoin(
        students,
        and(
          eq(students.schoolId, reservations.schoolId),
          eq(students.id, reservations.studentId),
        ),
      )
      .where(
        and(
          eq(reservations.schoolId, params.schoolId),
          eq(reservations.schoolMaterialId, params.copy.schoolMaterialId),
          eq(reservations.status, "waiting"),
          eq(students.isActive, true),
        ),
      )
      .orderBy(
        asc(reservations.createdAt),
        asc(reservations.queuePosition),
        asc(reservations.id),
      )
      .limit(1)
      // Students are locked before copies elsewhere, so locking them here could deadlock.
      .for("update", { of: reservations });

    const nextWaiting = waitingRows[0];
    if (nextWaiting) {
      const holdExpiresAt = addHours(
        params.now,
        params.policy.reservationHoldHours,
      );

      await tx
        .update(reservations)
        .set({
          status: "ready",
          assignedCopyId: params.copy.id,
          expiresAt: holdExpiresAt,
        })
        .where(
          and(
            eq(reservations.schoolId, params.schoolId),
            eq(reservations.id, nextWaiting.id),
          ),
        );

      await tx
        .update(copies)
        .set({
          loanStatus: "reserved",
          condition: params.copy.condition,
          updatedAt: params.now,
        })
        .where(
          and(
            eq(copies.schoolId, params.schoolId),
            eq(copies.id, params.copy.id),
          ),
        );

      await tx.insert(auditLogs).values({
        schoolId: params.schoolId,
        actorUserId: params.actorUserId,
        action: "RESERVATION_READY",
        entityType: "reservation",
        entityId: nextWaiting.id,
        metadataJson: {
          schoolMaterialId: params.copy.schoolMaterialId,
          studentId: nextWaiting.studentId,
          assignedCopyId: params.copy.id,
          assetNumber: params.copy.assetNumber,
          expiresAt: holdExpiresAt.toISOString(),
          trigger: params.trigger,
        },
      });

      return {
        nextLoanStatus: "reserved",
        promotedReservationId: nextWaiting.id,
      };
    }
  }

  await tx
    .update(copies)
    .set({
      loanStatus: "available",
      condition: params.copy.condition,
      updatedAt: params.now,
    })
    .where(
      and(eq(copies.schoolId, params.schoolId), eq(copies.id, params.copy.id)),
    );

  return {
    nextLoanStatus: "available",
    promotedReservationId: null,
  };
}

/**
 * Locks titles FOR UPDATE, in id order. Whoever puts copies of a title on the shelf must hold this
 * lock before inserting them: an insert takes a weaker lock on the title, and raising that one later
 * deadlocks when two requests do it at once.
 */
export async function lockSchoolMaterialsInTx(
  tx: DbTransaction,
  schoolId: string,
  schoolMaterialIds: string[],
) {
  if (schoolMaterialIds.length === 0) {
    return [];
  }
  return tx
    .select({
      id: schoolMaterials.id,
      isLoanable: schoolMaterials.isLoanable,
      deletedAt: schoolMaterials.deletedAt,
    })
    .from(schoolMaterials)
    .where(
      and(
        eq(schoolMaterials.schoolId, schoolId),
        inArray(schoolMaterials.id, schoolMaterialIds),
      ),
    )
    .orderBy(asc(schoolMaterials.id))
    .for("update");
}

/**
 * Offers copies that have just become available (added, restored or imported) to the reservation
 * queues of their titles, in the given order. Copies nobody waits for stay on the shelf.
 * The caller must hold the locks of `lockSchoolMaterialsInTx` on the titles, and on any copy that
 * other transactions can already see.
 */
export async function offerAvailableCopiesToQueueInTx(
  tx: DbTransaction,
  params: {
    schoolId: string;
    actorUserId: string;
    lockedMaterials: Awaited<ReturnType<typeof lockSchoolMaterialsInTx>>;
    copies: readonly (typeof copies.$inferSelect)[];
    trigger: string;
  },
): Promise<void> {
  const loanableMaterialIds = params.lockedMaterials
    .filter((material) => material.isLoanable && material.deletedAt === null)
    .map((material) => material.id);
  if (loanableMaterialIds.length === 0 || params.copies.length === 0) {
    return;
  }

  // No reservation can be added while the titles are locked, so an empty queue stays empty.
  const queuedRows = await tx
    .selectDistinct({ schoolMaterialId: reservations.schoolMaterialId })
    .from(reservations)
    .where(
      and(
        eq(reservations.schoolId, params.schoolId),
        inArray(reservations.schoolMaterialId, loanableMaterialIds),
        eq(reservations.status, "waiting"),
      ),
    );
  if (queuedRows.length === 0) {
    return;
  }
  const queuedMaterialIds = new Set(queuedRows.map((r) => r.schoolMaterialId));

  const now = await getDbNow(tx);
  const policy = await resolveSchoolPolicy(tx, params.schoolId);
  for (const copy of params.copies) {
    if (queuedMaterialIds.has(copy.schoolMaterialId)) {
      await promoteNextWaitingOrReleaseCopyInTx(tx, {
        schoolId: params.schoolId,
        actorUserId: params.actorUserId,
        copy,
        isMaterialLoanable: true,
        now,
        policy,
        trigger: params.trigger,
      });
    }
  }
}

/**
 * Lazily expires any 'ready' reservations whose hold window (`expires_at < NOW()`) has elapsed
 * inside an active database transaction. For each expired hold, either promotes the next FIFO
 * 'waiting' reservation or releases the copy back to 'available'.
 */
export async function expireStaleReadyReservationsInTx(
  tx: DbTransaction,
  params: {
    schoolId: string;
    actorUserId: string | null;
    schoolMaterialId?: string;
    copyId?: string;
    now?: Date;
    policy?: CirculationPolicy;
  },
): Promise<number> {
  const now = params.now ?? (await getDbNow(tx));
  const policy =
    params.policy ?? (await resolveSchoolPolicy(tx, params.schoolId));

  const conditions: SQL[] = [
    eq(reservations.schoolId, params.schoolId),
    eq(reservations.status, "ready"),
    isNotNull(reservations.expiresAt),
    lt(reservations.expiresAt, now),
  ];

  if (params.schoolMaterialId) {
    conditions.push(
      eq(reservations.schoolMaterialId, params.schoolMaterialId),
    );
  }
  if (params.copyId) {
    conditions.push(eq(reservations.assignedCopyId, params.copyId));
  }

  const candidateRows = await tx
    .select({
      id: reservations.id,
      schoolMaterialId: reservations.schoolMaterialId,
      assignedCopyId: reservations.assignedCopyId,
    })
    .from(reservations)
    .where(and(...conditions))
    .orderBy(asc(reservations.createdAt), asc(reservations.id));

  if (candidateRows.length === 0) {
    return 0;
  }

  let expiredCount = 0;

  for (const candidate of candidateRows) {
    // Follow strict lock hierarchy: copies -> school_materials -> reservations
    let lockedCopy: {
      id: string;
      assetNumber: string;
      schoolMaterialId: string;
      loanStatus: "available" | "loaned" | "reserved" | "lost" | "withdrawn";
      condition: "good" | "damaged" | "under_repair";
      deletedAt: Date | null;
    } | null = null;

    if (candidate.assignedCopyId) {
      const copyRows = await tx
        .select({
          id: copies.id,
          assetNumber: copies.assetNumber,
          schoolMaterialId: copies.schoolMaterialId,
          loanStatus: copies.loanStatus,
          condition: copies.condition,
          deletedAt: copies.deletedAt,
        })
        .from(copies)
        .where(
          and(
            eq(copies.schoolId, params.schoolId),
            eq(copies.id, candidate.assignedCopyId),
          ),
        )
        .limit(1)
        .for("update");
      lockedCopy = copyRows[0] ?? null;
    }

    const materialRows = await tx
      .select({
        id: schoolMaterials.id,
        isLoanable: schoolMaterials.isLoanable,
        deletedAt: schoolMaterials.deletedAt,
      })
      .from(schoolMaterials)
      .where(
        and(
          eq(schoolMaterials.schoolId, params.schoolId),
          eq(schoolMaterials.id, candidate.schoolMaterialId),
        ),
      )
      .limit(1)
      .for("update");

    const lockedMaterial = materialRows[0];

    const resRows = await tx
      .select()
      .from(reservations)
      .where(
        and(
          eq(reservations.schoolId, params.schoolId),
          eq(reservations.id, candidate.id),
        ),
      )
      .limit(1)
      .for("update");

    const lockedRes = resRows[0];
    if (
      !lockedRes ||
      lockedRes.status !== "ready" ||
      !lockedRes.expiresAt ||
      lockedRes.expiresAt.getTime() >= now.getTime()
    ) {
      continue;
    }

    await tx
      .update(reservations)
      .set({ status: "expired" })
      .where(
        and(
          eq(reservations.schoolId, params.schoolId),
          eq(reservations.id, lockedRes.id),
        ),
      );

    await tx.insert(auditLogs).values({
      schoolId: params.schoolId,
      actorUserId: params.actorUserId,
      action: "RESERVATION_EXPIRED",
      entityType: "reservation",
      entityId: lockedRes.id,
      metadataJson: {
        schoolMaterialId: lockedRes.schoolMaterialId,
        studentId: lockedRes.studentId,
        assignedCopyId: lockedRes.assignedCopyId,
        expiredAt: now.toISOString(),
      },
    });

    expiredCount += 1;

    if (
      lockedCopy &&
      lockedCopy.deletedAt === null &&
      lockedCopy.loanStatus === "reserved"
    ) {
      const isMaterialLoanable = Boolean(
        lockedMaterial &&
          lockedMaterial.isLoanable &&
          lockedMaterial.deletedAt === null,
      );
      await promoteNextWaitingOrReleaseCopyInTx(tx, {
        schoolId: params.schoolId,
        actorUserId: params.actorUserId,
        copy: lockedCopy,
        isMaterialLoanable,
        now,
        policy,
        trigger: "hold_expired",
      });
    }
  }

  return expiredCount;
}

/**
 * Runs lazy hold expiration in its own committed transaction so expired holds remain expired
 * even when a subsequent business check throws a 409/422 error.
 */
export async function expireStaleReadyReservations(
  db: FarabiDatabase,
  params: {
    schoolId: string;
    actorUserId: string | null;
    schoolMaterialId?: string;
    copyId?: string;
    assetNumber?: string;
  },
): Promise<number> {
  return transactionWithDeadlockRetry(db, async (tx) => {
    let targetCopyId = params.copyId;
    let targetMaterialId = params.schoolMaterialId;

    if (!targetMaterialId && (params.copyId || params.assetNumber)) {
      const copyLookupConditions: SQL[] = [
        eq(copies.schoolId, params.schoolId),
        isNull(copies.deletedAt),
      ];
      if (params.copyId) {
        copyLookupConditions.push(eq(copies.id, params.copyId));
      } else if (params.assetNumber) {
        copyLookupConditions.push(eq(copies.assetNumber, params.assetNumber));
      }

      const found = await tx
        .select({
          id: copies.id,
          schoolMaterialId: copies.schoolMaterialId,
        })
        .from(copies)
        .where(and(...copyLookupConditions))
        .limit(1);

      if (found[0]) {
        targetCopyId = found[0].id;
        targetMaterialId = found[0].schoolMaterialId;
      } else {
        return 0;
      }
    }

    return expireStaleReadyReservationsInTx(tx, {
      schoolId: params.schoolId,
      actorUserId: params.actorUserId,
      schoolMaterialId: targetMaterialId,
      copyId: targetCopyId,
    });
  });
}

// ============================================================================
// Circulation Service Operations
// ============================================================================

/** Names a borrowing teacher in the audit log, next to `studentId`, which is null for them. */
function borrowingTeacher(loan: { borrowerUserId: string | null }) {
  return loan.borrowerUserId !== null
    ? { borrowerUserId: loan.borrowerUserId }
    : {};
}

/** Finds the student by card, id or school number and locks their row. */
async function lockCheckoutStudentInTx(
  tx: DbTransaction,
  schoolId: string,
  input: CheckoutRequestParsed,
) {
  let targetStudentId: string | undefined = input.studentId;

  if (input.studentCardCode !== undefined) {
    const cardRows = await tx
      .select({
        id: libraryCards.id,
        studentId: libraryCards.studentId,
        status: libraryCards.status,
      })
      .from(libraryCards)
      .where(
        and(
          eq(libraryCards.schoolId, schoolId),
          eq(libraryCards.cardToken, input.studentCardCode),
        ),
      )
      .limit(1);

    const card = cardRows[0];
    if (!card) {
      throw new AppError(
        404,
        "CARD_NOT_FOUND",
        "Öğrenci kütüphane kartı bulunamadı.",
      );
    }
    if (card.status !== "active") {
      throw new AppError(
        403,
        "CARD_REVOKED",
        "Bu öğrenci kütüphane kartı iptal edilmiş. Lütfen geçerli bir kart okutun.",
      );
    }
    targetStudentId = card.studentId;
  }

  const studentConditions: SQL[] = [eq(students.schoolId, schoolId)];
  if (targetStudentId !== undefined) {
    studentConditions.push(eq(students.id, targetStudentId));
  } else if (input.schoolNumber !== undefined) {
    studentConditions.push(eq(students.schoolNumber, input.schoolNumber));
  }

  const lockedStudents = await tx
    .select()
    .from(students)
    .where(and(...studentConditions))
    .limit(1)
    .for("update");

  const student = lockedStudents[0];
  if (!student) {
    throw new AppError(
      404,
      "STUDENT_NOT_FOUND",
      "Öğrenci kaydı bulunamadı.",
    );
  }
  if (!student.isActive) {
    throw new AppError(
      409,
      "STUDENT_INACTIVE",
      "Pasif durumdaki öğrenciye kitap ödünç verilemez.",
    );
  }
  return student;
}

/** Locks the teacher's membership, which stands for the teacher in this school. */
async function lockTeacherInTx(
  tx: DbTransaction,
  schoolId: string,
  teacherUserId: string,
): Promise<{ userId: string }> {
  const [teacher] = await tx
    .select({
      userId: memberships.userId,
      isActive: sql<boolean>`${memberships.isActive} AND ${users.isActive}`,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.schoolId, schoolId),
        eq(memberships.userId, teacherUserId),
        eq(memberships.role, "teacher"),
      ),
    )
    .limit(1)
    .for("update", { of: memberships });
  if (!teacher) {
    throw new AppError(404, "TEACHER_NOT_FOUND", "Öğretmen kaydı bulunamadı.");
  }
  if (!teacher.isActive) {
    throw new AppError(
      409,
      "TEACHER_INACTIVE",
      "Pasif durumdaki öğretmene kitap ödünç verilemez.",
    );
  }
  return teacher;
}

export async function checkoutCopy(
  db: FarabiDatabase,
  actor: ActorContext,
  input: CheckoutRequestParsed,
): Promise<CheckoutResponse & { loan: LoanDetailDto }> {
  // Pre-expire any stale hold in a standalone committed transaction first.
  await expireStaleReadyReservations(db, {
    schoolId: actor.schoolId,
    actorUserId: actor.userId,
    copyId: input.copyId,
    assetNumber: input.assetNumber,
  });

  try {
    return await transactionWithDeadlockRetry(db, async (tx) => {
      const now = await getDbNow(tx);
      const policy = await resolveSchoolPolicy(tx, actor.schoolId);

      // 1. Resolve the borrower and lock their row FOR UPDATE to serialize concurrent checkouts
      const teacher =
        input.teacherUserId !== undefined
          ? await lockTeacherInTx(tx, actor.schoolId, input.teacherUserId)
          : null;
      const student = teacher
        ? null
        : await lockCheckoutStudentInTx(tx, actor.schoolId, input);

      // 2. Resolve & lock copies row FOR UPDATE
      const copyConditions: SQL[] = [
        eq(copies.schoolId, actor.schoolId),
        isNull(copies.deletedAt),
      ];
      if (input.copyId !== undefined) {
        copyConditions.push(eq(copies.id, input.copyId));
      } else if (input.assetNumber !== undefined) {
        copyConditions.push(eq(copies.assetNumber, input.assetNumber));
      }

      const [target] = await tx
        .select({ id: copies.id, schoolMaterialId: copies.schoolMaterialId })
        .from(copies)
        .where(and(...copyConditions))
        .limit(1);

      // The student may take another copy than the one held for them, which is then released below.
      // Both are locked here, in id order, because copies are locked before their title.
      const [ownHold] = target && student
        ? await tx
            .select({ copyId: reservations.assignedCopyId })
            .from(reservations)
            .where(
              and(
                eq(reservations.schoolId, actor.schoolId),
                eq(reservations.schoolMaterialId, target.schoolMaterialId),
                eq(reservations.studentId, student.id),
                eq(reservations.status, "ready"),
              ),
            )
            .limit(1)
        : [];

      const lockCopies = (copyIds: string[]) =>
        tx
          .select()
          .from(copies)
          .where(
            and(
              eq(copies.schoolId, actor.schoolId),
              inArray(copies.id, copyIds),
              isNull(copies.deletedAt),
            ),
          )
          .orderBy(asc(copies.id))
          .for("update");
      const lockedCopies = target
        ? await lockCopies([
            target.id,
            ...(ownHold?.copyId ? [ownHold.copyId] : []),
          ])
        : [];

      let copy = lockedCopies.find((row) => row.id === target?.id);
      if (!copy) {
        throw new AppError(404, "COPY_NOT_FOUND", "Kitap nüshası bulunamadı.");
      }

      // 3. Load & lock school_materials row
      const materialRows = await tx
        .select()
        .from(schoolMaterials)
        .where(
          and(
            eq(schoolMaterials.schoolId, actor.schoolId),
            eq(schoolMaterials.id, copy.schoolMaterialId),
            isNull(schoolMaterials.deletedAt),
          ),
        )
        .limit(1)
        .for("update");

      const material = materialRows[0];
      if (!material) {
        throw new AppError(
          404,
          "MATERIAL_NOT_FOUND",
          "Materyal kaydı bulunamadı.",
        );
      }

      // Run in-transaction lazy hold expiration if copy is currently reserved
      if (copy.loanStatus === "reserved") {
        const expired = await expireStaleReadyReservationsInTx(tx, {
          schoolId: actor.schoolId,
          actorUserId: actor.userId,
          schoolMaterialId: copy.schoolMaterialId,
          copyId: copy.id,
          now,
          policy,
        });
        if (expired > 0) {
          const refreshed = await tx
            .select()
            .from(copies)
            .where(
              and(eq(copies.schoolId, actor.schoolId), eq(copies.id, copy.id)),
            )
            .limit(1);
          if (refreshed[0]) {
            copy = refreshed[0];
          }
        }
      }

      if (!material.isLoanable) {
        throw new AppError(
          422,
          "MATERIAL_NOT_LOANABLE",
          "Bu materyal (başvuru kaynağı veya süreli yayın) ödünç verilemez.",
        );
      }

      // 4. Check physical condition and circulation status
      if (copy.loanStatus === "loaned") {
        throw new AppError(
          409,
          "COPY_ALREADY_LOANED",
          "Bu kitap nüshası şu anda başka bir kullanıcıya ödünç verilmiş.",
        );
      }

      if (
        copy.condition !== "good" ||
        copy.loanStatus === "lost" ||
        copy.loanStatus === "withdrawn"
      ) {
        throw new AppError(
          409,
          "COPY_UNAVAILABLE",
          "Bu kitap nüshası fiziksel durumu veya kayıp/ayıklanma statüsü nedeniyle ödünç verilemez.",
        );
      }

      let matchingReadyReservationId: string | null = null;

      if (copy.loanStatus === "reserved") {
        const readyRows = await tx
          .select()
          .from(reservations)
          .where(
            and(
              eq(reservations.schoolId, actor.schoolId),
              eq(reservations.schoolMaterialId, copy.schoolMaterialId),
              eq(reservations.status, "ready"),
              eq(reservations.assignedCopyId, copy.id),
            ),
          )
          .orderBy(asc(reservations.createdAt), asc(reservations.id))
          .limit(1)
          .for("update");

        const readyRes = readyRows[0];
        if (readyRes && readyRes.studentId !== student?.id) {
          throw new AppError(
            409,
            "COPY_RESERVED_FOR_ANOTHER",
            "Bu kitap nüshası rezervasyon sırasındaki başka bir öğrenci için ayrılmıştır.",
          );
        }
        if (readyRes) {
          matchingReadyReservationId = readyRes.id;
        }
      }

      // 5. Inspect the borrower's active loans (serialized via the lock on their row)
      const activeLoans = await tx
        .select({
          id: loans.id,
          dueAt: loans.dueAt,
          schoolMaterialId: copies.schoolMaterialId,
        })
        .from(loans)
        .innerJoin(
          copies,
          and(eq(copies.schoolId, loans.schoolId), eq(copies.id, loans.copyId)),
        )
        .where(
          and(
            eq(loans.schoolId, actor.schoolId),
            student
              ? eq(loans.studentId, student.id)
              : eq(loans.borrowerUserId, teacher!.userId),
            isNull(loans.returnedAt),
          ),
        );

      const maxLoans = student ? policy.maxActiveLoans : policy.maxTeacherLoans;
      if (activeLoans.length >= maxLoans) {
        throw new AppError(
          409,
          "MAX_ACTIVE_LOANS_EXCEEDED",
          `${student ? "Öğrenci" : "Öğretmen"} aynı anda en fazla ${maxLoans} kitap ödünç alabilir.`,
        );
      }

      if (
        policy.blockCheckoutWhenOverdue &&
        activeLoans.some((l) => l.dueAt.getTime() < now.getTime())
      ) {
        throw new AppError(
          409,
          student ? "STUDENT_HAS_OVERDUE_LOAN" : "TEACHER_HAS_OVERDUE_LOAN",
          `${student ? "Öğrencinin" : "Öğretmenin"} iade süresi geçmiş kitabı bulunduğu için yeni ödünç işlemi yapılamaz.`,
        );
      }

      if (
        activeLoans.some(
          (l) => l.schoolMaterialId === copy.schoolMaterialId,
        )
      ) {
        throw new AppError(
          409,
          student
            ? "STUDENT_ALREADY_HAS_MATERIAL"
            : "TEACHER_ALREADY_HAS_MATERIAL",
          `${student ? "Öğrencide" : "Öğretmende"} bu materyalin başka bir nüshası zaten ödünçte bulunuyor.`,
        );
      }

      // 6. Insert loan, mark copy 'loaned', fulfill active reservation (if any), and write audit log
      const dueAt = addDays(now, policy.loanPeriodDays);
      const academicYear = computeAcademicYear(now);

      const insertedLoans = await tx
        .insert(loans)
        .values({
          schoolId: actor.schoolId,
          copyId: copy.id,
          studentId: student?.id ?? null,
          borrowerUserId: teacher?.userId ?? null,
          checkedOutBy: actor.userId,
          academicYear,
          loanedAt: now,
          dueAt,
          renewalCount: 0,
        })
        .returning({ id: loans.id });

      const newLoanId = insertedLoans[0]?.id;
      if (!newLoanId) {
        throw new AppError(
          500,
          "LOAN_CREATE_FAILED",
          "Ödünç kaydı oluşturulamadı.",
        );
      }

      await tx
        .update(copies)
        .set({
          loanStatus: "loaned",
          updatedAt: now,
        })
        .where(
          and(eq(copies.schoolId, actor.schoolId), eq(copies.id, copy.id)),
        );

      let releasedCopyId: string | null = null;

      if (student && matchingReadyReservationId === null) {
        // Also fulfill if student had a waiting reservation for this material when a new copy became available
        const ownActiveRes = await tx
          .select({
            id: reservations.id,
            status: reservations.status,
            assignedCopyId: reservations.assignedCopyId,
          })
          .from(reservations)
          .where(
            and(
              eq(reservations.schoolId, actor.schoolId),
              eq(reservations.schoolMaterialId, copy.schoolMaterialId),
              eq(reservations.studentId, student.id),
              inArray(reservations.status, ["waiting", "ready"]),
            ),
          )
          .limit(1)
          .for("update");
        if (ownActiveRes[0]) {
          matchingReadyReservationId = ownActiveRes[0].id;
          if (
            ownActiveRes[0].status === "ready" &&
            ownActiveRes[0].assignedCopyId !== copy.id
          ) {
            releasedCopyId = ownActiveRes[0].assignedCopyId;
          }
        }
      }

      if (matchingReadyReservationId !== null) {
        await tx
          .update(reservations)
          .set({
            status: "fulfilled",
            assignedCopyId: copy.id,
          })
          .where(
            and(
              eq(reservations.schoolId, actor.schoolId),
              eq(reservations.id, matchingReadyReservationId),
            ),
          );
      }

      if (releasedCopyId !== null) {
        const releasedCopy =
          lockedCopies.find((row) => row.id === releasedCopyId) ??
          // Only if a return assigned it while this request waited for the title.
          (await lockCopies([releasedCopyId]))[0];
        if (releasedCopy?.loanStatus === "reserved") {
          await promoteNextWaitingOrReleaseCopyInTx(tx, {
            schoolId: actor.schoolId,
            actorUserId: actor.userId,
            copy: releasedCopy,
            isMaterialLoanable: material.isLoanable,
            now,
            policy,
            trigger: "other_copy_checked_out",
          });
        }
      }

      await tx.insert(auditLogs).values({
        schoolId: actor.schoolId,
        actorUserId: actor.userId,
        action: "LOAN_CHECKOUT",
        entityType: "loan",
        entityId: newLoanId,
        metadataJson: {
          copyId: copy.id,
          assetNumber: copy.assetNumber,
          schoolMaterialId: copy.schoolMaterialId,
          studentId: student?.id ?? null,
          ...borrowingTeacher({ borrowerUserId: teacher?.userId ?? null }),
          dueAt: dueAt.toISOString(),
          fulfilledReservationId: matchingReadyReservationId,
          ...(releasedCopyId !== null ? { releasedCopyId } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
        },
      });

      // Auto-sync checked out book into student's personal 'currently_reading' shelf.
      // Never overwrite 'read', 'dnf', or existing page progress.
      if (student?.userId) {
        const [existingEntry] = await tx
          .select({
            id: readingEntries.id,
            shelf: readingEntries.shelf,
            startedAt: readingEntries.startedAt,
          })
          .from(readingEntries)
          .where(
            and(
              eq(readingEntries.schoolId, actor.schoolId),
              eq(readingEntries.userId, student.userId),
              eq(readingEntries.schoolMaterialId, copy.schoolMaterialId),
            ),
          )
          .limit(1);

        if (!existingEntry) {
          const [catRow] = await tx
            .select({ pageCount: catalogRecords.pageCount })
            .from(catalogRecords)
            .where(eq(catalogRecords.id, material.catalogRecordId))
            .limit(1);

          await tx
            .insert(readingEntries)
            .values({
              schoolId: actor.schoolId,
              userId: student.userId,
              schoolMaterialId: copy.schoolMaterialId,
              shelf: "currently_reading",
              currentPage: 0,
              totalPages: catRow?.pageCount ?? null,
              startedAt: now,
              createdAt: now,
              updatedAt: now,
            })
            .onConflictDoNothing();
        } else if (existingEntry.shelf === "want_to_read") {
          await tx
            .update(readingEntries)
            .set({
              shelf: "currently_reading",
              startedAt: existingEntry.startedAt ?? now,
              updatedAt: now,
            })
            .where(
              and(
                eq(readingEntries.schoolId, actor.schoolId),
                eq(readingEntries.userId, student.userId),
                eq(readingEntries.id, existingEntry.id),
              ),
            );
        }
      }

      const loanDto = await fetchLoanDetailById(
        tx,
        actor.schoolId,
        newLoanId,
        now,
      );

      return {
        loan: loanDto,
        fulfilledReservationId: matchingReadyReservationId,
      };
    });
  } catch (err) {
    if (isUniqueViolationError(err)) {
      throw new AppError(
        409,
        "COPY_ALREADY_LOANED",
        "Bu kitap nüshası şu anda başka bir kullanıcıya ödünç verilmiş.",
      );
    }
    throw err;
  }
}

export async function returnCopy(
  db: FarabiDatabase,
  actor: ActorContext,
  input: ReturnRequestParsed,
): Promise<ReturnResponse & { loan: LoanDetailDto }> {
  return transactionWithDeadlockRetry(db, async (tx) => {
    const now = await getDbNow(tx);
    const policy = await resolveSchoolPolicy(tx, actor.schoolId);

    // 1. Lock copies row FOR UPDATE
    const copyConditions: SQL[] = [
      eq(copies.schoolId, actor.schoolId),
      isNull(copies.deletedAt),
    ];
    if (input.copyId !== undefined) {
      copyConditions.push(eq(copies.id, input.copyId));
    } else if (input.assetNumber !== undefined) {
      copyConditions.push(eq(copies.assetNumber, input.assetNumber));
    }

    const lockedCopies = await tx
      .select()
      .from(copies)
      .where(and(...copyConditions))
      .limit(1)
      .for("update");

    const copy = lockedCopies[0];
    if (!copy) {
      throw new AppError(404, "COPY_NOT_FOUND", "Kitap nüshası bulunamadı.");
    }

    // 2. Lock active loan FOR UPDATE
    const activeLoanRows = await tx
      .select()
      .from(loans)
      .where(
        and(
          eq(loans.schoolId, actor.schoolId),
          eq(loans.copyId, copy.id),
          isNull(loans.returnedAt),
        ),
      )
      .limit(1)
      .for("update");

    const activeLoan = activeLoanRows[0];
    if (!activeLoan) {
      throw new AppError(
        409,
        "COPY_NOT_LOANED",
        "Bu kitap nüshası için aktif bir ödünç kaydı bulunmuyor.",
      );
    }

    // 3. Lock school_materials row FOR UPDATE & expire any stale ready holds on other copies
    const materialRows = await tx
      .select()
      .from(schoolMaterials)
      .where(
        and(
          eq(schoolMaterials.schoolId, actor.schoolId),
          eq(schoolMaterials.id, copy.schoolMaterialId),
        ),
      )
      .limit(1)
      .for("update");

    const material = materialRows[0];

    await expireStaleReadyReservationsInTx(tx, {
      schoolId: actor.schoolId,
      actorUserId: actor.userId,
      schoolMaterialId: copy.schoolMaterialId,
      now,
      policy,
    });

    // 4. Mark loan returned
    await tx
      .update(loans)
      .set({
        returnedAt: now,
        returnedTo: actor.userId,
      })
      .where(
        and(eq(loans.schoolId, actor.schoolId), eq(loans.id, activeLoan.id)),
      );

    // 5. Apply optional condition update and run FIFO promotion if loanable
    const effectiveCondition = input.condition ?? copy.condition;
    const isMaterialLoanable = Boolean(
      material && material.isLoanable && material.deletedAt === null,
    );

    const { nextLoanStatus, promotedReservationId } =
      await promoteNextWaitingOrReleaseCopyInTx(tx, {
        schoolId: actor.schoolId,
        actorUserId: actor.userId,
        copy: {
          id: copy.id,
          assetNumber: copy.assetNumber,
          schoolMaterialId: copy.schoolMaterialId,
          loanStatus: copy.loanStatus,
          condition: effectiveCondition,
        },
        isMaterialLoanable,
        now,
        policy,
        trigger: "loan_return",
      });

    // 6. Log LOAN_RETURN
    await tx.insert(auditLogs).values({
      schoolId: actor.schoolId,
      actorUserId: actor.userId,
      action: "LOAN_RETURN",
      entityType: "loan",
      entityId: activeLoan.id,
      metadataJson: {
        copyId: copy.id,
        assetNumber: copy.assetNumber,
        schoolMaterialId: copy.schoolMaterialId,
        studentId: activeLoan.studentId,
        ...borrowingTeacher(activeLoan),
        condition: effectiveCondition,
        nextLoanStatus,
        promotedReservationId,
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
      },
    });

    const loanDto = await fetchLoanDetailById(
      tx,
      actor.schoolId,
      activeLoan.id,
      now,
    );

    const promotedReservation =
      promotedReservationId !== null
        ? await fetchReservationDtoById(
            tx,
            actor.schoolId,
            promotedReservationId,
          )
        : null;

    let shelfLocation: ReturnResponse["copy"]["shelfLocation"] = null;
    if (copy.shelfLocationId) {
      const [shelfRow] = await tx
        .select({
          id: shelfLocations.id,
          code: shelfLocations.code,
          label: shelfLocations.label,
          unitName: libraryUnits.name,
        })
        .from(shelfLocations)
        .innerJoin(
          libraryUnits,
          and(
            eq(libraryUnits.id, shelfLocations.libraryUnitId),
            eq(libraryUnits.schoolId, shelfLocations.schoolId),
          ),
        )
        .where(
          and(
            eq(shelfLocations.id, copy.shelfLocationId),
            eq(shelfLocations.schoolId, actor.schoolId),
          ),
        )
        .limit(1);
      if (shelfRow) {
        shelfLocation = {
          id: shelfRow.id,
          code: shelfRow.code,
          label: shelfRow.label ?? null,
          unitName: shelfRow.unitName,
        };
      }
    }

    return {
      loan: loanDto,
      copy: {
        id: copy.id,
        schoolMaterialId: copy.schoolMaterialId,
        unitId: copy.unitId,
        assetNumber: copy.assetNumber,
        loanStatus: nextLoanStatus,
        condition: effectiveCondition,
        shelfLocation,
        updatedAt: now.toISOString(),
      },
      promotedReservation,
    };
  });
}

export async function renewLoan(
  db: FarabiDatabase,
  actor: ActorContext,
  loanId: string,
  input: RenewLoanRequestParsed,
): Promise<RenewLoanResponse> {
  return transactionWithDeadlockRetry(db, async (tx) => {
    const now = await getDbNow(tx);
    const policy = await resolveSchoolPolicy(tx, actor.schoolId);

    const initialLoanRows = await tx
      .select({
        id: loans.id,
        copyId: loans.copyId,
        studentId: loans.studentId,
      })
      .from(loans)
      .where(and(eq(loans.schoolId, actor.schoolId), eq(loans.id, loanId)))
      .limit(1);

    const initialLoan = initialLoanRows[0];
    if (!initialLoan) {
      throw new AppError(404, "LOAN_NOT_FOUND", "Ödünç kaydı bulunamadı.");
    }

    if (actor.role === "student") {
      const callerStudent = await findCallerStudentRecord(
        tx,
        actor.schoolId,
        actor.userId,
      );
      if (!callerStudent || initialLoan.studentId !== callerStudent.id) {
        throw new AppError(
          403,
          "FORBIDDEN",
          "Yalnızca kendi ödünç aldığınız kitapların süresini uzatabilirsiniz.",
        );
      }
    }

    // Lock in canonical hierarchy: copies -> loans -> school_materials
    const lockedCopyRows = await tx
      .select()
      .from(copies)
      .where(
        and(
          eq(copies.schoolId, actor.schoolId),
          eq(copies.id, initialLoan.copyId),
        ),
      )
      .limit(1)
      .for("update");

    const copy = lockedCopyRows[0];
    if (!copy || copy.deletedAt !== null) {
      throw new AppError(404, "COPY_NOT_FOUND", "Kitap nüshası bulunamadı.");
    }

    const lockedLoanRows = await tx
      .select()
      .from(loans)
      .where(and(eq(loans.schoolId, actor.schoolId), eq(loans.id, loanId)))
      .limit(1)
      .for("update");

    const loan = lockedLoanRows[0];
    if (!loan) {
      throw new AppError(404, "LOAN_NOT_FOUND", "Ödünç kaydı bulunamadı.");
    }
    if (loan.returnedAt !== null) {
      throw new AppError(
        409,
        "LOAN_ALREADY_RETURNED",
        "Kapatılmış bir ödünç kaydının süresi uzatılamaz.",
      );
    }

    await tx
      .select({ id: schoolMaterials.id })
      .from(schoolMaterials)
      .where(
        and(
          eq(schoolMaterials.schoolId, actor.schoolId),
          eq(schoolMaterials.id, copy.schoolMaterialId),
        ),
      )
      .limit(1)
      .for("update");

    await expireStaleReadyReservationsInTx(tx, {
      schoolId: actor.schoolId,
      actorUserId: actor.userId,
      schoolMaterialId: copy.schoolMaterialId,
      now,
      policy,
    });

    if (loan.renewalCount >= policy.maxRenewals) {
      throw new AppError(
        409,
        "RENEWAL_LIMIT_REACHED",
        `Bu ödünç kaydı için maksimum uzatma sınırına (${policy.maxRenewals}) ulaşıldı.`,
      );
    }

    if (loan.dueAt.getTime() < now.getTime()) {
      throw new AppError(
        409,
        "OVERDUE_RENEWAL_BLOCKED",
        "İade süresi geçmiş kitapların ödünç süresi uzatılamaz.",
      );
    }

    const waitingReservations = await tx
      .select({ id: reservations.id })
      .from(reservations)
      .innerJoin(
        students,
        and(
          eq(students.schoolId, reservations.schoolId),
          eq(students.id, reservations.studentId),
        ),
      )
      .where(
        and(
          eq(reservations.schoolId, actor.schoolId),
          eq(reservations.schoolMaterialId, copy.schoolMaterialId),
          eq(reservations.status, "waiting"),
          eq(students.isActive, true),
        ),
      )
      .limit(1);

    if (waitingReservations.length > 0) {
      throw new AppError(
        409,
        "RENEWAL_BLOCKED_BY_RESERVATION",
        "Bu kitap için sırada bekleyen rezervasyon bulunduğundan süre uzatılamaz.",
      );
    }

    const baseDate =
      loan.dueAt.getTime() > now.getTime() ? loan.dueAt : now;
    const nextDueAt = addDays(baseDate, policy.loanPeriodDays);
    const nextRenewalCount = loan.renewalCount + 1;

    await tx
      .update(loans)
      .set({
        dueAt: nextDueAt,
        renewalCount: nextRenewalCount,
      })
      .where(and(eq(loans.schoolId, actor.schoolId), eq(loans.id, loan.id)));

    await tx.insert(auditLogs).values({
      schoolId: actor.schoolId,
      actorUserId: actor.userId,
      action: "LOAN_RENEWED",
      entityType: "loan",
      entityId: loan.id,
      metadataJson: {
        copyId: copy.id,
        assetNumber: copy.assetNumber,
        previousDueAt: loan.dueAt.toISOString(),
        newDueAt: nextDueAt.toISOString(),
        renewalCount: nextRenewalCount,
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
      },
    });

    const loanDto = await fetchLoanDetailById(
      tx,
      actor.schoolId,
      loan.id,
      now,
    );

    return { loan: loanDto };
  });
}

/**
 * Closes an open loan whose book will not come back and marks the copy lost. The reservation queue
 * is left alone: it moves on when a copy of the title becomes available, this one included.
 */
export async function closeLoanAsLost(
  db: FarabiDatabase,
  actor: ActorContext,
  loanId: string,
  input: CloseLoanAsLostRequestParsed,
): Promise<CloseLoanAsLostResponse> {
  return transactionWithDeadlockRetry(db, async (tx) => {
    const now = await getDbNow(tx);
    const ownLoan = and(
      eq(loans.schoolId, actor.schoolId),
      eq(loans.id, loanId),
    );

    const [target] = await tx
      .select({ copyId: loans.copyId })
      .from(loans)
      .where(ownLoan)
      .limit(1);
    if (!target) {
      throw new AppError(404, "LOAN_NOT_FOUND", "Ödünç kaydı bulunamadı.");
    }

    // Lock in canonical hierarchy: copies -> loans, like a return of the same book.
    const ownCopy = and(
      eq(copies.schoolId, actor.schoolId),
      eq(copies.id, target.copyId),
    );
    await tx.select({ id: copies.id }).from(copies).where(ownCopy).for("update");
    const [loan] = await tx.select().from(loans).where(ownLoan).for("update");
    if (!loan) {
      throw new AppError(404, "LOAN_NOT_FOUND", "Ödünç kaydı bulunamadı.");
    }
    if (loan.returnedAt !== null) {
      throw new AppError(
        409,
        "LOAN_ALREADY_CLOSED",
        "Bu ödünç kaydı daha önce kapatılmış.",
      );
    }

    await tx
      .update(loans)
      .set({ returnedAt: now, lostAt: now, returnedTo: actor.userId })
      .where(ownLoan);
    const [copy] = await tx
      .update(copies)
      .set({ loanStatus: "lost", updatedAt: now })
      .where(ownCopy)
      .returning();
    if (!copy) {
      throw new AppError(404, "COPY_NOT_FOUND", "Kitap nüshası bulunamadı.");
    }

    await tx.insert(auditLogs).values({
      schoolId: actor.schoolId,
      actorUserId: actor.userId,
      action: "LOAN_LOST",
      entityType: "loan",
      entityId: loan.id,
      metadataJson: {
        copyId: copy.id,
        assetNumber: copy.assetNumber,
        schoolMaterialId: copy.schoolMaterialId,
        studentId: loan.studentId,
        ...borrowingTeacher(loan),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
      },
    });

    return {
      loan: await fetchLoanDetailById(tx, actor.schoolId, loan.id, now),
      copy: {
        id: copy.id,
        schoolMaterialId: copy.schoolMaterialId,
        unitId: copy.unitId,
        assetNumber: copy.assetNumber,
        loanStatus: copy.loanStatus,
        condition: copy.condition,
        updatedAt: copy.updatedAt.toISOString(),
      },
    };
  });
}

/** Teachers of the school that a book can be lent to, by name. */
export async function listTeachers(
  db: FarabiDatabase,
  schoolId: string,
  query: TeachersListQuery,
): Promise<PaginatedTeachersResponse> {
  const conditions = [
    eq(memberships.schoolId, schoolId),
    eq(memberships.role, "teacher"),
    eq(memberships.isActive, true),
    eq(users.isActive, true),
  ];
  if (query.q !== undefined) {
    conditions.push(
      searchMatches(users.fullName, `%${escapeIlikePattern(query.q)}%`),
    );
  }
  const isListed = and(...conditions);

  const [counted] = await db
    .select({ total: count() })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(isListed);
  const total = counted?.total ?? 0;
  const items = await db
    .select({
      userId: users.id,
      fullName: users.fullName,
      username: users.username,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(isListed)
    .orderBy(asc(users.fullName), asc(users.id))
    .limit(query.limit)
    .offset((query.page - 1) * query.limit);

  return {
    items,
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    },
  };
}

export async function listLoans(
  db: FarabiDatabase,
  actor: ActorContext,
  query: LoansListQuery,
): Promise<PaginatedLoansResponse> {
  const now = await getDbNow(db);
  const conditions: SQL[] = [eq(loans.schoolId, actor.schoolId)];

  if (actor.role === "student") {
    const callerStudent = await findCallerStudentRecord(
      db,
      actor.schoolId,
      actor.userId,
    );
    if (!callerStudent) {
      return {
        items: [],
        meta: {
          page: query.page,
          limit: query.limit,
          total: 0,
          totalPages: 0,
        },
      };
    }
    conditions.push(eq(loans.studentId, callerStudent.id));
  } else if (actor.role === "teacher") {
    conditions.push(eq(loans.borrowerUserId, actor.userId));
  } else {
    if (query.studentId !== undefined) {
      conditions.push(eq(loans.studentId, query.studentId));
    }
    if (query.teacherUserId !== undefined) {
      conditions.push(eq(loans.borrowerUserId, query.teacherUserId));
    }
  }

  if (query.status === "active") {
    conditions.push(isNull(loans.returnedAt));
  } else if (query.status === "overdue") {
    conditions.push(isNull(loans.returnedAt));
    conditions.push(lt(loans.dueAt, now));
  } else if (query.status === "returned") {
    conditions.push(loanWasReturned);
  } else if (query.status === "lost") {
    conditions.push(isNotNull(loans.lostAt));
  }

  if (query.q !== undefined) {
    const pattern = `%${escapeIlikePattern(query.q)}%`;
    // Each table is searched once by itself. Comparing the joined rows would work out the search keys
    // of the same student, copy and title again for each of their loans.
    const searchClause = or(
      inArray(
        loans.copyId,
        db
          .select({ id: copies.id })
          .from(copies)
          .where(
            and(
              eq(copies.schoolId, actor.schoolId),
              searchMatches(copies.assetNumber, pattern),
            ),
          ),
      ),
      inArray(
        catalogRecords.id,
        db
          .select({ id: catalogRecords.id })
          .from(catalogRecords)
          .where(searchMatches(catalogRecords.title, pattern)),
      ),
      inArray(
        loans.studentId,
        db
          .select({ id: students.id })
          .from(students)
          .where(
            and(eq(students.schoolId, actor.schoolId), studentMatches(pattern)),
          ),
      ),
      inArray(
        loans.borrowerUserId,
        db
          .select({ id: users.id })
          .from(users)
          .innerJoin(memberships, eq(memberships.userId, users.id))
          .where(
            and(
              eq(memberships.schoolId, actor.schoolId),
              searchMatches(users.fullName, pattern),
            ),
          ),
      ),
    );
    if (searchClause) {
      conditions.push(searchClause);
    }
  }

  const whereClause = and(...conditions);

  const countRows = await db
    .select({ total: count() })
    .from(loans)
    .innerJoin(
      copies,
      and(eq(copies.schoolId, loans.schoolId), eq(copies.id, loans.copyId)),
    )
    .innerJoin(
      schoolMaterials,
      and(
        eq(schoolMaterials.schoolId, copies.schoolId),
        eq(schoolMaterials.id, copies.schoolMaterialId),
      ),
    )
    .innerJoin(
      catalogRecords,
      eq(catalogRecords.id, schoolMaterials.catalogRecordId),
    )
    .leftJoin(
      students,
      and(
        eq(students.schoolId, loans.schoolId),
        eq(students.id, loans.studentId),
      ),
    )
    .where(whereClause);

  const total = Number(countRows[0]?.total ?? 0);
  const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);
  const offset = (query.page - 1) * query.limit;

  const rows = await db
    .select({
      id: loans.id,
      copyId: loans.copyId,
      assetNumber: copies.assetNumber,
      schoolMaterialId: copies.schoolMaterialId,
      materialTitle: catalogRecords.title,
      materialAuthor: catalogRecords.author,
      materialIsbn: catalogRecords.isbn,
      studentId: loans.studentId,
      studentFirstName: students.firstName,
      studentLastName: students.lastName,
      studentSchoolNumber: students.schoolNumber,
      studentGrade: students.grade,
      studentSection: students.section,
      teacherUserId: loans.borrowerUserId,
      teacherFullName: users.fullName,
      checkedOutBy: loans.checkedOutBy,
      returnedTo: loans.returnedTo,
      academicYear: loans.academicYear,
      loanedAt: loans.loanedAt,
      dueAt: loans.dueAt,
      returnedAt: loans.returnedAt,
      lostAt: loans.lostAt,
      renewalCount: loans.renewalCount,
    })
    .from(loans)
    .innerJoin(
      copies,
      and(eq(copies.schoolId, loans.schoolId), eq(copies.id, loans.copyId)),
    )
    .innerJoin(
      schoolMaterials,
      and(
        eq(schoolMaterials.schoolId, copies.schoolId),
        eq(schoolMaterials.id, copies.schoolMaterialId),
      ),
    )
    .innerJoin(
      catalogRecords,
      eq(catalogRecords.id, schoolMaterials.catalogRecordId),
    )
    .leftJoin(
      students,
      and(
        eq(students.schoolId, loans.schoolId),
        eq(students.id, loans.studentId),
      ),
    )
    .leftJoin(users, eq(users.id, loans.borrowerUserId))
    .where(whereClause)
    .orderBy(desc(loans.loanedAt), desc(loans.id))
    .limit(query.limit)
    .offset(offset);

  const items: LoanDetailDto[] = rows.map((row) => {
    const computed = computeLoanStatusAndOverdue(
      row.dueAt,
      row.returnedAt,
      row.lostAt,
      now,
    );
    const studentFullName =
      row.studentFirstName !== null && row.studentLastName !== null
        ? `${row.studentFirstName} ${row.studentLastName}`
        : null;

    return {
      id: row.id,
      copyId: row.copyId,
      assetNumber: row.assetNumber,
      schoolMaterialId: row.schoolMaterialId,
      materialTitle: row.materialTitle,
      materialAuthor: row.materialAuthor,
      materialIsbn: row.materialIsbn,
      studentId: row.studentId,
      studentFullName,
      studentSchoolNumber: row.studentSchoolNumber,
      studentGrade: row.studentGrade,
      studentSection: row.studentSection,
      teacherUserId: row.teacherUserId,
      teacherFullName: row.teacherFullName,
      checkedOutBy: row.checkedOutBy,
      returnedTo: row.returnedTo,
      academicYear: row.academicYear,
      loanedAt: row.loanedAt.toISOString(),
      dueAt: row.dueAt.toISOString(),
      returnedAt: row.returnedAt ? row.returnedAt.toISOString() : null,
      lostAt: row.lostAt ? row.lostAt.toISOString() : null,
      renewalCount: row.renewalCount,
      status: computed.status,
      isOverdue: computed.isOverdue,
      overdueDays: computed.overdueDays,
    };
  });

  return {
    items,
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages,
    },
  };
}

// ============================================================================
// Reservations Service Operations
// ============================================================================

export async function createReservation(
  db: FarabiDatabase,
  actor: ActorContext,
  input: CreateReservationParsed,
): Promise<CreateReservationResponse> {
  // Pre-expire stale ready holds in a committed transaction so newly released copies
  // accurately surface as available on the shelf.
  await expireStaleReadyReservations(db, {
    schoolId: actor.schoolId,
    actorUserId: actor.userId,
    schoolMaterialId: input.schoolMaterialId,
  });

  try {
    return await transactionWithDeadlockRetry(db, async (tx) => {
      const now = await getDbNow(tx);
      const policy = await resolveSchoolPolicy(tx, actor.schoolId);

      let targetStudentId: string;
      if (actor.role === "student") {
        const callerStudent = await findCallerStudentRecord(
          tx,
          actor.schoolId,
          actor.userId,
        );
        if (!callerStudent) {
          throw new AppError(
            404,
            "STUDENT_NOT_FOUND",
            "Hesabınıza bağlı öğrenci profili bulunamadı.",
          );
        }
        if (
          input.studentId !== undefined &&
          input.studentId !== callerStudent.id
        ) {
          throw new AppError(
            403,
            "FORBIDDEN",
            "Öğrenciler yalnızca kendileri adına rezervasyon oluşturabilir.",
          );
        }
        targetStudentId = callerStudent.id;
      } else {
        if (input.studentId === undefined) {
          throw new AppError(
            400,
            "VALIDATION_ERROR",
            "Personel tarafından oluşturulan rezervasyonlarda öğrenci kimliği (studentId) zorunludur.",
          );
        }
        targetStudentId = input.studentId;
      }

      // Lock in canonical hierarchy: students -> school_materials -> reservations
      const studentRows = await tx
        .select()
        .from(students)
        .where(
          and(
            eq(students.schoolId, actor.schoolId),
            eq(students.id, targetStudentId),
          ),
        )
        .limit(1)
        .for("update");

      const student = studentRows[0];
      if (!student) {
        throw new AppError(
          404,
          "STUDENT_NOT_FOUND",
          "Öğrenci kaydı bulunamadı.",
        );
      }
      if (!student.isActive) {
        throw new AppError(
          409,
          "STUDENT_INACTIVE",
          "Pasif durumdaki öğrenci için rezervasyon oluşturulamaz.",
        );
      }

      const materialRows = await tx
        .select()
        .from(schoolMaterials)
        .where(
          and(
            eq(schoolMaterials.schoolId, actor.schoolId),
            eq(schoolMaterials.id, input.schoolMaterialId),
            isNull(schoolMaterials.deletedAt),
          ),
        )
        .limit(1)
        .for("update");

      const material = materialRows[0];
      if (!material) {
        throw new AppError(
          404,
          "MATERIAL_NOT_FOUND",
          "Materyal kaydı bulunamadı.",
        );
      }

      if (!material.isLoanable) {
        throw new AppError(
          422,
          "MATERIAL_NOT_LOANABLE",
          "Ödünç verilemeyen materyaller için rezervasyon oluşturulamaz.",
        );
      }

      await expireStaleReadyReservationsInTx(tx, {
        schoolId: actor.schoolId,
        actorUserId: actor.userId,
        schoolMaterialId: material.id,
        now,
        policy,
      });

      // Reject if an active available loanable copy already sits on the shelf
      const availableCopies = await tx
        .select({ id: copies.id })
        .from(copies)
        .where(
          and(
            eq(copies.schoolId, actor.schoolId),
            eq(copies.schoolMaterialId, material.id),
            isNull(copies.deletedAt),
            eq(copies.loanStatus, "available"),
            eq(copies.condition, "good"),
          ),
        )
        .limit(1);

      if (availableCopies.length > 0) {
        throw new AppError(
          409,
          "COPY_AVAILABLE_ON_SHELF",
          "Bu materyalin rafta müsait bir nüshası bulunduğu için rezervasyon yapılamaz; doğrudan ödünç alınabilir.",
        );
      }

      // Reject if student already holds an active loan for this material
      const existingMaterialLoan = await tx
        .select({ id: loans.id })
        .from(loans)
        .innerJoin(
          copies,
          and(eq(copies.schoolId, loans.schoolId), eq(copies.id, loans.copyId)),
        )
        .where(
          and(
            eq(loans.schoolId, actor.schoolId),
            eq(loans.studentId, student.id),
            eq(copies.schoolMaterialId, material.id),
            isNull(loans.returnedAt),
          ),
        )
        .limit(1);

      if (existingMaterialLoan.length > 0) {
        throw new AppError(
          409,
          "DUPLICATE_RESERVATION",
          "Öğrencide bu materyalin bir nüshası zaten ödünçte bulunuyor.",
        );
      }

      // Reject if student already has an active waiting/ready reservation for this material
      const existingActiveReservation = await tx
        .select({ id: reservations.id })
        .from(reservations)
        .where(
          and(
            eq(reservations.schoolId, actor.schoolId),
            eq(reservations.schoolMaterialId, material.id),
            eq(reservations.studentId, student.id),
            inArray(reservations.status, ["waiting", "ready"]),
          ),
        )
        .limit(1);

      if (existingActiveReservation.length > 0) {
        throw new AppError(
          409,
          "DUPLICATE_RESERVATION",
          "Öğrencinin bu materyal için zaten aktif bir rezervasyonu bulunuyor.",
        );
      }

      const posRes = await tx.execute<{ next_pos: number | string }>(
        sql`SELECT COALESCE(MAX(${reservations.queuePosition}), 0) + 1 AS next_pos
            FROM ${reservations}
            WHERE ${reservations.schoolId} = ${actor.schoolId}
              AND ${reservations.schoolMaterialId} = ${material.id}
              AND ${reservations.status} IN ('waiting', 'ready')`,
      );
      const queuePosition = Math.max(
        1,
        Number(posRes.rows[0]?.next_pos ?? 1),
      );

      const inserted = await tx
        .insert(reservations)
        .values({
          schoolId: actor.schoolId,
          schoolMaterialId: material.id,
          studentId: student.id,
          queuePosition,
          status: "waiting",
        })
        .returning({ id: reservations.id });

      const newReservationId = inserted[0]?.id;
      if (!newReservationId) {
        throw new AppError(
          500,
          "RESERVATION_CREATE_FAILED",
          "Rezervasyon kaydı oluşturulamadı.",
        );
      }

      await tx.insert(auditLogs).values({
        schoolId: actor.schoolId,
        actorUserId: actor.userId,
        action: "RESERVATION_CREATED",
        entityType: "reservation",
        entityId: newReservationId,
        metadataJson: {
          schoolMaterialId: material.id,
          studentId: student.id,
          queuePosition,
        },
      });

      const reservationDto = await fetchReservationDtoById(
        tx,
        actor.schoolId,
        newReservationId,
      );

      return { reservation: reservationDto };
    });
  } catch (err) {
    if (isUniqueViolationError(err)) {
      throw new AppError(
        409,
        "DUPLICATE_RESERVATION",
        "Öğrencinin bu materyal için zaten aktif bir rezervasyonu bulunuyor.",
      );
    }
    throw err;
  }
}

export async function cancelReservation(
  db: FarabiDatabase,
  actor: ActorContext,
  reservationId: string,
): Promise<CancelReservationResponse> {
  return transactionWithDeadlockRetry(db, async (tx) => {
    const now = await getDbNow(tx);
    const policy = await resolveSchoolPolicy(tx, actor.schoolId);

    const initialRows = await tx
      .select({
        id: reservations.id,
        schoolMaterialId: reservations.schoolMaterialId,
        studentId: reservations.studentId,
        assignedCopyId: reservations.assignedCopyId,
      })
      .from(reservations)
      .where(
        and(
          eq(reservations.schoolId, actor.schoolId),
          eq(reservations.id, reservationId),
        ),
      )
      .limit(1);

    const initial = initialRows[0];
    if (!initial) {
      throw new AppError(
        404,
        "RESERVATION_NOT_FOUND",
        "Rezervasyon kaydı bulunamadı.",
      );
    }

    if (actor.role === "student") {
      const callerStudent = await findCallerStudentRecord(
        tx,
        actor.schoolId,
        actor.userId,
      );
      if (!callerStudent || initial.studentId !== callerStudent.id) {
        throw new AppError(
          403,
          "FORBIDDEN",
          "Yalnızca kendi rezervasyonlarınızı iptal edebilirsiniz.",
        );
      }
    }

    // Lock in canonical hierarchy: copies (if assigned) -> school_materials -> reservations
    let lockedCopy: {
      id: string;
      assetNumber: string;
      schoolMaterialId: string;
      loanStatus: "available" | "loaned" | "reserved" | "lost" | "withdrawn";
      condition: "good" | "damaged" | "under_repair";
      deletedAt: Date | null;
    } | null = null;

    if (initial.assignedCopyId) {
      const copyRows = await tx
        .select({
          id: copies.id,
          assetNumber: copies.assetNumber,
          schoolMaterialId: copies.schoolMaterialId,
          loanStatus: copies.loanStatus,
          condition: copies.condition,
          deletedAt: copies.deletedAt,
        })
        .from(copies)
        .where(
          and(
            eq(copies.schoolId, actor.schoolId),
            eq(copies.id, initial.assignedCopyId),
          ),
        )
        .limit(1)
        .for("update");
      lockedCopy = copyRows[0] ?? null;
    }

    const materialRows = await tx
      .select({
        id: schoolMaterials.id,
        isLoanable: schoolMaterials.isLoanable,
        deletedAt: schoolMaterials.deletedAt,
      })
      .from(schoolMaterials)
      .where(
        and(
          eq(schoolMaterials.schoolId, actor.schoolId),
          eq(schoolMaterials.id, initial.schoolMaterialId),
        ),
      )
      .limit(1)
      .for("update");

    const lockedMaterial = materialRows[0];

    const lockedResRows = await tx
      .select()
      .from(reservations)
      .where(
        and(
          eq(reservations.schoolId, actor.schoolId),
          eq(reservations.id, reservationId),
        ),
      )
      .limit(1)
      .for("update");

    const lockedRes = lockedResRows[0];
    if (!lockedRes) {
      throw new AppError(
        404,
        "RESERVATION_NOT_FOUND",
        "Rezervasyon kaydı bulunamadı.",
      );
    }

    if (lockedRes.status !== "waiting" && lockedRes.status !== "ready") {
      throw new AppError(
        409,
        "RESERVATION_NOT_ACTIVE",
        "Yalnızca sırada bekleyen veya teslime hazır rezervasyonlar iptal edilebilir.",
      );
    }

    const previousStatus = lockedRes.status;

    // If assignedCopyId appeared right before the reservation row lock, lock that copy now
    if (
      previousStatus === "ready" &&
      lockedRes.assignedCopyId &&
      (!lockedCopy || lockedCopy.id !== lockedRes.assignedCopyId)
    ) {
      const copyRows = await tx
        .select({
          id: copies.id,
          assetNumber: copies.assetNumber,
          schoolMaterialId: copies.schoolMaterialId,
          loanStatus: copies.loanStatus,
          condition: copies.condition,
          deletedAt: copies.deletedAt,
        })
        .from(copies)
        .where(
          and(
            eq(copies.schoolId, actor.schoolId),
            eq(copies.id, lockedRes.assignedCopyId),
          ),
        )
        .limit(1)
        .for("update");
      lockedCopy = copyRows[0] ?? null;
    }

    await tx
      .update(reservations)
      .set({ status: "cancelled" })
      .where(
        and(
          eq(reservations.schoolId, actor.schoolId),
          eq(reservations.id, lockedRes.id),
        ),
      );

    let promotedReservationId: string | null = null;

    if (
      previousStatus === "ready" &&
      lockedCopy &&
      lockedCopy.deletedAt === null &&
      lockedCopy.loanStatus === "reserved"
    ) {
      const isMaterialLoanable = Boolean(
        lockedMaterial &&
          lockedMaterial.isLoanable &&
          lockedMaterial.deletedAt === null,
      );
      const promotion = await promoteNextWaitingOrReleaseCopyInTx(tx, {
        schoolId: actor.schoolId,
        actorUserId: actor.userId,
        copy: lockedCopy,
        isMaterialLoanable,
        now,
        policy,
        trigger: "reservation_cancelled",
      });
      promotedReservationId = promotion.promotedReservationId;
    }

    await tx.insert(auditLogs).values({
      schoolId: actor.schoolId,
      actorUserId: actor.userId,
      action: "RESERVATION_CANCELLED",
      entityType: "reservation",
      entityId: lockedRes.id,
      metadataJson: {
        schoolMaterialId: lockedRes.schoolMaterialId,
        studentId: lockedRes.studentId,
        previousStatus,
        promotedReservationId,
      },
    });

    const reservationDto = await fetchReservationDtoById(
      tx,
      actor.schoolId,
      lockedRes.id,
    );

    const promotedReservation =
      promotedReservationId !== null
        ? await fetchReservationDtoById(
            tx,
            actor.schoolId,
            promotedReservationId,
          )
        : null;

    return {
      reservation: reservationDto,
      promotedReservation,
    };
  });
}

/**
 * Cancels every waiting or ready reservation of a student and passes any copy held for them to
 * the next active student, or back to the shelf. The caller must hold a FOR UPDATE lock on the
 * `students` row, which keeps new reservations from appearing meanwhile.
 */
export async function cancelStudentReservationsInTx(
  tx: DbTransaction,
  params: { schoolId: string; actorUserId: string; studentId: string },
): Promise<number> {
  const openReservationsOfStudent = and(
    eq(reservations.schoolId, params.schoolId),
    eq(reservations.studentId, params.studentId),
    inArray(reservations.status, ["waiting", "ready"]),
  );

  const candidates = await tx
    .select({
      schoolMaterialId: reservations.schoolMaterialId,
      assignedCopyId: reservations.assignedCopyId,
    })
    .from(reservations)
    .where(openReservationsOfStudent);

  if (candidates.length === 0) {
    return 0;
  }

  const lockCopies = (copyIds: string[]) =>
    tx
      .select({
        id: copies.id,
        assetNumber: copies.assetNumber,
        schoolMaterialId: copies.schoolMaterialId,
        loanStatus: copies.loanStatus,
        condition: copies.condition,
        deletedAt: copies.deletedAt,
      })
      .from(copies)
      .where(
        and(eq(copies.schoolId, params.schoolId), inArray(copies.id, copyIds)),
      )
      .orderBy(asc(copies.id))
      .for("update");
  const getCopyIds = (rows: readonly { assignedCopyId: string | null }[]) =>
    rows.flatMap((row) => (row.assignedCopyId ? [row.assignedCopyId] : []));

  // Lock in canonical hierarchy: copies -> school_materials -> reservations, each in id order.
  const lockedCopies = new Map(
    (await lockCopies(getCopyIds(candidates))).map((copy) => [copy.id, copy]),
  );

  const lockedMaterials = await tx
    .select({
      id: schoolMaterials.id,
      isLoanable: schoolMaterials.isLoanable,
      deletedAt: schoolMaterials.deletedAt,
    })
    .from(schoolMaterials)
    .where(
      and(
        eq(schoolMaterials.schoolId, params.schoolId),
        inArray(
          schoolMaterials.id,
          candidates.map((row) => row.schoolMaterialId),
        ),
      ),
    )
    .orderBy(asc(schoolMaterials.id))
    .for("update");
  const loanableMaterialIds = new Set(
    lockedMaterials
      .filter((material) => material.isLoanable && material.deletedAt === null)
      .map((material) => material.id),
  );

  const lockedReservations = await tx
    .select()
    .from(reservations)
    .where(openReservationsOfStudent)
    .orderBy(asc(reservations.id))
    .for("update");

  // A return that finished while we waited for the locks may have assigned another copy.
  const lateCopyIds = getCopyIds(lockedReservations).filter(
    (copyId) => !lockedCopies.has(copyId),
  );
  for (const copy of await lockCopies(lateCopyIds)) {
    lockedCopies.set(copy.id, copy);
  }

  await tx
    .update(reservations)
    .set({ status: "cancelled" })
    .where(openReservationsOfStudent);

  const now = await getDbNow(tx);
  const policy = await resolveSchoolPolicy(tx, params.schoolId);

  for (const reservation of lockedReservations) {
    const heldCopy =
      reservation.status === "ready" && reservation.assignedCopyId
        ? lockedCopies.get(reservation.assignedCopyId)
        : undefined;

    let promotedReservationId: string | null = null;
    if (
      heldCopy &&
      heldCopy.deletedAt === null &&
      heldCopy.loanStatus === "reserved"
    ) {
      const promotion = await promoteNextWaitingOrReleaseCopyInTx(tx, {
        schoolId: params.schoolId,
        actorUserId: params.actorUserId,
        copy: heldCopy,
        isMaterialLoanable: loanableMaterialIds.has(heldCopy.schoolMaterialId),
        now,
        policy,
        trigger: "student_deactivated",
      });
      promotedReservationId = promotion.promotedReservationId;
    }

    await tx.insert(auditLogs).values({
      schoolId: params.schoolId,
      actorUserId: params.actorUserId,
      action: "RESERVATION_CANCELLED",
      entityType: "reservation",
      entityId: reservation.id,
      metadataJson: {
        schoolMaterialId: reservation.schoolMaterialId,
        studentId: reservation.studentId,
        previousStatus: reservation.status,
        promotedReservationId,
        trigger: "student_deactivated",
      },
    });
  }

  return lockedReservations.length;
}

export async function listReservations(
  db: FarabiDatabase,
  actor: ActorContext,
  query: ReservationsListQuery,
): Promise<PaginatedReservationsResponse> {
  await expireStaleReadyReservations(db, {
    schoolId: actor.schoolId,
    actorUserId: actor.userId,
    schoolMaterialId: query.schoolMaterialId,
  });

  const conditions: SQL[] = [eq(reservations.schoolId, actor.schoolId)];

  if (actor.role === "student") {
    const callerStudent = await findCallerStudentRecord(
      db,
      actor.schoolId,
      actor.userId,
    );
    if (!callerStudent) {
      return {
        items: [],
        meta: {
          page: query.page,
          limit: query.limit,
          total: 0,
          totalPages: 0,
        },
      };
    }
    conditions.push(eq(reservations.studentId, callerStudent.id));
  } else if (query.studentId !== undefined) {
    conditions.push(eq(reservations.studentId, query.studentId));
  }

  if (query.status !== undefined) {
    conditions.push(eq(reservations.status, query.status));
  }

  if (query.schoolMaterialId !== undefined) {
    conditions.push(eq(reservations.schoolMaterialId, query.schoolMaterialId));
  }

  const whereClause = and(...conditions);

  const countRows = await db
    .select({ total: count() })
    .from(reservations)
    .where(whereClause);

  const total = Number(countRows[0]?.total ?? 0);
  const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);
  const offset = (query.page - 1) * query.limit;

  const rows = await db
    .select({
      id: reservations.id,
      schoolMaterialId: reservations.schoolMaterialId,
      materialTitle: catalogRecords.title,
      materialAuthor: catalogRecords.author,
      materialIsbn: catalogRecords.isbn,
      studentId: reservations.studentId,
      studentFirstName: students.firstName,
      studentLastName: students.lastName,
      studentSchoolNumber: students.schoolNumber,
      assignedCopyId: reservations.assignedCopyId,
      assignedCopyAssetNumber: copies.assetNumber,
      queuePosition: reservations.queuePosition,
      status: reservations.status,
      expiresAt: reservations.expiresAt,
      createdAt: reservations.createdAt,
    })
    .from(reservations)
    .innerJoin(
      schoolMaterials,
      and(
        eq(schoolMaterials.schoolId, reservations.schoolId),
        eq(schoolMaterials.id, reservations.schoolMaterialId),
      ),
    )
    .innerJoin(
      catalogRecords,
      eq(catalogRecords.id, schoolMaterials.catalogRecordId),
    )
    .innerJoin(
      students,
      and(
        eq(students.schoolId, reservations.schoolId),
        eq(students.id, reservations.studentId),
      ),
    )
    .leftJoin(
      copies,
      and(
        eq(copies.schoolId, reservations.schoolId),
        eq(copies.id, reservations.assignedCopyId),
      ),
    )
    .where(whereClause)
    .orderBy(
      asc(reservations.createdAt),
      asc(reservations.queuePosition),
      asc(reservations.id),
    )
    .limit(query.limit)
    .offset(offset);

  const items: ReservationDto[] = rows.map((row) => ({
    id: row.id,
    schoolMaterialId: row.schoolMaterialId,
    materialTitle: row.materialTitle,
    materialAuthor: row.materialAuthor,
    materialIsbn: row.materialIsbn,
    studentId: row.studentId,
    studentFullName: `${row.studentFirstName} ${row.studentLastName}`,
    studentSchoolNumber: row.studentSchoolNumber,
    assignedCopyId: row.assignedCopyId,
    assignedCopyAssetNumber: row.assignedCopyAssetNumber,
    queuePosition: row.queuePosition,
    status: row.status,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  }));

  return {
    items,
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages,
    },
  };
}
