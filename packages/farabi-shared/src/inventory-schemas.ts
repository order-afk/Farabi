import { z } from "zod";
import { isValidAssetCode, parseBarcode } from "./barcode";
import {
  COPY_CONDITIONS,
  COPY_LOAN_STATUSES,
  LIBRARY_UNIT_TYPES,
  MATERIAL_TYPES,
  type CopyCondition,
  type CopyLoanStatus,
  type LibraryUnitType,
  type MaterialType,
} from "./constants";
import { paginationQuerySchema } from "./schemas";
import {
  copyShelfLocationRefSchema,
  materialShelfSummaryItemSchema,
} from "./shelf-kiosk-schemas";

const MAX_PUBLICATION_YEAR = new Date().getFullYear() + 1;

/**
 * Turkish user-facing labels for inventory enums.
 */
export const MATERIAL_TYPE_LABELS_TR: Record<MaterialType, string> = {
  book: "Kitap",
  reference: "Başvuru Kaynağı",
  periodical: "Süreli Yayın",
  audiovisual: "Görsel-İşitsel",
  ebook: "E-Kitap",
} as const;

export const COPY_LOAN_STATUS_LABELS_TR: Record<CopyLoanStatus, string> = {
  available: "Müsait",
  loaned: "Ödünçte",
  reserved: "Rezerve",
  lost: "Kayıp",
  withdrawn: "Ayıklanmış",
} as const;

export const COPY_CONDITION_LABELS_TR: Record<CopyCondition, string> = {
  good: "İyi",
  damaged: "Hasarlı",
  under_repair: "Onarımda",
} as const;

export const LIBRARY_UNIT_TYPE_LABELS_TR: Record<LibraryUnitType, string> = {
  main: "Ana Kütüphane",
  branch: "Şube",
  archive: "Arşiv",
  storage: "Depo",
  classroom: "Sınıf Kitaplığı",
} as const;

export const NON_LOANABLE_DEFAULT_MATERIAL_TYPES: ReadonlySet<MaterialType> =
  new Set(["reference", "periodical"]);

export function getDefaultIsLoanable(materialType: MaterialType): boolean {
  return !NON_LOANABLE_DEFAULT_MATERIAL_TYPES.has(materialType);
}

function preprocessOptionalTrimmedString(value: unknown): unknown {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length === 0 ? undefined : trimmed;
  }
  return value;
}

function preprocessOptionalInt(value: unknown): unknown {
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

function preprocessQueryBoolean(value: unknown): unknown {
  if (value === undefined || value === null || value === "") {
    return false;
  }
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "string") {
    const lower = value.trim().toLowerCase();
    if (lower === "true" || lower === "1") {
      return true;
    }
    if (lower === "false" || lower === "0") {
      return false;
    }
  }
  return value;
}

function parseOptionalIsbn(
  val: string | undefined,
  ctx: z.RefinementCtx,
): string | undefined {
  if (val === undefined) {
    return undefined;
  }
  const trimmed = val.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  const parsed = parseBarcode(trimmed);
  if (parsed.kind !== "ISBN_13") {
    ctx.addIssue({
      code: "custom",
      message: "Geçersiz ISBN-13 veya ISBN-10 kontrol basamağı.",
    });
    return z.NEVER;
  }
  return parsed.normalized;
}

function parseNullableIsbn(
  val: string | null | undefined,
  ctx: z.RefinementCtx,
): string | null | undefined {
  if (val === undefined) {
    return undefined;
  }
  if (val === null) {
    return null;
  }
  const trimmed = val.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const parsed = parseBarcode(trimmed);
  if (parsed.kind !== "ISBN_13") {
    ctx.addIssue({
      code: "custom",
      message: "Geçersiz ISBN-13 veya ISBN-10 kontrol basamağı.",
    });
    return z.NEVER;
  }
  return parsed.normalized;
}

