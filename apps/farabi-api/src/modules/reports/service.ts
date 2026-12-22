import { and, asc, desc, eq, gte, isNotNull, isNull, lt, sql } from "drizzle-orm";
import writeXlsxFile, { type Row } from "write-excel-file/node";
import {
  CLEARANCE_REPORT_HEADERS,
  OVERDUE_REPORT_HEADERS,
  USER_ROLE_LABELS_TR,
  formatClearanceStatusLabel,
  formatGradeSection,
  formatUnreturnedBooksSummary,
  joinFullName,
  type ClearanceReportItem,
  type ClearanceReportQuery,
  type ClearanceReportResponse,
  type ClearanceUnreturnedBook,
  type ReportsMonthlyTrendItem,
  type ReportsOverdueItem,
  type ReportsOverviewResponse,
  type ReportsPeriod,
  type ReportsTopMaterialItem,
} from "@farabi/shared";
import {
  catalogRecords,
  copies,
  loans,
  reservations,
  schoolMaterials,
  students,
  users,
  type FarabiDatabase,
} from "../../db/index";
import {
  getCopyCountsByMaterialIds,
  loanWasReturned,
  writeAuditLog,
} from "../inventory-helpers";
import { sanitizeExcelFormulaCell } from "../meb-transfer/service";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const TR_MONTH_SHORT_LABELS = [
  "Oca",
  "Şub",
  "Mar",
  "Nis",
  "May",
  "Haz",
  "Tem",
  "Ağu",
  "Eyl",
  "Eki",
  "Kas",
  "Ara",
] as const;

