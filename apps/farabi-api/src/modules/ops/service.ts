import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import {
  AUDIT_ACTION_LABELS_TR,
  BACKUP_STALE_AFTER_HOURS,
  DEFAULT_SCHOOL_POLICY,
  SCHOOL_BACKUP_SCHEMA_VERSION,
  SCHOOL_LOGO_MAX_BYTES,
  schoolPolicySchema,
  type AuditFeedItemDto,
  type BackupStatusResponse,
  type SchoolLogoResponse,
  type SchoolPolicy,
  type SchoolPolicyResponse,
  type SchoolSettings,
  type UpdateSchoolPolicyParsed,
} from "@farabi/shared";
import {
  auditLogs,
  backupRuns,
  catalogRecords,
  copies,
  libraryUnits,
  loans,
  memberships,
  reservations,
  schoolMaterials,
  schools,
  students,
  users,
  type FarabiDatabase,
} from "../../db/index";
import { AppError } from "../../errors";
import {
  validateAndCanonicalizeRasterDataUrl,
  type AllowedRasterMime,
} from "../../lib/image-data-url";
import { resolveMaxTeacherLoans } from "../circulation/service";
import { writeAuditLog } from "../inventory-helpers";

function formatIsoDate(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Resolves the effective circulation policy from schools.settings_json using the exact
 * same key precedence as modules/circulation/service.ts.
 */
export function resolveMergedSchoolPolicy(
  rawSettings: unknown,
  socialFeedEnabled = true,
  kioskEnabled = true,
): SchoolPolicy {
  const raw =
    typeof rawSettings === "object" && rawSettings !== null
      ? (rawSettings as Record<string, unknown>)
      : {};

  const maxActiveLoans =
    typeof raw.maxActiveLoans === "number" && raw.maxActiveLoans >= 1
      ? Math.min(10, Math.floor(raw.maxActiveLoans))
      : typeof raw.maxStudentLoans === "number" && raw.maxStudentLoans >= 1
        ? Math.min(10, Math.floor(raw.maxStudentLoans))
        : DEFAULT_SCHOOL_POLICY.maxActiveLoans;

  const loanPeriodDays =
    typeof raw.loanPeriodDays === "number" && raw.loanPeriodDays >= 1
      ? Math.min(60, Math.floor(raw.loanPeriodDays))
      : typeof raw.loanDays === "number" && raw.loanDays >= 1
        ? Math.min(60, Math.floor(raw.loanDays))
        : DEFAULT_SCHOOL_POLICY.loanPeriodDays;

  const maxRenewals =
    typeof raw.maxRenewals === "number" && raw.maxRenewals >= 0
      ? Math.min(5, Math.floor(raw.maxRenewals))
      : DEFAULT_SCHOOL_POLICY.maxRenewals;

  const reservationHoldHours =
    typeof raw.reservationHoldHours === "number" &&
    raw.reservationHoldHours >= 1
      ? Math.min(168, Math.max(12, Math.floor(raw.reservationHoldHours)))
      : DEFAULT_SCHOOL_POLICY.reservationHoldHours;

  const blockCheckoutWhenOverdue =
    typeof raw.blockCheckoutWhenOverdue === "boolean"
      ? raw.blockCheckoutWhenOverdue
      : DEFAULT_SCHOOL_POLICY.blockCheckoutWhenOverdue;

  return {
    maxActiveLoans,
    maxTeacherLoans: resolveMaxTeacherLoans(raw),
    loanPeriodDays,
    maxRenewals,
    reservationHoldHours,
    blockCheckoutWhenOverdue,
    socialFeedEnabled,
    kioskEnabled,
  };
}

const POLICY_FIELD_LABELS_TR: Readonly<Record<string, string>> = {
  maxActiveLoans: "maksimum ödünç",
  maxTeacherLoans: "öğretmen ödünç limiti",
  loanPeriodDays: "ödünç süresi",
  maxRenewals: "süre uzatma",
  reservationHoldHours: "rezervasyon bekletme",
  blockCheckoutWhenOverdue: "gecikme engeli",
  socialFeedEnabled: "öğrenci okuma akışı",
  kioskEnabled: "kiosk raf bulucu",
};

function buildSafeAuditSummary(
  action: string,
  entityType: string,
  metadata: unknown,
): string {
  const baseLabel = AUDIT_ACTION_LABELS_TR[action] ?? action;
  const meta =
    typeof metadata === "object" && metadata !== null
      ? (metadata as Record<string, unknown>)
      : {};

  // Strictly project numeric counts and allow-listed field keys only (zero PII / raw blobs).
  if (action === "OVERDUE_REPORT_EXPORTED" && typeof meta.rowCount === "number") {
    return `${baseLabel}: ${meta.rowCount} gecikmiş kayıt dışa aktarıldı.`;
  }

  if (action === "MEB_EXCEL_EXPORT" && typeof meta.rowCount === "number") {
    return `${baseLabel}: ${meta.rowCount} nüsha dışa aktarıldı.`;
  }

  if (action === "MEB_EXCEL_IMPORT") {
    const createdCopies =
      typeof meta.createdCopies === "number" ? meta.createdCopies : 0;
    const skippedRows =
      typeof meta.skippedRows === "number" ? meta.skippedRows : 0;
    return `${baseLabel}: ${createdCopies} nüsha eklendi, ${skippedRows} satır atlandı.`;
  }

  if (action === "SCHOOL_BACKUP_EXPORTED") {
    const copyCount = typeof meta.copyCount === "number" ? meta.copyCount : 0;
    const studentCount =
      typeof meta.studentCount === "number" ? meta.studentCount : 0;
    const loanCount = typeof meta.loanCount === "number" ? meta.loanCount : 0;
    return `${baseLabel}: ${copyCount} nüsha, ${studentCount} öğrenci, ${loanCount} ödünç kaydı.`;
  }

  if (action === "SCHOOL_POLICY_UPDATED" && Array.isArray(meta.updatedKeys)) {
    const safeLabels = meta.updatedKeys
      .filter((key): key is string => typeof key === "string")
      .map((key) => POLICY_FIELD_LABELS_TR[key])
      .filter((label): label is string => Boolean(label));
    if (safeLabels.length > 0) {
      return `${baseLabel}: ${safeLabels.join(", ")} güncellendi.`;
    }
  }

  if (action === "SCHOOL_LOGO_UPDATED") {
    return "Okul logosu güncellendi.";
  }

  if (action === "SCHOOL_LOGO_REMOVED") {
    return "Okul logosu kaldırıldı.";
  }

  if (action === "MATERIAL_COVER_UPDATED") {
    return "Kitap kapağı güncellendi.";
  }

  if (action === "MATERIAL_COVER_REMOVED") {
    return "Kitap kapağı kaldırıldı.";
  }

  if (
    action.startsWith("COVER_BACKFILL_") &&
    typeof meta.matched === "number" &&
    typeof meta.skipped === "number" &&
    typeof meta.failed === "number"
  ) {
    return `${baseLabel}: ${meta.matched} kapak bulundu, ${meta.skipped} kitap atlandı, ${meta.failed} kitap alınamadı.`;
  }

  if (action === "MONTHLY_READERS_PDF_GENERATED") {
    const month = typeof meta.month === "string" ? meta.month : "";
    return month
      ? `Ayın okurları ödül özeti PDF üretildi (${month}).`
      : "Ayın okurları ödül özeti PDF üretildi.";
  }

  if (action === "AUTH_LOGIN") {
    return "Oturum açıldı.";
  }

  if (action === "AUTH_LOGOUT") {
    return "Oturum kapatıldı.";
  }

  if (action === "AUTH_REFRESH_REUSE_DETECTED") {
    return "Yetkisiz oturum yenileme denemesi algılandı.";
  }

  if (action === "STUDENT_BULK_IMPORT") {
    const createdCount =
      typeof meta.createdCount === "number" ? meta.createdCount : 0;
    const updatedCount =
      typeof meta.updatedCount === "number" ? meta.updatedCount : 0;
    if (createdCount > 0 || updatedCount > 0) {
      return `${baseLabel}: ${createdCount} yeni, ${updatedCount} güncellendi.`;
    }
    return `${baseLabel} tamamlandı.`;
  }

  const entityLabelTr: Readonly<Record<string, string>> = {
    school: "okul",
    unit: "birim",
    material: "eser",
    copy: "nüsha",
    loan: "ödünç",
    reservation: "rezervasyon",
    student: "öğrenci",
    library_card: "kütüphane kartı",
    report: "rapor",
    user: "kullanıcı",
    auth: "oturum",
    session: "oturum",
  };
  const entityLabel = entityLabelTr[entityType] ?? "kayıt";
  return `${baseLabel} (${entityLabel}).`;
}

/**
 * How old the server's last pg_dump backup is. It covers every school on the server and holds no
 * school data, so it is not scoped by school_id.
 */
export async function getBackupStatus(
  db: FarabiDatabase,
): Promise<BackupStatusResponse> {
  const [last] = await db
    .select({
      fileName: backupRuns.fileName,
      completedAt: backupRuns.completedAt,
      ageHours: sql<number>`extract(epoch FROM now() - ${backupRuns.completedAt})::float8 / 3600`,
    })
    .from(backupRuns)
    .orderBy(desc(backupRuns.id))
    .limit(1);

  if (!last) {
    return { status: "missing", lastBackupAt: null, fileName: null, ageHours: null };
  }
  // A backup from the future means that the server's clock was set back, so its age is unknown.
  const isFresh =
    last.ageHours >= 0 && last.ageHours <= BACKUP_STALE_AFTER_HOURS;
  return {
    status: isFresh ? "fresh" : "stale",
    lastBackupAt: last.completedAt.toISOString(),
    fileName: last.fileName,
    ageHours: Math.max(0, Math.floor(last.ageHours)),
  };
}

export async function getSchoolPolicy(
  db: FarabiDatabase,
  schoolId: string,
): Promise<SchoolPolicyResponse> {
  const [school] = await db
    .select({
      id: schools.id,
      name: schools.name,
      code: schools.code,
      settingsJson: schools.settingsJson,
      socialFeedEnabled: schools.socialFeedEnabled,
      kioskEnabled: schools.kioskEnabled,
      updatedAt: schools.updatedAt,
    })
    .from(schools)
    .where(eq(schools.id, schoolId))
    .limit(1);

  if (!school) {
    throw new AppError(404, "SCHOOL_NOT_FOUND", "Okul kaydı bulunamadı.");
  }

  return {
    schoolId: school.id,
    schoolName: school.name,
    schoolCode: school.code,
    policy: resolveMergedSchoolPolicy(
      school.settingsJson,
      school.socialFeedEnabled,
      school.kioskEnabled,
    ),
    updatedAt: school.updatedAt.toISOString(),
  };
}

export async function updateSchoolPolicy(
  db: FarabiDatabase,
  auth: { schoolId: string; userId: string },
  input: UpdateSchoolPolicyParsed,
): Promise<SchoolPolicyResponse> {
  return db.transaction(async (tx) => {
    const [school] = await tx
      .select({
        id: schools.id,
        name: schools.name,
        code: schools.code,
        settingsJson: schools.settingsJson,
        socialFeedEnabled: schools.socialFeedEnabled,
        kioskEnabled: schools.kioskEnabled,
      })
      .from(schools)
      .where(eq(schools.id, auth.schoolId))
      .for("update")
      .limit(1);

    if (!school) {
      throw new AppError(404, "SCHOOL_NOT_FOUND", "Okul kaydı bulunamadı.");
    }

    const existingSettings =
      typeof school.settingsJson === "object" && school.settingsJson !== null
        ? (school.settingsJson as Record<string, unknown>)
        : {};

    const currentPolicy = resolveMergedSchoolPolicy(
      existingSettings,
      school.socialFeedEnabled,
      school.kioskEnabled,
    );
    const nextPolicy = schoolPolicySchema.parse({
      ...currentPolicy,
      ...input,
    });

    const nextSettingsJson = {
      ...existingSettings,
      maxActiveLoans: nextPolicy.maxActiveLoans,
      maxTeacherLoans: nextPolicy.maxTeacherLoans,
      loanPeriodDays: nextPolicy.loanPeriodDays,
      maxRenewals: nextPolicy.maxRenewals,
      reservationHoldHours: nextPolicy.reservationHoldHours,
      blockCheckoutWhenOverdue: nextPolicy.blockCheckoutWhenOverdue,
    } as unknown as SchoolSettings;

    const now = new Date();
    const [updated] = await tx
      .update(schools)
      .set({
        settingsJson: nextSettingsJson,
        socialFeedEnabled: nextPolicy.socialFeedEnabled,
        kioskEnabled: nextPolicy.kioskEnabled,
        updatedAt: now,
      })
      .where(eq(schools.id, auth.schoolId))
      .returning({
        id: schools.id,
        name: schools.name,
        code: schools.code,
        updatedAt: schools.updatedAt,
      });

    if (!updated) {
      throw new AppError(404, "SCHOOL_NOT_FOUND", "Okul kaydı bulunamadı.");
    }

    await writeAuditLog(tx, {
      schoolId: auth.schoolId,
      actorUserId: auth.userId,
      action: "SCHOOL_POLICY_UPDATED",
      entityType: "school",
      entityId: auth.schoolId,
      metadataJson: {
        updatedKeys: Object.keys(input),
        policy: nextPolicy,
      },
    });

    return {
      schoolId: updated.id,
      schoolName: updated.name,
      schoolCode: updated.code,
      policy: nextPolicy,
      updatedAt: updated.updatedAt.toISOString(),
    };
  });
}

export async function listAuditFeed(
  db: FarabiDatabase,
  schoolId: string,
  limit: number,
): Promise<{ items: AuditFeedItemDto[] }> {
  const rows = await db
    .select({
      id: auditLogs.id,
      action: auditLogs.action,
      entityType: auditLogs.entityType,
      metadataJson: auditLogs.metadataJson,
      createdAt: auditLogs.createdAt,
      actorName: users.fullName,
      actorRole: memberships.role,
    })
    .from(auditLogs)
    .leftJoin(users, eq(users.id, auditLogs.actorUserId))
    .leftJoin(
      memberships,
      and(
        eq(memberships.schoolId, auditLogs.schoolId),
        eq(memberships.userId, auditLogs.actorUserId),
      ),
    )
    .where(eq(auditLogs.schoolId, schoolId))
    .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
    .limit(limit);

  const items: AuditFeedItemDto[] = rows.map((row) => ({
    id: row.id,
    action: row.action,
    entityType: row.entityType,
    createdAt: row.createdAt.toISOString(),
    actorName: row.actorName,
    actorRole: row.actorRole,
    safeSummary: buildSafeAuditSummary(
      row.action,
      row.entityType,
      row.metadataJson,
    ),
  }));

  return { items };
}

const FORBIDDEN_BACKUP_SETTINGS_KEYS = new Set([
  "passwordHash",
  "password_hash",
  "refreshToken",
  "refresh_token",
  "refreshTokens",
  "refresh_tokens",
  "cardToken",
  "card_token",
]);

function sanitizeBackupSettings(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "object" || raw === null) {
    return {};
  }
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!FORBIDDEN_BACKUP_SETTINGS_KEYS.has(key)) {
      clean[key] = value;
    }
  }
  return clean;
}

