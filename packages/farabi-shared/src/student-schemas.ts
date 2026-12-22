import { z } from "zod";
import { CARD_STATUSES, type CardStatus } from "./constants";
import { paginatedMetaSchema } from "./inventory-schemas";
import { paginationQuerySchema } from "./schemas";

export const STUDENT_CARDS_PDF_MAX_CARDS = 100 as const;

/**
 * Turkish user-facing labels for student library card statuses.
 */
export const CARD_STATUS_LABELS_TR: Record<CardStatus, string> = {
  active: "Aktif Kart",
  revoked: "İptal Edildi",
} as const;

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

/**
 * Splits a normalized full name into firstName and lastName to match
 * the PostgreSQL students table columns without dropping middle names.
 */
export function splitFullName(fullName: string): {
  firstName: string;
  lastName: string;
} {
  const parts = fullName
    .trim()
    .replace(/\s+/g, " ")
    .split(" ")
    .filter((p) => p.length > 0);
  if (parts.length <= 1) {
    return {
      firstName: parts[0] ?? "",
      lastName: "",
    };
  }
  const lastName = parts[parts.length - 1]!;
  const firstName = parts.slice(0, -1).join(" ");
  return { firstName, lastName };
}

/**
 * Joins firstName and lastName back into a single display name.
 */
export function joinFullName(firstName: string, lastName: string): string {
  return `${firstName} ${lastName}`.replace(/\s+/g, " ").trim();
}

/**
 * Returns a masked representation exposing only the trailing 4 characters
 * so raw scannable card tokens are never leaked in list/history responses.
 */
export function maskCardToken(token: string): string {
  if (token.length <= 4) {
    return "••••";
  }
  return `••••${token.slice(-4)}`;
}

// ============================================================================
// Query & Mutation Schemas
// ============================================================================

/** Active and inactive records alike, unless the list is asked for one kind. */
export const activeFilterSchema = z.preprocess(
  (val) => {
    if (val === undefined || val === null || val === "") {
      return "all";
    }
    if (typeof val === "string") {
      return val.trim().toLowerCase();
    }
    return val;
  },
  z.enum(["true", "false", "all"], {
    error: "Aktiflik filtresi 'true', 'false' veya 'all' olmalıdır.",
  }),
);

export const studentsListQuerySchema = paginationQuerySchema.extend({
  q: z.preprocess(
    preprocessOptionalTrimmedString,
    z
      .string({ error: "Arama metni geçerli bir metin olmalıdır." })
      .max(200, "Arama metni en fazla 200 karakter olabilir.")
      .optional(),
  ),
  grade: z.preprocess(
    preprocessOptionalTrimmedString,
    z
      .string({ error: "Sınıf filtresi geçerli bir metin olmalıdır." })
      .max(16, "Sınıf filtresi en fazla 16 karakter olabilir.")
      .optional(),
  ),
  section: z.preprocess(
    preprocessOptionalTrimmedString,
    z
      .string({ error: "Şube filtresi geçerli bir metin olmalıdır." })
      .max(16, "Şube filtresi en fazla 16 karakter olabilir.")
      .optional(),
  ),
  isActive: activeFilterSchema,
});

export type StudentsListQuery = z.infer<typeof studentsListQuerySchema>;

export const createStudentSchema = z.object({
  schoolNumber: z
    .string({ error: "Okul numarası zorunludur." })
    .trim()
    .min(1, "Okul numarası boş olamaz.")
    .max(32, "Okul numarası en fazla 32 karakter olabilir."),
  fullName: z
    .string({ error: "Ad soyad zorunludur." })
    .trim()
    .transform((v) => v.replace(/\s+/g, " "))
    .pipe(
      z
        .string()
        .min(2, "Ad soyad en az 2 karakter olmalıdır.")
        .max(120, "Ad soyad en fazla 120 karakter olabilir."),
    ),
  grade: z
    .string({ error: "Sınıf bilgisi zorunludur." })
    .trim()
    .min(1, "Sınıf bilgisi boş olamaz.")
    .max(16, "Sınıf bilgisi en fazla 16 karakter olabilir."),
  section: z
    .string({ error: "Şube bilgisi zorunludur." })
    .trim()
    .min(1, "Şube bilgisi boş olamaz.")
    .max(16, "Şube bilgisi en fazla 16 karakter olabilir."),
});

