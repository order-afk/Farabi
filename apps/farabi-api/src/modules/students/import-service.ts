import { and, eq, inArray } from "drizzle-orm";
import { readSheet, type CellValue, type SheetData } from "read-excel-file/node";
import writeXlsxFile, { type Row } from "write-excel-file/node";
import {
  STUDENT_IMPORT_HEADERS,
  STUDENT_IMPORT_MAX_ROWS,
  formatGradeSection,
  joinFullName,
  normalizeStudentImportCell,
  parseGradeSection,
  studentImportRowSchema,
  validateStudentImportHeaders,
  type StudentImportCommitParsed,
  type StudentImportCommitResponse,
  type StudentImportPreviewResponse,
  type StudentImportPreviewRow,
} from "@farabi/shared";
import {
  libraryCards,
  students,
  type FarabiDatabase,
} from "../../db/index";
import { AppError } from "../../errors";
import { isPgConcurrencyConflict, writeAuditLog } from "../inventory-helpers";
import { formatIsoDate } from "../labels/pdf-helpers";
import { sanitizeExcelFormulaCell } from "../meb-transfer/service";
import { generateStudentCardToken, type AuthContext } from "./service";

function extractCellText(value: CellValue | null | undefined): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  return "";
}

export async function buildStudentImportTemplate(): Promise<{
  buffer: Buffer;
  filename: string;
}> {
  const headerRow: Row = STUDENT_IMPORT_HEADERS.map((header) => ({
    value: header,
    type: String,
    fontWeight: "bold",
  }));

  const exampleRow: Row = [
    { value: sanitizeExcelFormulaCell("1001"), type: String },
    { value: sanitizeExcelFormulaCell("Örnek"), type: String },
    { value: sanitizeExcelFormulaCell("Öğrenci"), type: String },
    { value: sanitizeExcelFormulaCell("9/A"), type: String },
  ];

  const buffer = await writeXlsxFile([headerRow, exampleRow], {
    sheet: "Öğrenci Listesi",
    stickyRowsCount: 1,
    columns: [
      { width: 16 },
      { width: 22 },
      { width: 22 },
      { width: 16 },
    ],
  }).toBuffer();

  return {
    buffer,
    filename: `farabi-ogrenci-aktarim-sablonu-${formatIsoDate(new Date())}.xlsx`,
  };
}

interface RawStudentRow {
  rowNumber: number;
  schoolNumber: string;
  firstName: string;
  lastName: string;
  gradeSection: string;
}

