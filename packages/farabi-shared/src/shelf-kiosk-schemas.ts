import { z } from "zod";
import { MATERIAL_TYPES } from "./constants";
import { materialCoverResponseSchema } from "./cover-schemas";

export const SHELF_CODE_MAX_LENGTH = 24;
export const SHELF_BATCH_MAX_COUNT = 120;

const SHELF_CODE_RE = /^[A-Z0-9](?:[A-Z0-9-]{0,22}[A-Z0-9])?$/;

/**
 * Normalizes a physical shelf code (e.g. " a1 " -> "A1", "tarih-1" -> "TARIH-1").
 */
export function normalizeShelfCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, "-");
}

export const shelfCodeSchema = z
  .string({ error: "Raf kodu zorunludur." })
  .transform(normalizeShelfCode)
  .refine((val) => val.length >= 1 && val.length <= SHELF_CODE_MAX_LENGTH, {
    message: `Raf kodu 1-${SHELF_CODE_MAX_LENGTH} karakter arasında olmalıdır.`,
  })
  .refine((val) => SHELF_CODE_RE.test(val), {
    message: "Raf kodu yalnızca büyük harf, rakam ve tire (-) içerebilir (ör. A1, B4, TARIH-1).",
  });

export const copyShelfLocationRefSchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  label: z.string().nullable(),
  unitName: z.string(),
});

export type CopyShelfLocationRef = z.infer<typeof copyShelfLocationRefSchema>;

export const materialShelfSummaryItemSchema = z.object({
  code: z.string(),
  label: z.string().nullable(),
  unitName: z.string(),
  availableCount: z.number().int().min(0),
  totalCount: z.number().int().min(0),
});

export type MaterialShelfSummaryItem = z.infer<
  typeof materialShelfSummaryItemSchema
>;

export const shelfLocationDtoSchema = z.object({
  id: z.string().uuid(),
  libraryUnitId: z.string().uuid(),
  libraryUnitName: z.string(),
  code: z.string(),
  label: z.string().nullable(),
  sortOrder: z.number().int(),
  isActive: z.boolean(),
  copyCount: z.number().int().min(0),
});

export type ShelfLocationDto = z.infer<typeof shelfLocationDtoSchema>;

export const shelfLocationsListResponseSchema = z.object({
  items: z.array(shelfLocationDtoSchema),
});

export type ShelfLocationsListResponse = z.infer<
  typeof shelfLocationsListResponseSchema
>;

export const createShelfLocationInputSchema = z.object({
  libraryUnitId: z
    .string({ error: "Kütüphane birimi zorunludur." })
    .uuid("Geçersiz kütüphane birimi kimliği."),
  code: shelfCodeSchema,
  label: z
    .string({ error: "Raf etiketi metin olmalıdır." })
    .trim()
    .max(120, "Raf etiketi en fazla 120 karakter olabilir.")
    .nullable()
    .optional(),
  sortOrder: z.number().int().min(0).max(100_000).optional(),
});

export type CreateShelfLocationInput = z.input<
  typeof createShelfLocationInputSchema
>;
export type CreateShelfLocationParsed = z.infer<
  typeof createShelfLocationInputSchema
>;

export const updateShelfLocationInputSchema = z
  .object({
    code: shelfCodeSchema.optional(),
    label: z
      .string({ error: "Raf etiketi metin olmalıdır." })
      .trim()
      .max(120, "Raf etiketi en fazla 120 karakter olabilir.")
      .nullable()
      .optional(),
    sortOrder: z.number().int().min(0).max(100_000).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((data) => Object.values(data).some((val) => val !== undefined), {
    message: "Güncellenecek en az bir raf alanı belirtilmelidir.",
  });

export type UpdateShelfLocationInput = z.input<
  typeof updateShelfLocationInputSchema
>;
export type UpdateShelfLocationParsed = z.infer<
  typeof updateShelfLocationInputSchema
>;

/** Far more than one screen of shelves; keeps a single transaction bounded. */
export const SHELF_BULK_MAX_COUNT = 1000;

const shelfBulkIdsSchema = z
  .array(z.string().uuid("Geçersiz raf kimliği."))
  .min(1, "En az bir raf seçin.")
  .max(
    SHELF_BULK_MAX_COUNT,
    `Tek seferde en fazla ${SHELF_BULK_MAX_COUNT} raf seçilebilir.`,
  )
  .transform((ids) => [...new Set(ids.map((id) => id.toLowerCase()))]);

/** Strict: a field that shelves cannot share, such as the code, is refused rather than ignored. */
const shelfBulkChangesSchema = z
  .strictObject({
    libraryUnitId: z
      .string()
      .uuid("Geçersiz kütüphane birimi kimliği.")
      .optional(),
    label: z
      .string({ error: "Raf etiketi metin olmalıdır." })
      .trim()
      .max(120, "Raf etiketi en fazla 120 karakter olabilir.")
      .nullable()
      .optional(),
  })
  .refine((data) => Object.values(data).some((val) => val !== undefined), {
    message: "Güncellenecek en az bir raf alanı belirtilmelidir.",
  });

export const shelfBulkRequestSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.enum(["activate", "deactivate", "delete"]),
    ids: shelfBulkIdsSchema,
  }),
  z.object({
    action: z.literal("update"),
    ids: shelfBulkIdsSchema,
    changes: shelfBulkChangesSchema,
  }),
]);