export type CreateStudentInput = z.infer<typeof createStudentSchema>;

export const updateStudentSchema = z
  .object({
    schoolNumber: z
      .string({ error: "Okul numarası metin olmalıdır." })
      .trim()
      .min(1, "Okul numarası boş olamaz.")
      .max(32, "Okul numarası en fazla 32 karakter olabilir.")
      .optional(),
    fullName: z
      .string({ error: "Ad soyad metin olmalıdır." })
      .trim()
      .transform((v) => v.replace(/\s+/g, " "))
      .pipe(
        z
          .string()
          .min(2, "Ad soyad en az 2 karakter olmalıdır.")
          .max(120, "Ad soyad en fazla 120 karakter olabilir."),
      )
      .optional(),
    grade: z
      .string({ error: "Sınıf bilgisi metin olmalıdır." })
      .trim()
      .min(1, "Sınıf bilgisi boş olamaz.")
      .max(16, "Sınıf bilgisi en fazla 16 karakter olabilir.")
      .optional(),
    section: z
      .string({ error: "Şube bilgisi metin olmalıdır." })
      .trim()
      .min(1, "Şube bilgisi boş olamaz.")
      .max(16, "Şube bilgisi en fazla 16 karakter olabilir.")
      .optional(),
    isActive: z
      .boolean({ error: "Aktiflik durumu doğru/yanlış olmalıdır." })
      .optional(),
  })
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: "Güncellenecek en az bir alan belirtilmelidir.",
  });

export type UpdateStudentInput = z.infer<typeof updateStudentSchema>;

export const revokeCardSchema = z.object({
  reason: z.preprocess(
    preprocessOptionalTrimmedString,
    z
      .string({ error: "İptal gerekçesi metin olmalıdır." })
      .max(200, "İptal gerekçesi en fazla 200 karakter olabilir.")
      .optional(),
  ),
});

export type RevokeCardInput = z.infer<typeof revokeCardSchema>;

export const studentCardsPdfRequestSchema = z.object({
  studentIds: z
    .array(
      z
        .string({ error: "Öğrenci kimliği metin olmalıdır." })
        .uuid("Geçersiz öğrenci kimliği."),
    )
    .max(
      STUDENT_CARDS_PDF_MAX_CARDS,
      `Tek seferde en fazla ${STUDENT_CARDS_PDF_MAX_CARDS} öğrenci kartı yazdırılabilir.`,
    )
    .optional(),
  grade: z.preprocess(
    preprocessOptionalTrimmedString,
    z
      .string({ error: "Sınıf filtresi metin olmalıdır." })
      .max(16, "Sınıf filtresi en fazla 16 karakter olabilir.")
      .optional(),
  ),
  section: z.preprocess(
    preprocessOptionalTrimmedString,
    z
      .string({ error: "Şube filtresi metin olmalıdır." })
      .max(16, "Şube filtresi en fazla 16 karakter olabilir.")
      .optional(),
  ),
  gradeSection: z.preprocess(
    preprocessOptionalTrimmedString,
    z
      .string({ error: "Sınıf / Şube filtresi metin olmalıdır." })
      .max(40, "Sınıf / Şube filtresi en fazla 40 karakter olabilir.")
      .optional(),
  ),
});

export type StudentCardsPdfRequest = z.infer<
  typeof studentCardsPdfRequestSchema
>;

export const studentCardsPdfQuerySchema = z.object({
  grade: z.preprocess(
    preprocessOptionalTrimmedString,
    z
      .string({ error: "Sınıf filtresi metin olmalıdır." })
      .max(16, "Sınıf filtresi en fazla 16 karakter olabilir.")
      .optional(),
  ),
  section: z.preprocess(
    preprocessOptionalTrimmedString,
    z
      .string({ error: "Şube filtresi metin olmalıdır." })
      .max(16, "Şube filtresi en fazla 16 karakter olabilir.")
      .optional(),
  ),
  gradeSection: z.preprocess(
    preprocessOptionalTrimmedString,
    z
      .string({ error: "Sınıf / Şube filtresi metin olmalıdır." })
      .max(40, "Sınıf / Şube filtresi en fazla 40 karakter olabilir.")
      .optional(),
  ),
});

