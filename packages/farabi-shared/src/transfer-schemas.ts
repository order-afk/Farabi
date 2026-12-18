import { z } from "zod";
import { isValidAssetCode, parseBarcode } from "./barcode";

const MAX_PUBLICATION_YEAR = new Date().getFullYear() + 1;

export const MEB_TRANSFER_HEADERS = [
  "Demirbaş No",
  "ISBN",
  "Eser Adı",
  "Yazar",
  "Yayınevi",
  "Yayın Yılı",
] as const;

export type MebTransferHeader = (typeof MEB_TRANSFER_HEADERS)[number];

export type MebColumnKey =
  | "assetNumber"
  | "isbn"
  | "title"
  | "author"
  | "publisher"
  | "publicationYear";

export const MEB_IMPORT_MAX_ROWS = 2000;
export const MEB_IMPORT_MAX_FILE_BYTES = 5 * 1024 * 1024;
export const LABEL_PDF_MAX_COPIES = 200;

export const LABEL_PDF_LAYOUTS = ["a4_3x8", "a4_2x7"] as const;
export type LabelPdfLayout = (typeof LABEL_PDF_LAYOUTS)[number];

export const LABEL_PDF_LAYOUT_LABELS_TR: Record<LabelPdfLayout, string> = {
  a4_3x8: "A4 3×8 — 24 Etiket (70×37 mm)",
  a4_2x7: "A4 2×7 — 14 Etiket (Geniş)",
} as const;

/**
 * Normalizes a spreadsheet header using Turkish-aware case folding,
 * diacritic removal, and whitespace collapsing.
 */
export function normalizeMebHeader(raw: string): string {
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

const MEB_HEADER_ALIAS_MAP: Readonly<Record<string, MebColumnKey>> = {
  "demirbas no": "assetNumber",
  "demirbas numarasi": "assetNumber",
  demirbas: "assetNumber",
  "demirbas kodu": "assetNumber",
  isbn: "isbn",
  "isbn 13": "isbn",
  "isbn 10": "isbn",
  isbn13: "isbn",
  isbn10: "isbn",
  "isbn no": "isbn",
  "eser adi": "title",
  eser: "title",
  "kitap adi": "title",
  baslik: "title",
  yazar: "author",
  "yazar adi": "author",
  yazarlar: "author",
  yayinevi: "publisher",
  "yayin evi": "publisher",
  yayinci: "publisher",
  "yayin yili": "publicationYear",
  "basim yili": "publicationYear",
  yil: "publicationYear",
};

/**
 * Resolves a raw Excel header cell to its canonical MEB column key, or null if unrecognized.
 */
export function resolveMebColumnKey(raw: string): MebColumnKey | null {
  const normalized = normalizeMebHeader(raw);
  return MEB_HEADER_ALIAS_MAP[normalized] ?? null;
}

function preprocessOptionalTrimmed(value: unknown): unknown {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length === 0 ? undefined : trimmed;
  }
  return value;
}

function preprocessOptionalYear(value: unknown): unknown {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (typeof value === "number") {
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") {
      return undefined;
    }
    return Number(trimmed);
  }
  return Number.NaN;
}

export const mebNormalizedRowSchema = z.object({
  assetNumber: z.preprocess(
    preprocessOptionalTrimmed,
    z
      .string({ error: "Demirbaş numarası metin olmalıdır." })
      .transform((val, ctx) => {
        const trimmed = val.trim();
        if (/\s/.test(trimmed) || !isValidAssetCode(trimmed)) {
          ctx.addIssue({
            code: "custom",
            message:
              "Demirbaş numarası geçerli bir barkod olmalıdır (1-32 karakter, harf/rakam/tek tire).",
          });
          return z.NEVER;
        }
        return trimmed.toUpperCase();
      })
      .optional(),
  ),
  isbn: z.preprocess(
    preprocessOptionalTrimmed,
    z
      .string({ error: "ISBN alanı metin olmalıdır." })
      .transform((val, ctx) => {
        const parsed = parseBarcode(val);
        if (parsed.kind !== "ISBN_13") {
          ctx.addIssue({
            code: "custom",
            message: "Geçersiz ISBN-13 veya ISBN-10 kontrol basamağı.",
          });
          return z.NEVER;
        }
        return parsed.normalized;
      })
      .optional(),
  ),
  title: z
    .string({ error: "Eser adı zorunludur." })
    .trim()
    .min(1, "Eser adı boş olamaz.")
    .max(300, "Eser adı en fazla 300 karakter olabilir."),
  author: z
    .string({ error: "Yazar alanı zorunludur." })
    .trim()
    .min(1, "Yazar alanı boş olamaz.")
    .max(200, "Yazar alanı en fazla 200 karakter olabilir."),
  publisher: z.preprocess(
    preprocessOptionalTrimmed,
    z
      .string({ error: "Yayınevi alanı metin olmalıdır." })
      .max(200, "Yayınevi alanı en fazla 200 karakter olabilir.")
      .optional(),
  ),
  publicationYear: z.preprocess(
    preprocessOptionalYear,
    z
      .number({ error: "Yayın yılı geçerli bir tam sayı olmalıdır." })
      .int("Yayın yılı tam sayı olmalıdır.")
      .min(1450, "Yayın yılı 1450 veya sonrasında olmalıdır.")
      .max(
        MAX_PUBLICATION_YEAR,
        `Yayın yılı en fazla ${MAX_PUBLICATION_YEAR} olabilir.`,
      )
      .optional(),
  ),
});