const trDateFormatter = new Intl.DateTimeFormat("tr-TR", {
  timeZone: "Europe/Istanbul",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

function formatIsoDate(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatDateTr(date: Date): string {
  return trDateFormatter.format(date);
}

function resolvePeriodStart(period: ReportsPeriod, now: Date): Date | null {
  switch (period) {
    case "30d":
      return new Date(now.getTime() - 30 * MS_PER_DAY);
    case "90d":
      return new Date(now.getTime() - 90 * MS_PER_DAY);
    case "180d":
      return new Date(now.getTime() - 180 * MS_PER_DAY);
    case "365d":
      return new Date(now.getTime() - 365 * MS_PER_DAY);
    case "all":
      return null;
  }
}

const trYearMonthFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Istanbul",
  year: "numeric",
  month: "2-digit",
});

function getIstanbulYearMonth(date: Date): { year: number; month: number } {
  const parts = trYearMonthFormatter.formatToParts(date);
  const year = Number(parts.find((p) => p.type === "year")?.value);
  const month = Number(parts.find((p) => p.type === "month")?.value) - 1;
  return { year, month };
}

function buildLastSixMonthBuckets(now: Date): {
  trendStart: Date;
  buckets: ReportsMonthlyTrendItem[];
} {
  const buckets: ReportsMonthlyTrendItem[] = [];
  const { year: baseYear, month: baseMonth } = getIstanbulYearMonth(now);

  for (let offset = 5; offset >= 0; offset -= 1) {
    const bucketDate = new Date(Date.UTC(baseYear, baseMonth - offset, 1));
    const year = bucketDate.getUTCFullYear();
    const monthIndex = bucketDate.getUTCMonth();
    const monthKey = `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
    const label = `${TR_MONTH_SHORT_LABELS[monthIndex]} ${year}`;
    buckets.push({
      monthKey,
      label,
      checkoutCount: 0,
      returnCount: 0,
    });
  }

  // Europe/Istanbul is permanently UTC+3 (no DST since 2016)
  const trendStart = new Date(Date.UTC(baseYear, baseMonth - 5, 1, -3, 0, 0));
  return { trendStart, buckets };
}

function computeOverdueDays(dueAt: Date, now: Date): number {
  const diffMs = now.getTime() - dueAt.getTime();
  if (diffMs <= 0) {
    return 0;
  }
  return Math.max(1, Math.floor(diffMs / MS_PER_DAY));
}

async function getDbNow(db: FarabiDatabase): Promise<Date> {
  const result = await db.execute<{ now: Date | string }>(
    sql`SELECT NOW() AS now`,
  );
  const rawNow = result.rows[0]?.now;
  return rawNow instanceof Date ? rawNow : new Date(rawNow ?? Date.now());
}

export async function getReportsOverview(
  db: FarabiDatabase,
  schoolId: string,
  period: ReportsPeriod,
): Promise<ReportsOverviewResponse> {
  const now = await getDbNow(db);
  const periodStart = resolvePeriodStart(period, now);
  const { trendStart, buckets } = buildLastSixMonthBuckets(now);

  const [
    materialCountRows,
    copySummaryRows,
    activeStudentRows,
    loanSummaryRows,
    reservationSummaryRows,
    monthlyCheckoutRows,
    monthlyReturnRows,
    topMaterialRows,
    overdueRows,
  ] = await Promise.all([
    db
      .select({ totalMaterials: sql<number>`count(*)::int` })
      .from(schoolMaterials)
      .where(
        and(
          eq(schoolMaterials.schoolId, schoolId),
          isNull(schoolMaterials.deletedAt),
        ),
      ),
    db
      .select({
        totalCopies: sql<number>`count(*)::int`,
        availableCopies: sql<number>`count(*) filter (where ${copies.loanStatus} = 'available')::int`,
        loanedCopies: sql<number>`count(*) filter (where ${copies.loanStatus} = 'loaned')::int`,
        reservedCopies: sql<number>`count(*) filter (where ${copies.loanStatus} = 'reserved')::int`,
        damagedOrRepairCopies: sql<number>`count(*) filter (where ${copies.condition} in ('damaged', 'under_repair'))::int`,
      })
      .from(copies)
      .where(and(eq(copies.schoolId, schoolId), isNull(copies.deletedAt))),
    db
      .select({ activeStudents: sql<number>`count(*)::int` })
      .from(students)
      .where(
        and(eq(students.schoolId, schoolId), eq(students.isActive, true)),
      ),
    db
      .select({
        activeLoans: sql<number>`count(*) filter (where ${loans.returnedAt} is null)::int`,
        overdueLoans: sql<number>`count(*) filter (where ${loans.returnedAt} is null and ${loans.dueAt} < ${now})::int`,
        loansInPeriod: periodStart
          ? sql<number>`count(*) filter (where ${loans.loanedAt} >= ${periodStart})::int`
          : sql<number>`count(*)::int`,
        returnsInPeriod: periodStart
          ? sql<number>`count(*) filter (where ${loanWasReturned} and ${loans.returnedAt} >= ${periodStart})::int`
          : sql<number>`count(*) filter (where ${loanWasReturned})::int`,
      })
      .from(loans)
      .where(eq(loans.schoolId, schoolId)),
    db
      .select({
        waitingReservations: sql<number>`count(*) filter (where ${reservations.status} = 'waiting')::int`,
        readyReservations: sql<number>`count(*) filter (where ${reservations.status} = 'ready')::int`,
      })
      .from(reservations)
      .where(eq(reservations.schoolId, schoolId)),
    db
      .select({
        monthKey: sql<string>`to_char(date_trunc('month', ${loans.loanedAt} AT TIME ZONE 'Europe/Istanbul'), 'YYYY-MM')`,
        checkoutCount: sql<number>`count(*)::int`,
      })
      .from(loans)
      .where(
        and(eq(loans.schoolId, schoolId), gte(loans.loanedAt, trendStart)),
      )
      .groupBy(
        sql`date_trunc('month', ${loans.loanedAt} AT TIME ZONE 'Europe/Istanbul')`,
      ),
    db
      .select({
        monthKey: sql<string>`to_char(date_trunc('month', ${loans.returnedAt} AT TIME ZONE 'Europe/Istanbul'), 'YYYY-MM')`,
        returnCount: sql<number>`count(*)::int`,
      })
      .from(loans)
      .where(
        and(
          eq(loans.schoolId, schoolId),
          loanWasReturned,
          gte(loans.returnedAt, trendStart),
        ),
      )
      .groupBy(
        sql`date_trunc('month', ${loans.returnedAt} AT TIME ZONE 'Europe/Istanbul')`,
      ),
    db
      .select({
        schoolMaterialId: schoolMaterials.id,
        title: catalogRecords.title,
        author: catalogRecords.author,
        isbn: catalogRecords.isbn,
        loanCount: sql<number>`count(${loans.id})::int`,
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
      .where(
        and(
          eq(loans.schoolId, schoolId),
          isNull(schoolMaterials.deletedAt),
          ...(periodStart ? [gte(loans.loanedAt, periodStart)] : []),
        ),
      )
      .groupBy(
        schoolMaterials.id,
        catalogRecords.title,
        catalogRecords.author,
        catalogRecords.isbn,
      )
      .orderBy(desc(sql`count(${loans.id})`), asc(catalogRecords.title))
      .limit(10),
    db
      .select({
        loanId: loans.id,
        studentId: loans.studentId,
        firstName: students.firstName,
        lastName: students.lastName,
        schoolNumber: students.schoolNumber,
        grade: students.grade,
        section: students.section,
        teacherFullName: users.fullName,
        title: catalogRecords.title,
        assetNumber: copies.assetNumber,
        dueAt: loans.dueAt,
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
      .where(
        and(
          eq(loans.schoolId, schoolId),
          isNull(loans.returnedAt),
          lt(loans.dueAt, now),
        ),
      )
      .orderBy(asc(loans.dueAt), asc(copies.assetNumber))
      .limit(50),
  ]);

  const trendByKey = new Map(buckets.map((bucket) => [bucket.monthKey, bucket]));
  for (const row of monthlyCheckoutRows) {
    const target = trendByKey.get(row.monthKey);
    if (target) {
      target.checkoutCount = Number(row.checkoutCount ?? 0);
    }
  }
  for (const row of monthlyReturnRows) {
    const target = trendByKey.get(row.monthKey);
    if (target) {
      target.returnCount = Number(row.returnCount ?? 0);
    }
  }

  const topMaterialIds = topMaterialRows.map((row) => row.schoolMaterialId);
  const copyCountsMap = await getCopyCountsByMaterialIds(
    db,
    schoolId,
    topMaterialIds,
  );

  const topMaterials: ReportsTopMaterialItem[] = topMaterialRows.map((row) => {
    const counts = copyCountsMap.get(row.schoolMaterialId);
    return {
      schoolMaterialId: row.schoolMaterialId,
      title: row.title,
      author: row.author,
      isbn: row.isbn,
      loanCount: Number(row.loanCount ?? 0),
      availableCopies: counts?.availableCopies ?? 0,
      totalCopies: counts?.totalCopies ?? 0,
    };
  });

  const overdueItems: ReportsOverdueItem[] = overdueRows.map((row) => ({
    loanId: row.loanId,
    studentId: row.studentId,
    studentFullName:
      row.firstName !== null && row.lastName !== null
        ? `${row.firstName} ${row.lastName}`
        : null,
    schoolNumber: row.schoolNumber,
    grade: row.grade,
    section: row.section,
    teacherFullName: row.teacherFullName,
    title: row.title,
    assetNumber: row.assetNumber,
    dueAt: row.dueAt.toISOString(),
    overdueDays: computeOverdueDays(row.dueAt, now),
  }));

  const copySummary = copySummaryRows[0];
  const loanSummary = loanSummaryRows[0];
  const reservationSummary = reservationSummaryRows[0];

  return {
    period,
    generatedAt: now.toISOString(),
    summary: {
      totalMaterials: Number(materialCountRows[0]?.totalMaterials ?? 0),
      totalCopies: Number(copySummary?.totalCopies ?? 0),
      availableCopies: Number(copySummary?.availableCopies ?? 0),
      loanedCopies: Number(copySummary?.loanedCopies ?? 0),
      reservedCopies: Number(copySummary?.reservedCopies ?? 0),
      damagedOrRepairCopies: Number(copySummary?.damagedOrRepairCopies ?? 0),
      activeStudents: Number(activeStudentRows[0]?.activeStudents ?? 0),
      activeLoans: Number(loanSummary?.activeLoans ?? 0),
      overdueLoans: Number(loanSummary?.overdueLoans ?? 0),
      waitingReservations: Number(
        reservationSummary?.waitingReservations ?? 0,
      ),
      readyReservations: Number(reservationSummary?.readyReservations ?? 0),
      loansInPeriod: Number(loanSummary?.loansInPeriod ?? 0),
      returnsInPeriod: Number(loanSummary?.returnsInPeriod ?? 0),
    },
    monthlyTrend: buckets,
    topMaterials,
    overdueItems,
  };
}

export async function exportOverdueReportWorkbook(
  db: FarabiDatabase,
  auth: { schoolId: string; userId: string },
): Promise<{ buffer: Buffer; filename: string; rowCount: number }> {
  const { schoolId, userId } = auth;

  const { now, rows } = await db.transaction(async (tx) => {
    const nowResult = await tx.execute<{ now: Date | string }>(
      sql`SELECT NOW() AS now`,
    );
    const rawNow = nowResult.rows[0]?.now;
    const dbNow = rawNow instanceof Date ? rawNow : new Date(rawNow ?? Date.now());

    const overdueData = await tx
      .select({
        schoolNumber: students.schoolNumber,
        firstName: students.firstName,
        lastName: students.lastName,
        grade: students.grade,
        section: students.section,
        teacherFullName: users.fullName,
        title: catalogRecords.title,
        assetNumber: copies.assetNumber,
        loanedAt: loans.loanedAt,
        dueAt: loans.dueAt,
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
      .where(
        and(
          eq(loans.schoolId, schoolId),
          isNull(loans.returnedAt),
          lt(loans.dueAt, dbNow),
        ),
      )
      .orderBy(asc(loans.dueAt), asc(copies.assetNumber));

    // KVKK: log count only, zero student PII in audit_logs.
    await writeAuditLog(tx, {
      schoolId,
      actorUserId: userId,
      action: "OVERDUE_REPORT_EXPORTED",
      entityType: "report",
      entityId: schoolId,
      metadataJson: { rowCount: overdueData.length },
    });

    return { now: dbNow, rows: overdueData };
  });

  const headerRow: Row = OVERDUE_REPORT_HEADERS.map((header) => ({
    value: header,
    type: String,
    fontWeight: "bold",
  }));

  const dataRows: Row[] = rows.map((row) => {
    const fullName =
      row.firstName !== null && row.lastName !== null
        ? `${row.firstName} ${row.lastName}`
        : (row.teacherFullName ?? "");
    const classSection =
      row.teacherFullName !== null
        ? USER_ROLE_LABELS_TR.teacher
        : row.grade !== null && row.section !== null
        ? `${row.grade}/${row.section}`
        : (row.grade ?? row.section ?? "");

    return [
      {
        value: sanitizeExcelFormulaCell(row.schoolNumber ?? ""),
        type: String,
      },
      {
        value: sanitizeExcelFormulaCell(fullName),
        type: String,
      },
      {
        value: sanitizeExcelFormulaCell(classSection),
        type: String,
      },
      {
        value: sanitizeExcelFormulaCell(row.title),
        type: String,
      },
      {
        value: sanitizeExcelFormulaCell(row.assetNumber),
        type: String,
      },
      {
        value: formatDateTr(row.loanedAt),
        type: String,
      },
      {
        value: formatDateTr(row.dueAt),
        type: String,
      },
      {
        value: computeOverdueDays(row.dueAt, now),
        type: Number,
      },
    ];
  });

  const buffer = await writeXlsxFile([headerRow, ...dataRows], {
    sheet: "Gecikmiş Ödünçler",
    stickyRowsCount: 1,
    columns: [
      { width: 14 },
      { width: 28 },
      { width: 14 },
      { width: 38 },
      { width: 18 },
      { width: 16 },
      { width: 18 },
      { width: 14 },
    ],
  }).toBuffer();

  const filename = `farabi-gecikmis-oduncler-${formatIsoDate(now)}.xlsx`;
  return { buffer, filename, rowCount: rows.length };
}

function buildClearanceDataFromRows(params: {
  studentRows: ReadonlyArray<{
    id: string;
    schoolNumber: string;
    firstName: string;
    lastName: string;
    grade: string;
    section: string;
  }>;
  openLoanRows: ReadonlyArray<{
    loanId: string;
    studentId: string | null;
    copyBarcode: string;
    title: string;
    dueAt: Date;
  }>;
  gradeSectionFilter: string | undefined;
  onlyPending: boolean;
  now: Date;
}): ClearanceReportResponse {
  const { studentRows, openLoanRows, gradeSectionFilter, onlyPending, now } =
    params;

  const gradeSectionSet = new Set<string>();
  for (const s of studentRows) {
    gradeSectionSet.add(formatGradeSection(s.grade, s.section));
  }
  const availableGradeSections = [...gradeSectionSet].sort((a, b) =>
    a.localeCompare(b, "tr-TR", { numeric: true }),
  );

  const normalizedFilter = gradeSectionFilter
    ? gradeSectionFilter.toLocaleUpperCase("tr-TR")
    : null;

  const scopedStudents = normalizedFilter
    ? studentRows.filter(
        (s) =>
          formatGradeSection(s.grade, s.section).toLocaleUpperCase("tr-TR") ===
          normalizedFilter,
      )
    : studentRows;

  const booksByStudent = new Map<string, ClearanceUnreturnedBook[]>();
  for (const loan of openLoanRows) {
    if (!loan.studentId) {
      continue;
    }
    const overdueDays = computeOverdueDays(loan.dueAt, now);
    const list = booksByStudent.get(loan.studentId) ?? [];
    list.push({
      loanId: loan.loanId,
      copyBarcode: loan.copyBarcode,
      title: loan.title,
      dueAt: loan.dueAt.toISOString(),
      isOverdue: overdueDays > 0,
      overdueDays,
    });
    booksByStudent.set(loan.studentId, list);
  }

  let clearedStudents = 0;
  let pendingStudents = 0;
  let totalActiveLoans = 0;
  let totalOverdueLoans = 0;

  const allItems: ClearanceReportItem[] = scopedStudents.map((s) => {
    const unreturnedBooks = booksByStudent.get(s.id) ?? [];
    const activeLoanCount = unreturnedBooks.length;
    const overdueLoanCount = unreturnedBooks.filter((b) => b.isOverdue).length;
    const clearanceStatus = activeLoanCount > 0 ? "pending" : "cleared";

    if (clearanceStatus === "pending") {
      pendingStudents += 1;
    } else {
      clearedStudents += 1;
    }
    totalActiveLoans += activeLoanCount;
    totalOverdueLoans += overdueLoanCount;

    return {
      studentId: s.id,
      schoolNumber: s.schoolNumber,
      fullName: joinFullName(s.firstName, s.lastName),
      gradeSection: formatGradeSection(s.grade, s.section),
      clearanceStatus,
      activeLoanCount,
      overdueLoanCount,
      unreturnedBooks,
    };
  });

  allItems.sort((a, b) => {
    const classCmp = a.gradeSection.localeCompare(b.gradeSection, "tr-TR", {
      numeric: true,
    });
    if (classCmp !== 0) {
      return classCmp;
    }
    if (a.clearanceStatus !== b.clearanceStatus) {
      return a.clearanceStatus === "pending" ? -1 : 1;
    }
    return a.schoolNumber.localeCompare(b.schoolNumber, "tr-TR", {
      numeric: true,
    });
  });

  const items = onlyPending
    ? allItems.filter((item) => item.clearanceStatus === "pending")
    : allItems;

  return {
    summary: {
      totalStudents: scopedStudents.length,
      clearedStudents,
      pendingStudents,
      totalActiveLoans,
      totalOverdueLoans,
    },
    availableGradeSections,
    items,
  };
}

export async function getClearanceReport(
  db: FarabiDatabase,
  schoolId: string,
  query: ClearanceReportQuery,
): Promise<ClearanceReportResponse> {
  const now = await getDbNow(db);

  const [studentRows, openLoanRows] = await Promise.all([
    db
      .select({
        id: students.id,
        schoolNumber: students.schoolNumber,
        firstName: students.firstName,
        lastName: students.lastName,
        grade: students.grade,
        section: students.section,
      })
      .from(students)
      .where(
        and(eq(students.schoolId, schoolId), eq(students.isActive, true)),
      ),
    db
      .select({
        loanId: loans.id,
        studentId: loans.studentId,
        copyBarcode: copies.assetNumber,
        title: catalogRecords.title,
        dueAt: loans.dueAt,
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
      .where(
        and(
          eq(loans.schoolId, schoolId),
          isNull(loans.returnedAt),
          isNotNull(loans.studentId),
        ),
      )
      .orderBy(asc(loans.dueAt), asc(copies.assetNumber)),
  ]);

  return buildClearanceDataFromRows({
    studentRows,
    openLoanRows,
    gradeSectionFilter: query.gradeSection,
    onlyPending: query.onlyPending,
    now,
  });
}

export async function exportClearanceReportWorkbook(
  db: FarabiDatabase,
  auth: { schoolId: string; userId: string },
  query: ClearanceReportQuery,
): Promise<{ buffer: Buffer; filename: string; rowCount: number }> {
  const { schoolId, userId } = auth;

  const { now, report } = await db.transaction(async (tx) => {
    const nowResult = await tx.execute<{ now: Date | string }>(
      sql`SELECT NOW() AS now`,
    );
    const rawNow = nowResult.rows[0]?.now;
    const dbNow = rawNow instanceof Date ? rawNow : new Date(rawNow ?? Date.now());

    const [studentRows, openLoanRows] = await Promise.all([
      tx
        .select({
          id: students.id,
          schoolNumber: students.schoolNumber,
          firstName: students.firstName,
          lastName: students.lastName,
          grade: students.grade,
          section: students.section,
        })
        .from(students)
        .where(
          and(eq(students.schoolId, schoolId), eq(students.isActive, true)),
        ),
      tx
        .select({
          loanId: loans.id,
          studentId: loans.studentId,
          copyBarcode: copies.assetNumber,
          title: catalogRecords.title,
          dueAt: loans.dueAt,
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
        .where(
          and(
            eq(loans.schoolId, schoolId),
            isNull(loans.returnedAt),
            isNotNull(loans.studentId),
          ),
        )
        .orderBy(asc(loans.dueAt), asc(copies.assetNumber)),
    ]);

    const clearance = buildClearanceDataFromRows({
      studentRows,
      openLoanRows,
      gradeSectionFilter: query.gradeSection,
      onlyPending: query.onlyPending,
      now: dbNow,
    });

    // KVKK: log aggregate counts only — zero student names or school numbers.
    await writeAuditLog(tx, {
      schoolId,
      actorUserId: userId,
      action: "CLEARANCE_REPORT_EXPORTED",
      entityType: "report",
      entityId: schoolId,
      metadataJson: {
        hasGradeFilter: Boolean(query.gradeSection),
        onlyPending: query.onlyPending,
        totalStudents: clearance.summary.totalStudents,
        pendingStudents: clearance.summary.pendingStudents,
        totalActiveLoans: clearance.summary.totalActiveLoans,
      },
    });

    return { now: dbNow, report: clearance };
  });

  const headerRow: Row = CLEARANCE_REPORT_HEADERS.map((header) => ({
    value: header,
    type: String,
    fontWeight: "bold",
  }));

  const dataRows: Row[] = report.items.map((item) => {
    const booksSummary = formatUnreturnedBooksSummary(
      item.unreturnedBooks.map((book) => ({
        copyBarcode: book.copyBarcode,
        title: book.title,
        dueAtTr: formatDateTr(new Date(book.dueAt)),
      })),
    );

    return [
      { value: sanitizeExcelFormulaCell(item.schoolNumber), type: String },
      { value: sanitizeExcelFormulaCell(item.fullName), type: String },
      { value: sanitizeExcelFormulaCell(item.gradeSection), type: String },
      {
        value: sanitizeExcelFormulaCell(
          formatClearanceStatusLabel(item.clearanceStatus),
        ),
        type: String,
      },
      { value: item.activeLoanCount, type: Number },
      { value: item.overdueLoanCount, type: Number },
      { value: sanitizeExcelFormulaCell(booksSummary), type: String },
    ];
  });

  const buffer = await writeXlsxFile([headerRow, ...dataRows], {
    sheet: "İlişik Kesme",
    stickyRowsCount: 1,
    columns: [
      { width: 14 },
      { width: 28 },
      { width: 14 },
      { width: 20 },
      { width: 18 },
      { width: 20 },
      { width: 52 },
    ],
  }).toBuffer();

  const filename = `farabi-ilisik-kesme-${formatIsoDate(now)}.xlsx`;
  return { buffer, filename, rowCount: report.items.length };
}