export async function exportSchoolBackupSnapshot(
  db: FarabiDatabase,
  auth: { schoolId: string; userId: string },
): Promise<{ json: string; filename: string }> {
  const { schoolId, userId } = auth;
  const exportedAt = new Date();

  const snapshot = await db.transaction(async (tx) => {
    const [school] = await tx
      .select({
        id: schools.id,
        name: schools.name,
        code: schools.code,
        settingsJson: schools.settingsJson,
      })
      .from(schools)
      .where(eq(schools.id, schoolId))
      .limit(1);

    if (!school) {
      throw new AppError(404, "SCHOOL_NOT_FOUND", "Okul kaydı bulunamadı.");
    }

    const unitRows = await tx
      .select({
        id: libraryUnits.id,
        name: libraryUnits.name,
        unitType: libraryUnits.unitType,
        isActive: libraryUnits.isActive,
        createdAt: libraryUnits.createdAt,
      })
      .from(libraryUnits)
      .where(eq(libraryUnits.schoolId, schoolId))
      .orderBy(asc(libraryUnits.name));

    const materialRows = await tx
      .select({
        schoolMaterialId: schoolMaterials.id,
        catalogRecordId: schoolMaterials.catalogRecordId,
        isLoanable: schoolMaterials.isLoanable,
        createdAt: schoolMaterials.createdAt,
        isbn: catalogRecords.isbn,
        title: catalogRecords.title,
        author: catalogRecords.author,
        publisher: catalogRecords.publisher,
        publicationYear: catalogRecords.publicationYear,
        editionNumber: catalogRecords.editionNumber,
        deweyCode: catalogRecords.deweyCode,
        materialType: catalogRecords.materialType,
        language: catalogRecords.language,
      })
      .from(schoolMaterials)
      .innerJoin(
        catalogRecords,
        eq(catalogRecords.id, schoolMaterials.catalogRecordId),
      )
      .where(
        and(
          eq(schoolMaterials.schoolId, schoolId),
          isNull(schoolMaterials.deletedAt),
        ),
      )
      .orderBy(asc(catalogRecords.title), asc(schoolMaterials.id));

    const copyRows = await tx
      .select({
        id: copies.id,
        schoolMaterialId: copies.schoolMaterialId,
        unitId: copies.unitId,
        assetNumber: copies.assetNumber,
        loanStatus: copies.loanStatus,
        condition: copies.condition,
        notes: copies.notes,
        createdAt: copies.createdAt,
        updatedAt: copies.updatedAt,
      })
      .from(copies)
      .where(and(eq(copies.schoolId, schoolId), isNull(copies.deletedAt)))
      .orderBy(asc(copies.assetNumber));

    // KVKK: strictly export roster fields only; never export auth hashes, tokens, or card secrets.
    const studentRows = await tx
      .select({
        id: students.id,
        schoolNumber: students.schoolNumber,
        firstName: students.firstName,
        lastName: students.lastName,
        grade: students.grade,
        section: students.section,
        isActive: students.isActive,
      })
      .from(students)
      .where(eq(students.schoolId, schoolId))
      .orderBy(asc(students.schoolNumber));

    const loanRows = await tx
      .select({
        id: loans.id,
        copyId: loans.copyId,
        studentId: loans.studentId,
        teacherUserId: loans.borrowerUserId,
        teacherFullName: users.fullName,
        academicYear: loans.academicYear,
        loanedAt: loans.loanedAt,
        dueAt: loans.dueAt,
        returnedAt: loans.returnedAt,
        lostAt: loans.lostAt,
        renewalCount: loans.renewalCount,
      })
      .from(loans)
      .leftJoin(users, eq(users.id, loans.borrowerUserId))
      .where(eq(loans.schoolId, schoolId))
      .orderBy(asc(loans.loanedAt), asc(loans.id));

    const reservationRows = await tx
      .select({
        id: reservations.id,
        schoolMaterialId: reservations.schoolMaterialId,
        studentId: reservations.studentId,
        assignedCopyId: reservations.assignedCopyId,
        queuePosition: reservations.queuePosition,
        status: reservations.status,
        expiresAt: reservations.expiresAt,
        createdAt: reservations.createdAt,
      })
      .from(reservations)
      .where(eq(reservations.schoolId, schoolId))
      .orderBy(asc(reservations.createdAt), asc(reservations.id));

    await writeAuditLog(tx, {
      schoolId,
      actorUserId: userId,
      action: "SCHOOL_BACKUP_EXPORTED",
      entityType: "school",
      entityId: schoolId,
      metadataJson: {
        unitCount: unitRows.length,
        materialCount: materialRows.length,
        copyCount: copyRows.length,
        studentCount: studentRows.length,
        loanCount: loanRows.length,
        reservationCount: reservationRows.length,
      },
    });

    return {
      schemaVersion: SCHOOL_BACKUP_SCHEMA_VERSION,
      exportedAt: exportedAt.toISOString(),
      school: {
        id: school.id,
        name: school.name,
        code: school.code,
        settingsJson: sanitizeBackupSettings(school.settingsJson),
      },
      units: unitRows.map((unit) => ({
        ...unit,
        createdAt: unit.createdAt.toISOString(),
      })),
      materials: materialRows.map((material) => ({
        ...material,
        createdAt: material.createdAt.toISOString(),
      })),
      copies: copyRows.map((copy) => ({
        ...copy,
        createdAt: copy.createdAt.toISOString(),
        updatedAt: copy.updatedAt.toISOString(),
      })),
      students: studentRows,
      loans: loanRows.map((loan) => ({
        ...loan,
        loanedAt: loan.loanedAt.toISOString(),
        dueAt: loan.dueAt.toISOString(),
        returnedAt: loan.returnedAt ? loan.returnedAt.toISOString() : null,
        lostAt: loan.lostAt ? loan.lostAt.toISOString() : null,
      })),
      reservations: reservationRows.map((res) => ({
        ...res,
        expiresAt: res.expiresAt ? res.expiresAt.toISOString() : null,
        createdAt: res.createdAt.toISOString(),
      })),
    };
  });

  const filename = `farabi-okul-yedek-${formatIsoDate(exportedAt)}.json`;
  return {
    json: JSON.stringify(snapshot, null, 2),
    filename,
  };
}