export type StudentCardsPdfQuery = z.infer<typeof studentCardsPdfQuerySchema>;

// ============================================================================
// Response DTO Schemas
// ============================================================================

export const libraryCardSummaryDtoSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(CARD_STATUSES),
  issuedAt: z.string(),
  revokedAt: z.string().nullable(),
  maskedToken: z.string().min(1),
});

export type LibraryCardSummaryDto = z.infer<typeof libraryCardSummaryDtoSchema>;

export const studentDetailDtoSchema = z.object({
  id: z.string().uuid(),
  schoolNumber: z.string(),
  fullName: z.string(),
  grade: z.string(),
  section: z.string(),
  isActive: z.boolean(),
  activeLoanCount: z.number().int().min(0),
  activeCard: libraryCardSummaryDtoSchema.nullable(),
});

export type StudentDetailDto = z.infer<typeof studentDetailDtoSchema>;

export const studentActiveLoanSummaryDtoSchema = z.object({
  id: z.string().uuid(),
  copyId: z.string().uuid(),
  assetNumber: z.string(),
  title: z.string(),
  loanedAt: z.string(),
  dueAt: z.string(),
  renewalCount: z.number().int().min(0),
});

export type StudentActiveLoanSummaryDto = z.infer<
  typeof studentActiveLoanSummaryDtoSchema
>;

export const studentProfileResponseSchema = studentDetailDtoSchema.extend({
  cards: z.array(libraryCardSummaryDtoSchema),
  activeLoans: z.array(studentActiveLoanSummaryDtoSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type StudentProfileResponse = z.infer<
  typeof studentProfileResponseSchema
>;

export const paginatedStudentsResponseSchema = z.object({
  items: z.array(studentDetailDtoSchema),
  meta: paginatedMetaSchema,
  gradeSections: z.array(z.string()).optional(),
});

export type PaginatedStudentsResponse = z.infer<
  typeof paginatedStudentsResponseSchema
>;

export const issuedCardResponseSchema = z.object({
  card: libraryCardSummaryDtoSchema,
  cardToken: z.string().min(1),
});

export type IssuedCardResponse = z.infer<typeof issuedCardResponseSchema>;

export const revokeCardResponseSchema = z.object({
  card: libraryCardSummaryDtoSchema,
});

export type RevokeCardResponse = z.infer<typeof revokeCardResponseSchema>;

export const myLibraryCardStudentInfoSchema = z.object({
  schoolName: z.string(),
  schoolCode: z.string(),
  fullName: z.string(),
  schoolNumber: z.string(),
  grade: z.string(),
  section: z.string(),
});

export type MyLibraryCardStudentInfo = z.infer<
  typeof myLibraryCardStudentInfoSchema
>;

export const myLibraryCardResponseSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("active"),
    student: myLibraryCardStudentInfoSchema,
    cardId: z.string().uuid(),
    issuedAt: z.string(),
    maskedToken: z.string().min(1),
    cardToken: z.string().min(1),
  }),
  z.object({
    status: z.literal("revoked"),
    student: myLibraryCardStudentInfoSchema,
    revokedAt: z.string().nullable(),
    message: z.string(),
  }),
  z.object({
    status: z.literal("missing"),
    student: myLibraryCardStudentInfoSchema.nullable(),
    message: z.string(),
  }),
]);

export type MyLibraryCardResponse = z.infer<typeof myLibraryCardResponseSchema>;

export const studentPasswordResetResponseSchema = z.object({
  studentId: z.string().uuid("Geçersiz öğrenci kimliği."),
  schoolCode: z.string().min(1),
  username: z.string().min(3).max(64),
  temporaryPassword: z.string().min(8).max(128),
  createdAccount: z.boolean(),
});

export type StudentPasswordResetResponse = z.infer<
  typeof studentPasswordResetResponseSchema
>;