// ============================================================================
// Pagination Meta
// ============================================================================

export const paginatedMetaSchema = z.object({
  page: z.number().int().min(1),
  limit: z.number().int().min(1).max(100),
  total: z.number().int().min(0),
  totalPages: z.number().int().min(0),
});

export type PaginatedMeta = z.infer<typeof paginatedMetaSchema>;

// ============================================================================
// Library Units
// ============================================================================

export const createLibraryUnitSchema = z.object({
  name: z
    .string({ error: "Birim adı zorunludur." })
    .trim()
    .min(2, "Birim adı en az 2 karakter olmalıdır.")
    .max(120, "Birim adı en fazla 120 karakter olabilir."),
  unitType: z
    .enum(LIBRARY_UNIT_TYPES, { error: "Geçersiz birim türü." })
    .default("main"),
});

export type CreateLibraryUnitInput = z.infer<typeof createLibraryUnitSchema>;

export const updateLibraryUnitSchema = z
  .object({
    name: z
      .string({ error: "Birim adı geçerli bir metin olmalıdır." })
      .trim()
      .min(2, "Birim adı en az 2 karakter olmalıdır.")
      .max(120, "Birim adı en fazla 120 karakter olabilir.")
      .optional(),
    unitType: z
      .enum(LIBRARY_UNIT_TYPES, { error: "Geçersiz birim türü." })
      .optional(),
    isActive: z
      .boolean({ error: "Aktiflik durumu doğru/yanlış olmalıdır." })
      .optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.unitType !== undefined ||
      data.isActive !== undefined,
    { message: "Güncellenecek en az bir alan belirtilmelidir." },
  );

export type UpdateLibraryUnitInput = z.infer<typeof updateLibraryUnitSchema>;

export const libraryUnitDtoSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  unitType: z.enum(LIBRARY_UNIT_TYPES),
  isActive: z.boolean(),
  createdAt: z.string(),
});

export type LibraryUnitDto = z.infer<typeof libraryUnitDtoSchema>;

export const libraryUnitsListResponseSchema = z.object({
  items: z.array(libraryUnitDtoSchema),
});

export type LibraryUnitsListResponse = z.infer<
  typeof libraryUnitsListResponseSchema
>;

// ============================================================================
// Catalog & School Materials
// ============================================================================

export const catalogSearchQuerySchema = paginationQuerySchema.extend({
  q: z.preprocess(
    preprocessOptionalTrimmedString,
    z
      .string()
      .max(200, "Arama metni en fazla 200 karakter olabilir.")
      .optional(),
  ),
  materialType: z.preprocess(
    preprocessOptionalTrimmedString,
    z
      .enum(MATERIAL_TYPES, { error: "Geçersiz materyal türü filtresi." })
      .optional(),
  ),
  deweyCode: z.preprocess(
    preprocessOptionalTrimmedString,
    z
      .string()
      .max(32, "Dewey kodu en fazla 32 karakter olabilir.")
      .optional(),
  ),
});

export type CatalogSearchQuery = z.infer<typeof catalogSearchQuerySchema>;

