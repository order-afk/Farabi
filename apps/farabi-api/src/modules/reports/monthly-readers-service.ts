import fontkit from "@pdf-lib/fontkit";
import { and, eq, gte, isNotNull, lt, sql } from "drizzle-orm";
import { PDFDocument, rgb } from "pdf-lib";
import {
  formatGradeSection,
  formatYearMonthLabelTr,
  isValidYearMonthKey,
  joinFullName,
  type MonthlyReaderClassDto,
  type MonthlyReaderStudentDto,
  type MonthlyReadersReportDto,
} from "@farabi/shared";
import {
  loans,
  schools,
  students,
  type FarabiDatabase,
} from "../../db/index";
import { AppError } from "../../errors";
import { writeAuditLog } from "../inventory-helpers";
import {
  A4_HEIGHT_PT,
  A4_WIDTH_PT,
  MM_TO_PT,
  loadBundledFonts,
  truncateText,
} from "../labels/pdf-helpers";

export function resolveCurrentYearMonthKey(now = new Date()): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

export function resolveMonthBoundsUtc(rawMonth?: string): {
  month: string;
  monthStart: Date;
  nextMonthStart: Date;
} {
  const month =
    rawMonth && rawMonth.trim().length > 0
      ? rawMonth.trim()
      : resolveCurrentYearMonthKey();

  if (!isValidYearMonthKey(month)) {
    throw new AppError(
      400,
      "INVALID_MONTH",
      "Ay parametresi YYYY-MM formatında olmalıdır.",
    );
  }

  const year = Number(month.slice(0, 4));
  const monthIndex = Number(month.slice(5, 7)) - 1;
  const monthStart = new Date(Date.UTC(year, monthIndex, 1));
  const nextMonthStart = new Date(Date.UTC(year, monthIndex + 1, 1));
  return { month, monthStart, nextMonthStart };
}

export async function getMonthlyReadersReport(
  db: FarabiDatabase,
  schoolId: string,
  rawMonth?: string,
): Promise<MonthlyReadersReportDto> {
  const { month, monthStart, nextMonthStart } = resolveMonthBoundsUtc(rawMonth);

  const [schoolRow] = await db
    .select({ name: schools.name })
    .from(schools)
    .where(eq(schools.id, schoolId))
    .limit(1);

  const schoolName = schoolRow?.name ?? "Okul Kütüphanesi";

  const [totalsRows, topStudentRows, topClassRows] = await Promise.all([
    db
      .select({
        totalReturnedBooks: sql<number>`count(*)::int`,
        activeReadersCount: sql<number>`count(distinct ${loans.studentId})::int`,
      })
      .from(loans)
      .innerJoin(
        students,
        and(
          eq(students.schoolId, loans.schoolId),
          eq(students.id, loans.studentId),
        ),
      )
      .where(
        and(
          eq(loans.schoolId, schoolId),
          isNotNull(loans.returnedAt),
          gte(loans.returnedAt, monthStart),
          lt(loans.returnedAt, nextMonthStart),
        ),
      ),
    db
      .select({
        studentId: students.id,
        firstName: students.firstName,
        lastName: students.lastName,
        grade: students.grade,
        section: students.section,
        schoolNumber: students.schoolNumber,
        returnedBooksCount: sql<number>`count(*)::int`,
      })
      .from(loans)
      .innerJoin(
        students,
        and(
          eq(students.schoolId, loans.schoolId),
          eq(students.id, loans.studentId),
        ),
      )
      .where(
        and(
          eq(loans.schoolId, schoolId),
          isNotNull(loans.returnedAt),
          gte(loans.returnedAt, monthStart),
          lt(loans.returnedAt, nextMonthStart),
        ),
      )
      .groupBy(
        students.id,
        students.firstName,
        students.lastName,
        students.grade,
        students.section,
        students.schoolNumber,
      )
      .orderBy(
        sql`count(*) desc`,
        students.firstName,
        students.lastName,
      )
      .limit(10),
    db
      .select({
        grade: students.grade,
        section: students.section,
        returnedBooksCount: sql<number>`count(*)::int`,
        uniqueReadersCount: sql<number>`count(distinct ${loans.studentId})::int`,
      })
      .from(loans)
      .innerJoin(
        students,
        and(
          eq(students.schoolId, loans.schoolId),
          eq(students.id, loans.studentId),
        ),
      )
      .where(
        and(
          eq(loans.schoolId, schoolId),
          isNotNull(loans.returnedAt),
          gte(loans.returnedAt, monthStart),
          lt(loans.returnedAt, nextMonthStart),
        ),
      )
      .groupBy(students.grade, students.section)
      .orderBy(
        sql`count(*) desc`,
        sql`count(distinct ${loans.studentId}) desc`,
        students.grade,
        students.section,
      )
      .limit(5),
  ]);

  const topStudents: MonthlyReaderStudentDto[] = topStudentRows.map(
    (row, idx) => ({
      rank: idx + 1,
      studentId: row.studentId,
      fullName: joinFullName(row.firstName, row.lastName),
      grade: row.grade,
      section: row.section,
      schoolNumber: row.schoolNumber,
      returnedBooksCount: Number(row.returnedBooksCount ?? 0),
    }),
  );

  const topClasses: MonthlyReaderClassDto[] = topClassRows.map((row, idx) => ({
    rank: idx + 1,
    grade: row.grade,
    section: row.section,
    returnedBooksCount: Number(row.returnedBooksCount ?? 0),
    uniqueReadersCount: Number(row.uniqueReadersCount ?? 0),
  }));

  const totals = totalsRows[0];

  return {
    month,
    monthLabelTr: formatYearMonthLabelTr(month),
    schoolName,
    totalReturnedBooks: Number(totals?.totalReturnedBooks ?? 0),
    activeReadersCount: Number(totals?.activeReadersCount ?? 0),
    topStudents,
    topClasses,
  };
}