export type MebNormalizedRow = z.infer<typeof mebNormalizedRowSchema>;
export type MebNormalizedRowInput = z.input<typeof mebNormalizedRowSchema>;

export const mebImportPreviewRowStatusSchema = z.enum([
  "valid",
  "warning",
  "error",
]);
export type MebImportPreviewRowStatus = z.infer<
  typeof mebImportPreviewRowStatusSchema
>;

export const mebImportPreviewRowSchema = z.object({
  rowNumber: z.number().int().min(1),
  status: mebImportPreviewRowStatusSchema,
  assetNumber: z.string().nullable(),
  isbn: z.string().nullable(),
  title: z.string(),
  author: z.string(),
  publisher: z.string().nullable(),
  publicationYear: z.number().int().nullable(),
  messages: z.array(z.string()),
  isDuplicateAsset: z.boolean().optional(),
});

export type MebImportPreviewRow = z.infer<typeof mebImportPreviewRowSchema>;

export const mebImportPreviewResponseSchema = z.object({
  totalRows: z.number().int().min(0),
  validRows: z.number().int().min(0),
  warningRows: z.number().int().min(0),
  errorRows: z.number().int().min(0),
  truncated: z.boolean().default(false),
  rows: z.array(mebImportPreviewRowSchema).max(MEB_IMPORT_MAX_ROWS),
});

export type MebImportPreviewResponse = z.infer<
  typeof mebImportPreviewResponseSchema
>;

export const mebImportCommitRequestSchema = z.object({
  unitId: z
    .string({ error: "Hedef birim seçimi zorunludur." })
    .uuid("Geçersiz hedef birim kimliği."),
  rows: z
    .array(mebNormalizedRowSchema)
    .min(1, "İçe aktarılacak en az bir geçerli satır olmalıdır.")
    .max(
      MEB_IMPORT_MAX_ROWS,
      `Tek seferde en fazla ${MEB_IMPORT_MAX_ROWS} satır içe aktarılabilir.`,
    ),
  skipDuplicates: z.boolean().default(true),
});

export type MebImportCommitRequest = z.input<
  typeof mebImportCommitRequestSchema
>;
export type MebImportCommitParsed = z.infer<
  typeof mebImportCommitRequestSchema
>;

export const mebImportCommitResponseSchema = z.object({
  createdMaterials: z.number().int().min(0),
  reusedMaterials: z.number().int().min(0),
  createdCopies: z.number().int().min(0),
  skippedRows: z.number().int().min(0),
});

export type MebImportCommitResponse = z.infer<
  typeof mebImportCommitResponseSchema
>;

export const labelPdfRequestSchema = z.object({
  copyIds: z
    .array(z.string().uuid("Geçersiz nüsha kimliği."))
    .min(1, "En az bir nüsha seçilmelidir.")
    .max(
      LABEL_PDF_MAX_COPIES,
      `Tek PDF dosyasında en fazla ${LABEL_PDF_MAX_COPIES} etiket üretilebilir.`,
    )
    .optional(),
  schoolMaterialId: z.string().uuid("Geçersiz materyal kimliği.").optional(),
  unitId: z.string().uuid("Geçersiz birim kimliği.").optional(),
  layout: z.enum(LABEL_PDF_LAYOUTS).default("a4_3x8"),
  includeSpineLabel: z.boolean().default(true),
});

export type LabelPdfRequest = z.input<typeof labelPdfRequestSchema>;
export type LabelPdfParsed = z.infer<typeof labelPdfRequestSchema>;