const createMaterialBaseSchema = z.object({
  isbn: z
    .string({ error: "ISBN alanı metin olmalıdır." })
    .optional()
    .transform(parseOptionalIsbn),
  title: z
    .string({ error: "Kitap başlığı zorunludur." })
    .trim()
    .min(1, "Kitap başlığı boş olamaz.")
    .max(500, "Kitap başlığı en fazla 500 karakter olabilir."),
  author: z
    .string({ error: "Yazar alanı zorunludur." })
    .trim()
    .min(1, "Yazar alanı boş olamaz.")
    .max(300, "Yazar alanı en fazla 300 karakter olabilir."),
  publisher: z.preprocess(
    preprocessOptionalTrimmedString,
    z
      .string({ error: "Yayınevi alanı metin olmalıdır." })
      .max(255, "Yayınevi alanı en fazla 255 karakter olabilir.")
      .optional(),
  ),
  publicationYear: z.preprocess(
    preprocessOptionalInt,
    z
      .number({ error: "Basım yılı geçerli bir sayı olmalıdır." })
      .int("Basım yılı tam sayı olmalıdır.")
      .min(1450, "Basım yılı 1450 veya sonrasında olmalıdır.")
      .max(
        MAX_PUBLICATION_YEAR,
        `Basım yılı en fazla ${MAX_PUBLICATION_YEAR} olabilir.`,
      )
      .optional(),
  ),
  editionNumber: z.preprocess(
    preprocessOptionalInt,
    z
      .number({ error: "Basım sayısı geçerli bir tam sayı olmalıdır." })
      .int("Basım sayısı tam sayı olmalıdır.")
      .min(1, "Basım sayısı en az 1 olmalıdır.")
      .max(1000, "Basım sayısı en fazla 1000 olabilir.")
      .optional(),
  ),
  deweyCode: z.preprocess(
    preprocessOptionalTrimmedString,
    z
      .string({ error: "Dewey kodu metin olmalıdır." })
      .max(32, "Dewey kodu en fazla 32 karakter olabilir.")
      .optional(),
  ),
  materialType: z
    .enum(MATERIAL_TYPES, { error: "Geçersiz materyal türü." })
    .default("book"),
  language: z.preprocess(
    preprocessOptionalTrimmedString,
    z
      .string({ error: "Dil kodu metin olmalıdır." })
      .min(2, "Dil kodu en az 2 karakter olmalıdır.")
      .max(16, "Dil kodu en fazla 16 karakter olabilir.")
      .default("tr"),
  ),
  isLoanable: z
    .boolean({ error: "Ödünç verilebilirlik alanı doğru/yanlış olmalıdır." })
    .optional(),
  pageCount: z.preprocess(
    preprocessOptionalInt,
    z
      .number({ error: "Sayfa sayısı geçerli bir tam sayı olmalıdır." })
      .int("Sayfa sayısı tam sayı olmalıdır.")
      .min(1, "Sayfa sayısı en az 1 olmalıdır.")
      .max(20000, "Sayfa sayısı en fazla 20000 olabilir.")
      .nullable()
      .optional(),
  ),
});

export const createMaterialSchema = createMaterialBaseSchema.transform(
  (data) => ({
    ...data,
    isLoanable: data.isLoanable ?? getDefaultIsLoanable(data.materialType),
  }),
);

export type CreateMaterialInput = z.input<typeof createMaterialSchema>;
export type CreateMaterialParsed = z.infer<typeof createMaterialSchema>;