export async function previewStudentImportWorkbook(
  db: FarabiDatabase,
  schoolId: string,
  buffer: Buffer,
): Promise<StudentImportPreviewResponse> {
  let sheetRows: SheetData;
  try {
    sheetRows = await readSheet(buffer);
  } catch {
    throw new AppError(
      400,
      "INVALID_FILE_TYPE",
      "Yüklenen dosya geçerli bir .xlsx Excel dosyası olarak okunamadı.",
    );
  }

  if (sheetRows.length < 1) {
    throw new AppError(
      400,
      "EMPTY_WORKBOOK",
      "Excel dosyasında okunabilir bir çalışma sayfası bulunamadı.",
    );
  }

  const headerRow = sheetRows[0] ?? [];
  const rawHeaders = headerRow.map((cell) => extractCellText(cell));

  // Strict KVKK 4-column allowlist check BEFORE touching any data rows or the DB.
  const headerCheck = validateStudentImportHeaders(rawHeaders);
  if (!headerCheck.ok) {
    throw new AppError(400, headerCheck.code, headerCheck.message);
  }

  const { columnMap } = headerCheck;
  const rawRows: RawStudentRow[] = [];

  for (let idx = 1; idx < sheetRows.length; idx += 1) {
    const row = sheetRows[idx] ?? [];
    const schoolNumber = extractCellText(row[columnMap.schoolNumber]);
    const firstName = extractCellText(row[columnMap.firstName]);
    const lastName = extractCellText(row[columnMap.lastName]);
    const gradeSection = extractCellText(row[columnMap.gradeSection]);

    const isBlankRow =
      schoolNumber.trim() === "" &&
      firstName.trim() === "" &&
      lastName.trim() === "" &&
      gradeSection.trim() === "";

    if (isBlankRow) {
      continue;
    }

    rawRows.push({
      rowNumber: idx + 1,
      schoolNumber,
      firstName,
      lastName,
      gradeSection,
    });

    if (rawRows.length > STUDENT_IMPORT_MAX_ROWS) {
      throw new AppError(
        400,
        "ROW_LIMIT_EXCEEDED",
        `Excel dosyası en fazla ${STUDENT_IMPORT_MAX_ROWS} öğrenci satırı içerebilir.`,
      );
    }
  }

  if (rawRows.length === 0) {
    throw new AppError(
      400,
      "EMPTY_SHEET",
      "Excel dosyasında içe aktarılacak öğrenci satırı bulunamadı.",
    );
  }

  // First pass: validate rows & collect candidate school numbers
  const seenSchoolNumbers = new Set<string>();
  const candidateSchoolNumbers = new Set<string>();

  const evaluated = rawRows.map((raw) => {
    const parsed = studentImportRowSchema.safeParse({
      schoolNumber: raw.schoolNumber,
      firstName: raw.firstName,
      lastName: raw.lastName,
      gradeSection: raw.gradeSection,
    });

    if (!parsed.success) {
      return {
        raw,
        valid: false as const,
        messages: parsed.error.issues.map((issue) => issue.message),
      };
    }

    const gradeParts = parseGradeSection(parsed.data.gradeSection);
    if (!gradeParts) {
      return {
        raw,
        valid: false as const,
        messages: ["Sınıf / Şube bilgisi '9/A' biçiminde olmalıdır."],
      };
    }

    const key = parsed.data.schoolNumber;
    if (seenSchoolNumbers.has(key)) {
      return {
        raw,
        valid: false as const,
        messages: ["Dosya içinde mükerrer okul numarası."],
      };
    }

    seenSchoolNumbers.add(key);
    candidateSchoolNumbers.add(key);

    return {
      raw,
      valid: true as const,
      schoolNumber: parsed.data.schoolNumber,
      firstName: parsed.data.firstName,
      lastName: parsed.data.lastName,
      grade: gradeParts.grade,
      section: gradeParts.section,
      gradeSection: formatGradeSection(gradeParts.grade, gradeParts.section),
    };
  });

  // Query existing students scoped to school_id
  const existingMap = new Map<
    string,
    {
      id: string;
      firstName: string;
      lastName: string;
      grade: string;
      section: string;
      isActive: boolean;
      hasActiveCard: boolean;
    }
  >();

  if (candidateSchoolNumbers.size > 0) {
    const existingRows = await db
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
      .where(
        and(
          eq(students.schoolId, schoolId),
          inArray(students.schoolNumber, [...candidateSchoolNumbers]),
        ),
      );

    const existingIds = existingRows.map((r) => r.id);
    const activeCardStudentIds = new Set<string>();

    if (existingIds.length > 0) {
      const cardRows = await db
        .select({ studentId: libraryCards.studentId })
        .from(libraryCards)
        .where(
          and(
            eq(libraryCards.schoolId, schoolId),
            inArray(libraryCards.studentId, existingIds),
            eq(libraryCards.status, "active"),
          ),
        );
      for (const c of cardRows) {
        activeCardStudentIds.add(c.studentId);
      }
    }

    for (const row of existingRows) {
      existingMap.set(row.schoolNumber, {
        id: row.id,
        firstName: row.firstName,
        lastName: row.lastName,
        grade: row.grade,
        section: row.section,
        isActive: row.isActive,
        hasActiveCard: activeCardStudentIds.has(row.id),
      });
    }
  }

  let createCount = 0;
  let updateCount = 0;
  let unchangedCount = 0;
  let invalidCount = 0;

  const previewRows: StudentImportPreviewRow[] = evaluated.map((entry) => {
    if (!entry.valid) {
      invalidCount += 1;
      return {
        rowNumber: entry.raw.rowNumber,
        status: "invalid",
        schoolNumber: normalizeStudentImportCell(entry.raw.schoolNumber),
        firstName: normalizeStudentImportCell(entry.raw.firstName),
        lastName: normalizeStudentImportCell(entry.raw.lastName),
        gradeSection: normalizeStudentImportCell(entry.raw.gradeSection),
        grade: null,
        section: null,
        changedFields: [],
        messages: entry.messages,
      };
    }

    const existing = existingMap.get(entry.schoolNumber);
    if (!existing) {
      createCount += 1;
      return {
        rowNumber: entry.raw.rowNumber,
        status: "create",
        schoolNumber: entry.schoolNumber,
        firstName: entry.firstName,
        lastName: entry.lastName,
        gradeSection: entry.gradeSection,
        grade: entry.grade,
        section: entry.section,
        changedFields: [],
        messages: ["Yeni öğrenci kaydı oluşturulacak."],
      };
    }

    const changedFields: string[] = [];
    if (existing.firstName !== entry.firstName) {
      changedFields.push("firstName");
    }
    if (existing.lastName !== entry.lastName) {
      changedFields.push("lastName");
    }
    if (existing.grade !== entry.grade || existing.section !== entry.section) {
      changedFields.push("gradeSection");
    }

    const previousGradeSection = formatGradeSection(
      existing.grade,
      existing.section,
    );
    const previousFullName = joinFullName(
      existing.firstName,
      existing.lastName,
    );

    if (changedFields.length === 0) {
      unchangedCount += 1;
      return {
        rowNumber: entry.raw.rowNumber,
        status: "unchanged",
        schoolNumber: entry.schoolNumber,
        firstName: entry.firstName,
        lastName: entry.lastName,
        gradeSection: entry.gradeSection,
        grade: entry.grade,
        section: entry.section,
        previousFullName,
        previousGradeSection,
        changedFields: [],
        isInactiveExisting: !existing.isActive,
        hasActiveCard: existing.hasActiveCard,
        messages: existing.isActive
          ? ["Mevcut kayıt ile aynı, değişiklik yapılmayacak."]
          : ["Pasif öğrenci kaydı mevcut; durum değiştirilmeyecek."],
      };
    }

    updateCount += 1;
    const messages: string[] = [];
    if (changedFields.includes("gradeSection")) {
      messages.push(
        `Sınıf / şube güncellenecek: ${previousGradeSection} → ${entry.gradeSection}`,
      );
    }
    if (
      changedFields.includes("firstName") ||
      changedFields.includes("lastName")
    ) {
      messages.push(
        `Ad soyad güncellenecek: ${previousFullName} → ${joinFullName(entry.firstName, entry.lastName)}`,
      );
    }
    if (!existing.isActive) {
      messages.push("Not: Öğrenci pasif durumda; aktiflik durumu korunacaktır.");
    }
    if (existing.hasActiveCard) {
      messages.push("Mevcut aktif kütüphane kartı korunacaktır.");
    }

    return {
      rowNumber: entry.raw.rowNumber,
      status: "update",
      schoolNumber: entry.schoolNumber,
      firstName: entry.firstName,
      lastName: entry.lastName,
      gradeSection: entry.gradeSection,
      grade: entry.grade,
      section: entry.section,
      previousFullName,
      previousGradeSection,
      changedFields,
      isInactiveExisting: !existing.isActive,
      hasActiveCard: existing.hasActiveCard,
      messages,
    };
  });

  return {
    totalRows: previewRows.length,
    createCount,
    updateCount,
    unchangedCount,
    invalidCount,
    rows: previewRows,
  };
}