export async function generateMonthlyReadersPdf(
  db: FarabiDatabase,
  auth: { schoolId: string; userId: string },
  rawMonth?: string,
): Promise<{ buffer: Buffer; filename: string }> {
  const report = await getMonthlyReadersReport(db, auth.schoolId, rawMonth);
  const { regular: regularBytes, bold: boldBytes } = await loadBundledFonts();

  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);
  const fontRegular = await pdfDoc.embedFont(regularBytes, { subset: true });
  const fontBold = await pdfDoc.embedFont(boldBytes, { subset: true });

  const page = pdfDoc.addPage([A4_WIDTH_PT, A4_HEIGHT_PT]);
  const marginX = 16 * MM_TO_PT;
  const contentWidth = A4_WIDTH_PT - marginX * 2;

  const ink = rgb(0.11, 0.14, 0.19);
  const muted = rgb(0.38, 0.42, 0.48);
  const accent = rgb(0.11, 0.31, 0.25);
  const gold = rgb(0.68, 0.51, 0.18);
  const line = rgb(0.84, 0.82, 0.78);
  const surface = rgb(0.97, 0.96, 0.93);

  // Outer ceremonial hairline frame
  page.drawRectangle({
    x: 10 * MM_TO_PT,
    y: 10 * MM_TO_PT,
    width: A4_WIDTH_PT - 20 * MM_TO_PT,
    height: A4_HEIGHT_PT - 20 * MM_TO_PT,
    borderColor: line,
    borderWidth: 1,
  });

  // Top accent bar
  page.drawRectangle({
    x: 10 * MM_TO_PT,
    y: A4_HEIGHT_PT - 14 * MM_TO_PT,
    width: A4_WIDTH_PT - 20 * MM_TO_PT,
    height: 4 * MM_TO_PT,
    color: accent,
  });

  let y = A4_HEIGHT_PT - 28 * MM_TO_PT;

  page.drawText(truncateText(report.schoolName.toLocaleUpperCase("tr-TR"), 64), {
    x: marginX,
    y,
    size: 11,
    font: fontBold,
    color: accent,
  });
  y -= 20;

  page.drawText(`${report.monthLabelTr} Ayın Okurları ve Ödül Özeti`, {
    x: marginX,
    y,
    size: 18,
    font: fontBold,
    color: ink,
  });
  y -= 15;

  page.drawText(
    "Doğrulanmış kütüphane iade kayıtları üzerinden hazırlanmıştır · FARABİ",
    {
      x: marginX,
      y,
      size: 9,
      font: fontRegular,
      color: muted,
    },
  );
  y -= 18;

  // Summary KPI strip
  const boxGap = 10;
  const boxWidth = (contentWidth - boxGap * 2) / 3;
  const boxHeight = 46;
  const topClassLabel = report.topClasses[0]
    ? formatGradeSection(report.topClasses[0].grade, report.topClasses[0].section)
    : "—";

  const kpis = [
    { label: "İade Edilen Kitap", value: String(report.totalReturnedBooks) },
    { label: "Aktif Okur Sayısı", value: String(report.activeReadersCount) },
    { label: "Ayın En Aktif Sınıfı", value: topClassLabel },
  ];

  for (let i = 0; i < kpis.length; i += 1) {
    const kpi = kpis[i]!;
    const x = marginX + i * (boxWidth + boxGap);
    page.drawRectangle({
      x,
      y: y - boxHeight,
      width: boxWidth,
      height: boxHeight,
      color: surface,
      borderColor: line,
      borderWidth: 0.75,
    });
    page.drawText(kpi.label, {
      x: x + 10,
      y: y - 16,
      size: 8.5,
      font: fontRegular,
      color: muted,
    });
    page.drawText(kpi.value, {
      x: x + 10,
      y: y - 36,
      size: 15,
      font: fontBold,
      color: ink,
    });
  }

  y -= boxHeight + 22;

  // Section 1: Top 10 Students
  page.drawText("En Çok Okuyan Öğrenciler (İlk 10)", {
    x: marginX,
    y,
    size: 12,
    font: fontBold,
    color: accent,
  });
  y -= 8;
  page.drawLine({
    start: { x: marginX, y },
    end: { x: marginX + contentWidth, y },
    thickness: 1,
    color: gold,
  });
  y -= 16;

  // Table Header
  page.drawRectangle({
    x: marginX,
    y: y - 6,
    width: contentWidth,
    height: 18,
    color: surface,
  });
  page.drawText("Sıra", {
    x: marginX + 6,
    y,
    size: 8.5,
    font: fontBold,
    color: muted,
  });
  page.drawText("Ad Soyad", {
    x: marginX + 42,
    y,
    size: 8.5,
    font: fontBold,
    color: muted,
  });
  page.drawText("Sınıf / Şube", {
    x: marginX + 275,
    y,
    size: 8.5,
    font: fontBold,
    color: muted,
  });
  page.drawText("Okul No", {
    x: marginX + 355,
    y,
    size: 8.5,
    font: fontBold,
    color: muted,
  });
  page.drawText("İade Kitap", {
    x: marginX + 425,
    y,
    size: 8.5,
    font: fontBold,
    color: muted,
  });
  y -= 20;

  if (report.topStudents.length === 0) {
    page.drawText("Bu ay için doğrulanmış kitap iadesi kaydı bulunmamaktadır.", {
      x: marginX + 6,
      y,
      size: 9.5,
      font: fontRegular,
      color: muted,
    });
    y -= 22;
  } else {
    for (const st of report.topStudents) {
      page.drawText(`${st.rank}.`, {
        x: marginX + 8,
        y,
        size: 9.5,
        font: fontBold,
        color: ink,
      });
      page.drawText(truncateText(st.fullName, 34), {
        x: marginX + 42,
        y,
        size: 9.5,
        font: fontRegular,
        color: ink,
      });
      page.drawText(formatGradeSection(st.grade, st.section), {
        x: marginX + 275,
        y,
        size: 9.5,
        font: fontRegular,
        color: ink,
      });
      page.drawText(st.schoolNumber, {
        x: marginX + 355,
        y,
        size: 9.5,
        font: fontRegular,
        color: muted,
      });
      page.drawText(`${st.returnedBooksCount} kitap`, {
        x: marginX + 425,
        y,
        size: 9.5,
        font: fontBold,
        color: accent,
      });
      y -= 6;
      page.drawLine({
        start: { x: marginX, y },
        end: { x: marginX + contentWidth, y },
        thickness: 0.5,
        color: line,
      });
      y -= 14;
    }
  }

  y -= 16;

  // Section 2: Top 5 Classes
  page.drawText("En Aktif Sınıflar (İlk 5)", {
    x: marginX,
    y,
    size: 12,
    font: fontBold,
    color: accent,
  });
  y -= 8;
  page.drawLine({
    start: { x: marginX, y },
    end: { x: marginX + contentWidth, y },
    thickness: 1,
    color: gold,
  });
  y -= 16;

  page.drawRectangle({
    x: marginX,
    y: y - 6,
    width: contentWidth,
    height: 18,
    color: surface,
  });
  page.drawText("Sıra", {
    x: marginX + 6,
    y,
    size: 8.5,
    font: fontBold,
    color: muted,
  });
  page.drawText("Sınıf / Şube", {
    x: marginX + 48,
    y,
    size: 8.5,
    font: fontBold,
    color: muted,
  });
  page.drawText("Okur Sayısı", {
    x: marginX + 260,
    y,
    size: 8.5,
    font: fontBold,
    color: muted,
  });
  page.drawText("Toplam İade Kitap", {
    x: marginX + 380,
    y,
    size: 8.5,
    font: fontBold,
    color: muted,
  });
  y -= 20;

  if (report.topClasses.length === 0) {
    page.drawText("Bu ay için sınıf sıralaması oluşturacak iade kaydı yok.", {
      x: marginX + 6,
      y,
      size: 9.5,
      font: fontRegular,
      color: muted,
    });
    y -= 22;
  } else {
    for (const cls of report.topClasses) {
      page.drawText(`${cls.rank}.`, {
        x: marginX + 8,
        y,
        size: 9.5,
        font: fontBold,
        color: ink,
      });
      page.drawText(formatGradeSection(cls.grade, cls.section), {
        x: marginX + 48,
        y,
        size: 9.5,
        font: fontBold,
        color: ink,
      });
      page.drawText(`${cls.uniqueReadersCount} öğrenci`, {
        x: marginX + 260,
        y,
        size: 9.5,
        font: fontRegular,
        color: muted,
      });
      page.drawText(`${cls.returnedBooksCount} kitap`, {
        x: marginX + 380,
        y,
        size: 9.5,
        font: fontBold,
        color: accent,
      });
      y -= 6;
      page.drawLine({
        start: { x: marginX, y },
        end: { x: marginX + contentWidth, y },
        thickness: 0.5,
        color: line,
      });
      y -= 14;
    }
  }

  // Formal signature footer
  const sigY = 30 * MM_TO_PT;
  page.drawLine({
    start: { x: marginX, y: sigY + 18 },
    end: { x: marginX + 160, y: sigY + 18 },
    thickness: 0.75,
    color: muted,
  });
  page.drawText("Kütüphane Sorumlusu", {
    x: marginX,
    y: sigY + 4,
    size: 9,
    font: fontBold,
    color: ink,
  });

  page.drawLine({
    start: { x: marginX + contentWidth - 160, y: sigY + 18 },
    end: { x: marginX + contentWidth, y: sigY + 18 },
    thickness: 0.75,
    color: muted,
  });
  page.drawText("Okul Müdürlüğü", {
    x: marginX + contentWidth - 160,
    y: sigY + 4,
    size: 9,
    font: fontBold,
    color: ink,
  });

  const pdfBytes = await pdfDoc.save();
  const buffer = Buffer.from(pdfBytes);

  // Audit log strictly stores the month key — zero student PII.
  await writeAuditLog(db, {
    schoolId: auth.schoolId,
    actorUserId: auth.userId,
    action: "MONTHLY_READERS_PDF_GENERATED",
    entityType: "report",
    entityId: auth.schoolId,
    metadataJson: { month: report.month },
  });

  return {
    buffer,
    filename: `farabi-ayin-okurlari-${report.month}.pdf`,
  };
}