export function validateAndCanonicalizeSchoolLogoDataUrl(rawDataUrl: string): {
  dataUrl: string;
  mime: AllowedRasterMime;
  byteLength: number;
} {
  return validateAndCanonicalizeRasterDataUrl(
    rawDataUrl,
    SCHOOL_LOGO_MAX_BYTES,
    {
      codePrefix: "SCHOOL_LOGO",
      labelTr: "Okul logosu",
    },
  );
}

export async function updateSchoolLogo(
  db: FarabiDatabase,
  auth: { schoolId: string; userId: string },
  rawDataUrl: string,
): Promise<SchoolLogoResponse> {
  const validated = validateAndCanonicalizeSchoolLogoDataUrl(rawDataUrl);

  return db.transaction(async (tx) => {
    const [updated] = await tx
      .update(schools)
      .set({
        logoDataUrl: validated.dataUrl,
        updatedAt: new Date(),
      })
      .where(eq(schools.id, auth.schoolId))
      .returning({
        id: schools.id,
        logoDataUrl: schools.logoDataUrl,
      });

    if (!updated) {
      throw new AppError(404, "SCHOOL_NOT_FOUND", "Okul kaydı bulunamadı.");
    }

    await writeAuditLog(tx, {
      schoolId: auth.schoolId,
      actorUserId: auth.userId,
      action: "SCHOOL_LOGO_UPDATED",
      entityType: "school",
      entityId: auth.schoolId,
      metadataJson: {
        mime: validated.mime,
        byteLength: validated.byteLength,
      },
    });

    return {
      schoolLogoDataUrl: updated.logoDataUrl ?? null,
    };
  });
}

export async function removeSchoolLogo(
  db: FarabiDatabase,
  auth: { schoolId: string; userId: string },
): Promise<SchoolLogoResponse> {
  return db.transaction(async (tx) => {
    const [updated] = await tx
      .update(schools)
      .set({
        logoDataUrl: null,
        updatedAt: new Date(),
      })
      .where(eq(schools.id, auth.schoolId))
      .returning({
        id: schools.id,
      });

    if (!updated) {
      throw new AppError(404, "SCHOOL_NOT_FOUND", "Okul kaydı bulunamadı.");
    }

    await writeAuditLog(tx, {
      schoolId: auth.schoolId,
      actorUserId: auth.userId,
      action: "SCHOOL_LOGO_REMOVED",
      entityType: "school",
      entityId: auth.schoolId,
      metadataJson: {},
    });

    return {
      schoolLogoDataUrl: null,
    };
  });
}