export async function commitStudentImport(
  db: FarabiDatabase,
  auth: AuthContext,
  input: StudentImportCommitParsed,
): Promise<StudentImportCommitResponse> {
  const { schoolId, userId } = auth;

  try {
    return await db.transaction(async (tx) => {
      const schoolNumbers = [...new Set(input.rows.map((r) => r.schoolNumber))];

      const existingRows = await tx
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
        .where(
          and(
            eq(students.schoolId, schoolId),
            inArray(students.schoolNumber, schoolNumbers),
          ),
        );

      const existingMap = new Map(existingRows.map((r) => [r.schoolNumber, r]));
      const processedNumbers = new Set<string>();
      const now = new Date();

      let createdCount = 0;
      let updatedCount = 0;
      let unchangedCount = 0;
      let skippedCount = 0;
      let cardsIssuedCount = 0;

      for (const row of input.rows) {
        if (processedNumbers.has(row.schoolNumber)) {
          skippedCount += 1;
          continue;
        }

        const gradeParts = parseGradeSection(row.gradeSection);
        if (!gradeParts) {
          skippedCount += 1;
          continue;
        }

        processedNumbers.add(row.schoolNumber);
        const existing = existingMap.get(row.schoolNumber);

        if (!existing) {
          const [inserted] = await tx
            .insert(students)
            .values({
              schoolId,
              schoolNumber: row.schoolNumber,
              firstName: row.firstName,
              lastName: row.lastName,
              grade: gradeParts.grade,
              section: gradeParts.section,
              isActive: true,
            })
            .returning({ id: students.id });

          if (!inserted) {
            throw new AppError(
              500,
              "STUDENT_CREATE_FAILED",
              "Öğrenci kaydı oluşturulamadı.",
            );
          }

          createdCount += 1;

          if (input.issueCardsForNew) {
            const rawCardToken = generateStudentCardToken();
            await tx.insert(libraryCards).values({
              schoolId,
              studentId: inserted.id,
              cardToken: rawCardToken,
              status: "active",
              issuedAt: now,
            });
            cardsIssuedCount += 1;
          }
          continue;
        }

        const hasChanged =
          existing.firstName !== row.firstName ||
          existing.lastName !== row.lastName ||
          existing.grade !== gradeParts.grade ||
          existing.section !== gradeParts.section;

        if (!hasChanged) {
          unchangedCount += 1;
          continue;
        }

        // Safe grade promotion: update identity/class fields only.
        // Never touch isActive, active loans, or existing active library cards.
        await tx
          .update(students)
          .set({
            firstName: row.firstName,
            lastName: row.lastName,
            grade: gradeParts.grade,
            section: gradeParts.section,
            updatedAt: now,
          })
          .where(and(eq(students.id, existing.id), eq(students.schoolId, schoolId)));

        updatedCount += 1;
      }

      // KVKK: log aggregate counts only — zero student names, school numbers, or card tokens.
      await writeAuditLog(tx, {
        schoolId,
        actorUserId: userId,
        action: "STUDENT_BULK_IMPORT",
        entityType: "school",
        entityId: schoolId,
        metadataJson: {
          createdCount,
          updatedCount,
          unchangedCount,
          cardsIssuedCount,
          skippedCount,
          issueCardsForNew: input.issueCardsForNew,
        },
      });

      return {
        createdCount,
        updatedCount,
        unchangedCount,
        skippedCount,
        cardsIssuedCount,
      };
    });
  } catch (err) {
    if (isPgConcurrencyConflict(err)) {
      throw new AppError(
        409,
        "STUDENT_IMPORT_CONFLICT",
        "Bu öğrenciler aynı anda başka bir işlemle kaydedildi; hiçbir satır aktarılmadı. Lütfen dosyayı yeniden önizleyip tekrar deneyin.",
      );
    }
    throw err;
  }
}
