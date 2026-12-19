import { z } from "zod";

export const STUDENT_IMPORT_HEADERS = [
  "Okul No",
  "Ad",
  "Soyad",
  "Sınıf / Şube",
] as const;

export type StudentImportHeader = (typeof STUDENT_IMPORT_HEADERS)[number];

export type StudentImportColumnKey =
  | "schoolNumber"
  | "firstName"
  | "lastName"
  | "gradeSection";

export const STUDENT_IMPORT_MAX_ROWS = 2000;
export const STUDENT_IMPORT_MAX_FILE_BYTES = 5 * 1024 * 1024;

const REQUIRED_COLUMN_KEYS: readonly StudentImportColumnKey[] = [
  "schoolNumber",
  "firstName",
  "lastName",
  "gradeSection",
];

const COLUMN_LABELS_TR: Record<StudentImportColumnKey, StudentImportHeader> = {
  schoolNumber: "Okul No",
  firstName: "Ad",
  lastName: "Soyad",
  gradeSection: "Sınıf / Şube",
};

/**
 * Normalizes a spreadsheet header using Turkish-aware case folding,
 * diacritic removal, and whitespace collapsing.
 */
export function normalizeStudentImportHeader(raw: string): string {
  return raw
    .replace(/\uFEFF/g, "")
    .replace(/İ/g, "i")
    .replace(/I/g, "i")
    .replace(/ı/g, "i")
    .toLocaleLowerCase("tr-TR")
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ş/g, "s")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const STUDENT_HEADER_ALIAS_MAP: Readonly<Record<string, StudentImportColumnKey>> =
  {
    "okul no": "schoolNumber",
    ad: "firstName",
    soyad: "lastName",
    "sinif sube": "gradeSection",
    sinif: "gradeSection",
  };

/**
 * Resolves a raw Excel header cell to its canonical student import column key,
 * or null if unrecognized.
 */
export function resolveStudentImportColumnKey(
  raw: string,
): StudentImportColumnKey | null {
  const normalized = normalizeStudentImportHeader(raw);
  if (!normalized) {
    return null;
  }
  return STUDENT_HEADER_ALIAS_MAP[normalized] ?? null;
}

export type StudentHeaderValidationResult =
  | {
      ok: true;
      columnMap: Record<StudentImportColumnKey, number>;
    }
  | {
      ok: false;
      code:
        | "KVKK_DISALLOWED_COLUMNS"
        | "DUPLICATE_COLUMNS"
        | "MISSING_REQUIRED_COLUMNS";
      message: string;
      extraColumns?: string[];
      missingColumns?: string[];
    };

/**
 * Enforces the strict KVKK 4-column allowlist on row 1 of the uploaded Excel sheet.
 * Rejects any file containing extra/unrecognized columns before any data rows are processed.
 */