export const updateMaterialSchema = z
  .object({
    isbn: z
      .string({ error: "ISBN alanı metin olmalıdır." })
      .nullable()
      .optional()
      .transform(parseNullableIsbn),
    title: z
      .string({ error: "Kitap başlığı metin olmalıdır." })
      .trim()
      .min(1, "Kitap başlığı boş olamaz.")
      .max(500, "Kitap başlığı en fazla 500 karakter olabilir.")
      .optional(),
    author: z
      .string({ error: "Yazar alanı metin olmalıdır." })
      .trim()
      .min(1, "Yazar alanı boş olamaz.")
      .max(300, "Yazar alanı en fazla 300 karakter olabilir.")
      .optional(),
    publisher: z
      .string({ error: "Yayınevi alanı metin olmalıdır." })
      .trim()
      .max(255, "Yayınevi alanı en fazla 255 karakter olabilir.")
      .nullable()
      .optional(),
    publicationYear: z
      .number({ error: "Basım yılı geçerli bir sayı olmalıdır." })
      .int("Basım yılı tam sayı olmalıdır.")
      .min(1450, "Basım yılı 1450 veya sonrasında olmalıdır.")
      .max(
        MAX_PUBLICATION_YEAR,
        `Basım yılı en fazla ${MAX_PUBLICATION_YEAR} olabilir.`,
      )
      .nullable()
      .optional(),
    editionNumber: z
      .number({ error: "Basım sayısı geçerli bir tam sayı olmalıdır." })
      .int("Basım sayısı tam sayı olmalıdır.")
      .min(1, "Basım sayısı en az 1 olmalıdır.")
      .max(1000, "Basım sayısı en fazla 1000 olabilir.")
      .nullable()
      .optional(),
    deweyCode: z
      .string({ error: "Dewey kodu metin olmalıdır." })
      .trim()
      .max(32, "Dewey kodu en fazla 32 karakter olabilir.")
      .nullable()
      .optional(),
    materialType: z
      .enum(MATERIAL_TYPES, { error: "Geçersiz materyal türü." })
      .optional(),
    language: z
      .string({ error: "Dil kodu metin olmalıdır." })
      .trim()
      .min(2, "Dil kodu en az 2 karakter olmalıdır.")
      .max(16, "Dil kodu en fazla 16 karakter olabilir.")
      .optional(),
    isLoanable: z
      .boolean({ error: "Ödünç verilebilirlik alanı doğru/yanlış olmalıdır." })
      .optional(),
    pageCount: z
      .number({ error: "Sayfa sayısı geçerli bir tam sayı olmalıdır." })
      .int("Sayfa sayısı tam sayı olmalıdır.")
      .min(1, "Sayfa sayısı en az 1 olmalıdır.")
      .max(20000, "Sayfa sayısı en fazla 20000 olabilir.")
      .nullable()
      .optional(),
  })
  .refine(
    (data) => Object.values(data).some((val) => val !== undefined),
    { message: "Güncellenecek en az bir alan belirtilmelidir." },
  );

export type UpdateMaterialInput = z.infer<typeof updateMaterialSchema>;

export const materialSummaryDtoSchema = z.object({
  schoolMaterialId: z.string().uuid(),
  catalogRecordId: z.string().uuid(),
  isbn: z.string().nullable(),
  title: z.string(),
  author: z.string().nullable(),
  publisher: z.string().nullable(),
  publicationYear: z.number().int().nullable(),
  editionNumber: z.number().int().nullable(),
  deweyCode: z.string().nullable(),
  materialType: z.enum(MATERIAL_TYPES),
  language: z.string(),
  pageCount: z.number().int().min(1).max(20000).nullable().optional(),
  isLoanable: z.boolean(),
  coverDataUrl: z.string().nullable().optional(),
  totalCopies: z.number().int().min(0),
  availableCopies: z.number().int().min(0),
  loanedCopies: z.number().int().min(0),
  shelfSummary: z.array(materialShelfSummaryItemSchema).optional(),
  createdAt: z.string(),
});

export type MaterialSummaryDto = z.infer<typeof materialSummaryDtoSchema>;

export const MATERIAL_COVER_MAX_BYTES = 180 * 1024;

export const updateMaterialCoverInputSchema = z.object({
  dataUrl: z
    .string({ error: "Kapak görseli verisi zorunludur." })
    .min(1, "Kapak görseli verisi boş olamaz.")
    .max(280_000, "Kitap kapağı en fazla 180 KB olabilir."),
});

export type UpdateMaterialCoverInput = z.infer<
  typeof updateMaterialCoverInputSchema
>;

export const materialCoverResponseSchema = z.object({
  coverDataUrl: z.string().nullable(),
});

export type MaterialCoverResponse = z.infer<typeof materialCoverResponseSchema>;

export const paginatedCatalogResponseSchema = z.object({
  items: z.array(materialSummaryDtoSchema),
  meta: paginatedMetaSchema,
});

export type PaginatedCatalogResponse = z.infer<
  typeof paginatedCatalogResponseSchema
>;

// ============================================================================
// Physical Copies
// ============================================================================