export type ShelfBulkRequest = z.input<typeof shelfBulkRequestSchema>;
export type ShelfBulkRequestParsed = z.infer<typeof shelfBulkRequestSchema>;

export const shelfBulkBlockedSchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  /** Copies on the shelf now, without archived ones. */
  copyCount: z.number().int().min(0),
  reason: z.enum([
    /** Not deleted: there are books on it. */
    "HAS_COPIES",
    /** Not deleted: archived copies still name it as their shelf. */
    "HAS_ARCHIVED_COPIES",
    /** Not moved: the target unit already has a shelf with this code. */
    "CODE_TAKEN",
  ]),
});

export type ShelfBulkBlocked = z.infer<typeof shelfBulkBlockedSchema>;

export const shelfBulkResponseSchema = z.object({
  /** Shelves that now are as requested, including those that already were. */
  updatedIds: z.array(z.string().uuid()),
  deletedIds: z.array(z.string().uuid()),
  /** Left exactly as they were. */
  blocked: z.array(shelfBulkBlockedSchema),
  /** Unknown to the school, e.g. deleted by somebody else in the meantime. */
  notFoundIds: z.array(z.string().uuid()),
  /** Copies that went to another unit together with their shelf. */
  movedCopyCount: z.number().int().min(0),
});

export type ShelfBulkResponse = z.infer<typeof shelfBulkResponseSchema>;

const rowLetterSchema = z
  .string({ error: "Satır harfi zorunludur." })
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]$/, "Satır harfi A ile Z arasında tek bir harf olmalıdır.");

export const batchCreateShelvesGridInputSchema = z
  .object({
    libraryUnitId: z
      .string({ error: "Kütüphane birimi zorunludur." })
      .uuid("Geçersiz kütüphane birimi kimliği."),
    startRow: rowLetterSchema,
    endRow: rowLetterSchema,
    startCol: z.coerce
      .number({ error: "Başlangıç sütunu sayı olmalıdır." })
      .int()
      .min(1, "Başlangıç sütunu en az 1 olmalıdır.")
      .max(20, "Başlangıç sütunu en fazla 20 olabilir."),
    endCol: z.coerce
      .number({ error: "Bitiş sütunu sayı olmalıdır." })
      .int()
      .min(1, "Bitiş sütunu en az 1 olmalıdır.")
      .max(20, "Bitiş sütunu en fazla 20 olabilir."),
    labelPrefix: z
      .string()
      .trim()
      .max(80, "Etiket öneki en fazla 80 karakter olabilir.")
      .optional(),
  })
  .superRefine((data, ctx) => {
    const rStart = data.startRow.charCodeAt(0);
    const rEnd = data.endRow.charCodeAt(0);
    if (rStart > rEnd) {
      ctx.addIssue({
        code: "custom",
        path: ["endRow"],
        message: "Bitiş satır harfi başlangıç harfinden önce olamaz.",
      });
    }
    if (data.startCol > data.endCol) {
      ctx.addIssue({
        code: "custom",
        path: ["endCol"],
        message: "Bitiş sütunu başlangıç sütunundan küçük olamaz.",
      });
    }
    const rowCount = Math.max(0, rEnd - rStart + 1);
    const colCount = Math.max(0, data.endCol - data.startCol + 1);
    if (rowCount * colCount > SHELF_BATCH_MAX_COUNT) {
      ctx.addIssue({
        code: "custom",
        path: ["endCol"],
        message: `Tek seferde en fazla ${SHELF_BATCH_MAX_COUNT} raf oluşturulabilir.`,
      });
    }
  });

export type BatchCreateShelvesGridInput = z.input<
  typeof batchCreateShelvesGridInputSchema
>;
export type BatchCreateShelvesGridParsed = z.infer<
  typeof batchCreateShelvesGridInputSchema
>;

export const batchCreateShelvesResponseSchema = z.object({
  createdCount: z.number().int().min(0),
  skippedCount: z.number().int().min(0),
  shelves: z.array(shelfLocationDtoSchema),
});

export type BatchCreateShelvesResponse = z.infer<
  typeof batchCreateShelvesResponseSchema
>;

export const shelfListQuerySchema = z.object({
  unitId: z.string().uuid("Geçersiz birim kimliği.").optional(),
  includeInactive: z
    .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
    .optional()
    .transform((v) => v === true || v === "true" || v === "1"),
});

export const shelfStickersPdfQuerySchema = z.object({
  unitId: z.string().uuid("Geçersiz birim kimliği.").optional(),
  baseUrl: z.string().trim().max(200).optional(),
});

// ============================================================================
// Public KVKK-Safe Break-Time Shelf Finder Kiosk DTOs
// ============================================================================

export const kioskShelfChipSchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  label: z.string().nullable(),
  unitName: z.string(),
  bookCount: z.number().int().min(0),
});

export type KioskShelfChip = z.infer<typeof kioskShelfChipSchema>;