export function validateStudentImportHeaders(
  rawHeaders: readonly string[],
): StudentHeaderValidationResult {
  const extraColumns: string[] = [];
  const duplicateColumns: string[] = [];
  const columnMap = new Map<StudentImportColumnKey, number>();

  for (let colIdx = 0; colIdx < rawHeaders.length; colIdx += 1) {
    const trimmed = (rawHeaders[colIdx] ?? "").replace(/\uFEFF/g, "").trim();
    if (!trimmed) {
      continue;
    }

    const key = resolveStudentImportColumnKey(trimmed);
    if (!key) {
      extraColumns.push(trimmed);
      continue;
    }

    if (columnMap.has(key)) {
      duplicateColumns.push(COLUMN_LABELS_TR[key]);
      continue;
    }

    columnMap.set(key, colIdx);
  }

  if (extraColumns.length > 0) {
    return {
      ok: false,
      code: "KVKK_DISALLOWED_COLUMNS",
      extraColumns,
      message: `KVKK veri minimizasyonu gereği yalnızca 4 sütuna izin verilir: ${STUDENT_IMPORT_HEADERS.join(", ")}. İzin verilmeyen sütun(lar) tespit edildiği için dosya işlenmeden reddedildi.`,
    };
  }

  if (duplicateColumns.length > 0) {
    return {
      ok: false,
      code: "DUPLICATE_COLUMNS",
      message: `Excel dosyasında mükerrer sütun başlığı bulundu: ${duplicateColumns.join(", ")}.`,
    };
  }

  const missingColumns = REQUIRED_COLUMN_KEYS.filter(
    (key) => !columnMap.has(key),
  ).map((key) => COLUMN_LABELS_TR[key]);

  if (missingColumns.length > 0) {
    return {
      ok: false,
      code: "MISSING_REQUIRED_COLUMNS",
      missingColumns,
      message: `Eksik zorunlu sütun başlığı: ${missingColumns.join(", ")}. Yalnızca şu 4 sütun kullanılmalıdır: ${STUDENT_IMPORT_HEADERS.join(", ")}.`,
    };
  }

  return {
    ok: true,
    columnMap: {
      schoolNumber: columnMap.get("schoolNumber")!,
      firstName: columnMap.get("firstName")!,
      lastName: columnMap.get("lastName")!,
      gradeSection: columnMap.get("gradeSection")!,
    },
  };
}

/**
 * Returns true if the cell text begins with spreadsheet formula-injection characters.
 */
export function hasFormulaInjectionPrefix(value: string): boolean {
  if (value.length === 0) {
    return false;
  }
  return /^[\t\r]|^\s*[=+\-@]/.test(value);
}

/**
 * Trims and collapses internal whitespace for a student import cell value.
 */