export const copiesListQuerySchema = paginationQuerySchema.extend({
  schoolMaterialId: z.preprocess(
    preprocessOptionalTrimmedString,
    z.string().uuid("Geçersiz materyal kimliği.").optional(),
  ),
  unitId: z.preprocess(
    preprocessOptionalTrimmedString,
    z.string().uuid("Geçersiz birim kimliği.").optional(),
  ),
  loanStatus: z.preprocess(
    preprocessOptionalTrimmedString,
    z
      .enum(COPY_LOAN_STATUSES, { error: "Geçersiz ödünç durumu filtresi." })
      .optional(),
  ),
  condition: z.preprocess(
    preprocessOptionalTrimmedString,
    z
      .enum(COPY_CONDITIONS, { error: "Geçersiz kondisyon filtresi." })
      .optional(),
  ),
  q: z.preprocess(
    preprocessOptionalTrimmedString,
    z
      .string()
      .max(200, "Arama metni en fazla 200 karakter olabilir.")
      .optional(),
  ),
  includeDeleted: z.preprocess(
    preprocessQueryBoolean,
    z.boolean({ error: "Silinenleri dahil et parametresi geçersiz." }),
  ),
});

export type CopiesListQuery = z.infer<typeof copiesListQuerySchema>;

export const createCopySchema = z.object({
  schoolMaterialId: z
    .string({ error: "Materyal kimliği zorunludur." })
    .uuid("Geçersiz materyal kimliği."),
  unitId: z
    .string({ error: "Kütüphane birimi zorunludur." })
    .uuid("Geçersiz kütüphane birimi kimliği."),
  shelfLocationId: z
    .string({ error: "Raf konumu geçerli bir kimlik olmalıdır." })
    .uuid("Geçersiz raf konumu kimliği.")
    .nullable()
    .optional(),
  assetNumber: z
    .string({ error: "Demirbaş numarası metin olmalıdır." })
    .optional()
    .transform((val, ctx) => {
      if (val === undefined) {
        return undefined;
      }
      const trimmed = val.trim();
      if (trimmed.length === 0) {
        return undefined;
      }
      if (/\s/.test(trimmed) || !isValidAssetCode(trimmed)) {
        ctx.addIssue({
          code: "custom",
          message:
            "Demirbaş numarası geçerli bir demirbaş barkodu olmalıdır (1-32 karakter, harf/rakam/tek tire; ISBN veya kart kodu olamaz).",
        });
        return z.NEVER;
      }
      return trimmed.toUpperCase();
    }),
  notes: z.preprocess(
    preprocessOptionalTrimmedString,
    z
      .string({ error: "Not alanı metin olmalıdır." })
      .max(500, "Not alanı en fazla 500 karakter olabilir.")
      .optional(),
  ),
  donorNote: z.preprocess(
    preprocessOptionalTrimmedString,
    z
      .string({ error: "Bağışlayan notu metin olmalıdır." })
      .max(120, "Bağışlayan notu en fazla 120 karakter olabilir.")
      .optional(),
  ),
});

export type CreateCopyInput = z.input<typeof createCopySchema>;
export type CreateCopyParsed = z.infer<typeof createCopySchema>;

export const updateCopySchema = z
  .object({
    unitId: z
      .string({ error: "Kütüphane birimi metin olmalıdır." })
      .uuid("Geçersiz kütüphane birimi kimliği.")
      .optional(),
    shelfLocationId: z
      .string({ error: "Raf konumu geçerli bir kimlik olmalıdır." })
      .uuid("Geçersiz raf konumu kimliği.")
      .nullable()
      .optional(),
    loanStatus: z
      .enum(COPY_LOAN_STATUSES, { error: "Geçersiz ödünç durumu." })
      .optional(),
    condition: z
      .enum(COPY_CONDITIONS, { error: "Geçersiz kondisyon durumu." })
      .optional(),
    notes: z
      .string({ error: "Not alanı metin olmalıdır." })
      .trim()
      .max(500, "Not alanı en fazla 500 karakter olabilir.")
      .nullable()
      .optional(),
    donorNote: z
      .string({ error: "Bağışlayan notu metin olmalıdır." })
      .trim()
      .max(120, "Bağışlayan notu en fazla 120 karakter olabilir.")
      .nullable()
      .optional(),
  })
  .refine(
    (data) => Object.values(data).some((val) => val !== undefined),
    { message: "Güncellenecek en az bir alan belirtilmelidir." },
  );