export const kioskOverviewDtoSchema = z.object({
  schoolCode: z.string(),
  schoolName: z.string(),
  schoolLogoDataUrl: z.string().nullable(),
  shelves: z.array(kioskShelfChipSchema),
  totalActiveMaterials: z.number().int().min(0),
});

export type KioskOverviewDto = z.infer<typeof kioskOverviewDtoSchema>;

export const kioskSearchQuerySchema = z.object({
  q: z
    .string()
    .trim()
    .max(120, "Arama metni en fazla 120 karakter olabilir.")
    .optional(),
  shelf: z
    .string()
    .trim()
    .max(SHELF_CODE_MAX_LENGTH)
    .optional()
    .transform((v) => (v && v.length > 0 ? normalizeShelfCode(v) : undefined)),
  limit: z.coerce.number().int().min(1).max(48).default(24),
});

export const kioskMaterialItemSchema = z.object({
  materialId: z.string().uuid(),
  title: z.string(),
  author: z.string().nullable(),
  deweyCode: z.string().nullable(),
  isbn: z.string().nullable(),
  materialType: z.enum(MATERIAL_TYPES),
  ...materialCoverResponseSchema.shape,
  availableCopies: z.number().int().min(0),
  totalCopies: z.number().int().min(0),
  shelves: z.array(materialShelfSummaryItemSchema),
});

export type KioskMaterialItem = z.infer<typeof kioskMaterialItemSchema>;

export const kioskSearchResponseSchema = z.object({
  schoolCode: z.string(),
  items: z.array(kioskMaterialItemSchema),
  total: z.number().int().min(0),
});

export type KioskSearchResponse = z.infer<typeof kioskSearchResponseSchema>;

/**
 * One copy in a kiosk shelf lookup. Strict, so that a field about a borrower, a loan or a donor is
 * refused instead of passed on. `materialId` identifies the title and is part of its cover's address.
 */
export const kioskShelfCopySchema = z.strictObject({
  materialId: z.string().uuid(),
  title: z.string(),
  author: z.string().nullable(),
  ...materialCoverResponseSchema.shape,
  shelfCode: z.string(),
});

export type KioskShelfCopy = z.infer<typeof kioskShelfCopySchema>;

export const kioskLoanedShelfCopySchema = kioskShelfCopySchema.extend({
  /** Calendar day in Türkiye (`YYYY-MM-DD`). The time of day would tell when the book was lent. */
  dueDate: z.iso.date(),
});

export type KioskLoanedShelfCopy = z.infer<typeof kioskLoanedShelfCopySchema>;

/** The answer to a kiosk search with `shelf`: the shelf's copies, by where they are now. */
export const kioskShelfResponseSchema = z.strictObject({
  schoolCode: z.string(),
  shelfCode: z.string(),
  /** On the shelf and ready to borrow. */
  available: z.strictObject({
    items: z.array(kioskShelfCopySchema),
    total: z.number().int().min(0),
  }),
  /** Belong on the shelf but are lent out; the next one due comes first. */
  onLoan: z.strictObject({
    items: z.array(kioskLoanedShelfCopySchema),
    total: z.number().int().min(0),
  }),
});

export type KioskShelfResponse = z.infer<typeof kioskShelfResponseSchema>;

/**
 * Extracts a physical shelf code from scanned QR payloads or deep-link URLs.
 * Supports:
 * - "FARABI-SHELF:B2" or "FARABI-SHELF:DZC-FARABI-AL:B2"
 * - "https://.../?kiosk=DZC-FARABI-AL&shelf=B2" or "/?kiosk=...&shelf=B2"
 */
export function parseShelfQrPayload(
  raw: string,
): { schoolCode: string | null; shelfCode: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (trimmed.toUpperCase().startsWith("FARABI-SHELF:")) {
    const rest = trimmed.slice("FARABI-SHELF:".length).trim();
    const parts = rest.split(":").map((p) => p.trim()).filter(Boolean);
    if (parts.length === 1) {
      const code = normalizeShelfCode(parts[0]!);
      if (SHELF_CODE_RE.test(code)) {
        return { schoolCode: null, shelfCode: code };
      }
    } else if (parts.length >= 2) {
      const code = normalizeShelfCode(parts[parts.length - 1]!);
      const schoolCode = parts[0]!.toUpperCase();
      if (SHELF_CODE_RE.test(code)) {
        return { schoolCode, shelfCode: code };
      }
    }
    return null;
  }

  if (trimmed.includes("shelf=")) {
    try {
      const url = trimmed.startsWith("http://") || trimmed.startsWith("https://")
        ? new URL(trimmed)
        : new URL(trimmed, "http://farabi.local");
      const shelfParam = url.searchParams.get("shelf");
      const kioskParam = url.searchParams.get("kiosk");
      if (shelfParam) {
        const code = normalizeShelfCode(shelfParam);
        if (SHELF_CODE_RE.test(code)) {
          return {
            schoolCode: kioskParam ? kioskParam.trim().toUpperCase() : null,
            shelfCode: code,
          };
        }
      }
    } catch {
      return null;
    }
  }

  return null;
}