export function normalizeStudentImportCell(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

/**
 * Formats separate grade and section fields into the canonical "9/A" display string.
 */
export function formatGradeSection(grade: string, section: string): string {
  const g = grade.trim();
  const s = section.trim();
  if (!s) {
    return g;
  }
  return `${g}/${s}`;
}

/**
 * Parses a "Sınıf / Şube" string (e.g. "9/A", "10-B", "9 A", "Hazırlık/A", "9A")
 * into separate { grade, section } strings matching the PostgreSQL students schema.
 */
export function parseGradeSection(
  raw: string,
): { grade: string; section: string } | null {
  const cleaned = normalizeStudentImportCell(raw);
  if (!cleaned || hasFormulaInjectionPrefix(cleaned)) {
    return null;
  }

  // Prefer explicit separator: "/", "-", or whitespace
  const sepMatch = /^(.+?)\s*[/-]\s*(.+)$/.exec(cleaned);
  if (sepMatch) {
    const grade = normalizeStudentImportCell(sepMatch[1]!);
    const section = normalizeStudentImportCell(sepMatch[2]!).toLocaleUpperCase(
      "tr-TR",
    );
    if (
      grade.length >= 1 &&
      grade.length <= 16 &&
      section.length >= 1 &&
      section.length <= 16
    ) {
      return { grade, section };
    }
    return null;
  }

  const spaceMatch = /^(\S+)\s+(\S+)$/.exec(cleaned);
  if (spaceMatch) {
    const grade = spaceMatch[1]!.trim();
    const section = spaceMatch[2]!.trim().toLocaleUpperCase("tr-TR");
    if (
      grade.length >= 1 &&
      grade.length <= 16 &&
      section.length >= 1 &&
      section.length <= 16
    ) {
      return { grade, section };
    }
    return null;
  }

  // Compact format like "9A" or "12B"
  const compactMatch = /^(\d{1,2})([\p{L}]{1,4})$/u.exec(cleaned);
  if (compactMatch) {
    const grade = compactMatch[1]!;
    const section = compactMatch[2]!.toLocaleUpperCase("tr-TR");
    return { grade, section };
  }

  return null;
}

const safeTextField = (
  label: string,
  minLen: number,
  maxLen: number,
) =>
  z
    .string({ error: `${label} zorunludur.` })
    .transform((v) => normalizeStudentImportCell(v))
    .refine((v) => v.length >= minLen, {
      message: `${label} en az ${minLen} karakter olmalıdır.`,
    })
    .refine((v) => v.length <= maxLen, {
      message: `${label} en fazla ${maxLen} karakter olabilir.`,
    })
    .refine((v) => !hasFormulaInjectionPrefix(v), {
      message: `${label} güvenlik nedeniyle formül karakteri ile başlayamaz.`,
    });

export const studentImportRowSchema = z.object({
  schoolNumber: safeTextField("Okul No", 1, 32),
  firstName: safeTextField("Ad", 1, 80),
  lastName: safeTextField("Soyad", 1, 80),
  gradeSection: z
    .string({ error: "Sınıf / Şube zorunludur." })
    .transform((v) => normalizeStudentImportCell(v))
    .refine((v) => v.length > 0, {
      message: "Sınıf / Şube boş olamaz.",
    })
    .refine((v) => !hasFormulaInjectionPrefix(v), {
      message:
        "Sınıf / Şube güvenlik nedeniyle formül karakteri ile başlayamaz.",
    })
    .refine((v) => parseGradeSection(v) !== null, {
      message: "Sınıf / Şube bilgisi '9/A' biçiminde olmalıdır.",
    }),
});

export type StudentImportRow = z.infer<typeof studentImportRowSchema>;

export const studentImportPreviewStatusSchema = z.enum([
  "create",
  "update",
  "unchanged",
  "invalid",
]);

export type StudentImportPreviewStatus = z.infer<
  typeof studentImportPreviewStatusSchema
>;

export const studentImportPreviewRowSchema = z.object({
  rowNumber: z.number().int().min(1),
  status: studentImportPreviewStatusSchema,
  schoolNumber: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  gradeSection: z.string(),
  grade: z.string().nullable(),
  section: z.string().nullable(),
  previousFullName: z.string().nullable().optional(),
  previousGradeSection: z.string().nullable().optional(),
  changedFields: z.array(z.string()).default([]),
  isInactiveExisting: z.boolean().optional(),
  hasActiveCard: z.boolean().optional(),
  messages: z.array(z.string()),
});

export type StudentImportPreviewRow = z.infer<
  typeof studentImportPreviewRowSchema
>;

export const studentImportPreviewResponseSchema = z.object({
  totalRows: z.number().int().min(0),
  createCount: z.number().int().min(0),
  updateCount: z.number().int().min(0),
  unchangedCount: z.number().int().min(0),
  invalidCount: z.number().int().min(0),
  rows: z.array(studentImportPreviewRowSchema).max(STUDENT_IMPORT_MAX_ROWS),
});

export type StudentImportPreviewResponse = z.infer<
  typeof studentImportPreviewResponseSchema
>;

export const studentImportCommitRequestSchema = z.object({
  rows: z
    .array(studentImportRowSchema)
    .min(1, "İçe aktarılacak en az bir geçerli satır olmalıdır.")
    .max(
      STUDENT_IMPORT_MAX_ROWS,
      `Tek seferde en fazla ${STUDENT_IMPORT_MAX_ROWS} satır içe aktarılabilir.`,
    ),
  issueCardsForNew: z.boolean().default(true),
});

export type StudentImportCommitRequest = z.input<
  typeof studentImportCommitRequestSchema
>;
export type StudentImportCommitParsed = z.infer<
  typeof studentImportCommitRequestSchema
>;

export const studentImportCommitResponseSchema = z.object({
  createdCount: z.number().int().min(0),
  updatedCount: z.number().int().min(0),
  unchangedCount: z.number().int().min(0),
  skippedCount: z.number().int().min(0),
  cardsIssuedCount: z.number().int().min(0),
});

export type StudentImportCommitResponse = z.infer<
  typeof studentImportCommitResponseSchema
>;