export type UpdateCopyInput = z.infer<typeof updateCopySchema>;

export const copyDetailDtoSchema = z.object({
  id: z.string().uuid(),
  schoolMaterialId: z.string().uuid(),
  unitId: z.string().uuid(),
  unitName: z.string(),
  shelfLocationId: z.string().uuid().nullable().optional(),
  shelfLocation: copyShelfLocationRefSchema.nullable().optional(),
  assetNumber: z.string(),
  loanStatus: z.enum(COPY_LOAN_STATUSES),
  condition: z.enum(COPY_CONDITIONS),
  notes: z.string().nullable(),
  donorNote: z.string().nullable().optional(),
  materialTitle: z.string(),
  materialAuthor: z.string().nullable(),
  materialIsbn: z.string().nullable(),
  materialType: z.enum(MATERIAL_TYPES),
  isLoanable: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
});

export type CopyDetailDto = z.infer<typeof copyDetailDtoSchema>;

/** A scanned copy. The optional fields are present for library staff only. */
export const barcodeCopyDtoSchema = copyDetailDtoSchema.partial({
  unitId: true,
  notes: true,
  createdAt: true,
  updatedAt: true,
  deletedAt: true,
});

export type BarcodeCopyDto = z.infer<typeof barcodeCopyDtoSchema>;

export const paginatedCopiesResponseSchema = z.object({
  items: z.array(copyDetailDtoSchema),
  meta: paginatedMetaSchema,
});

export type PaginatedCopiesResponse = z.infer<
  typeof paginatedCopiesResponseSchema
>;

export const materialDetailDtoSchema = materialSummaryDtoSchema.extend({
  copies: z.array(copyDetailDtoSchema).optional(),
});

export type MaterialDetailDto = z.infer<typeof materialDetailDtoSchema>;

// ============================================================================
// Unified Barcode Lookup
// ============================================================================

export const barcodeLookupRequestSchema = z.object({
  code: z
    .string({ error: "Barkod kodu zorunludur." })
    .trim()
    .min(1, "Barkod kodu boş olamaz.")
    .max(256, "Barkod kodu en fazla 256 karakter olabilir."),
});

export type BarcodeLookupRequest = z.infer<typeof barcodeLookupRequestSchema>;

export const studentCardDeskSummarySchema = z.object({
  id: z.string().uuid(),
  schoolNumber: z.string(),
  fullName: z.string(),
  /** Present for library staff only. */
  grade: z.string().optional(),
  section: z.string().optional(),
  isActive: z.boolean(),
});

export type StudentCardDeskSummary = z.infer<
  typeof studentCardDeskSummarySchema
>;

export const barcodeLookupResponseSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("ISBN_13"),
    normalizedCode: z.string(),
    materials: z.array(materialSummaryDtoSchema),
  }),
  z.object({
    kind: z.literal("ASSET_CODE"),
    normalizedCode: z.string(),
    copy: barcodeCopyDtoSchema.nullable(),
  }),
  z.object({
    kind: z.literal("STUDENT_CARD"),
    student: studentCardDeskSummarySchema,
  }),
  z.object({
    kind: z.literal("UNKNOWN"),
    rawCode: z.string(),
    message: z.string(),
  }),
]);

export type BarcodeLookupResponse = z.infer<typeof barcodeLookupResponseSchema>;
