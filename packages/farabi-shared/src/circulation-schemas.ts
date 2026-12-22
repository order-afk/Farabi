import { z } from "zod";
import { isValidAssetCode, parseBarcode } from "./barcode";
import {
  COPY_CONDITIONS,
  COPY_LOAN_STATUSES,
  RESERVATION_STATUSES,
  type ReservationStatus,
} from "./constants";
import { paginatedMetaSchema } from "./inventory-schemas";
import { paginationQuerySchema } from "./schemas";
import { copyShelfLocationRefSchema } from "./shelf-kiosk-schemas";

export const LOAN_LIST_STATUSES = [
  "active",
  "overdue",
  "returned",
  "lost",
  "all",
] as const;
export type LoanListStatus = (typeof LOAN_LIST_STATUSES)[number];

export const COMPUTED_LOAN_STATUSES = [
  "active",
  "overdue",
  "returned",
  "lost",
] as const;
export type ComputedLoanStatus = (typeof COMPUTED_LOAN_STATUSES)[number];

export const RESERVATION_STATUS_LABELS_TR: Record<ReservationStatus, string> = {
  waiting: "Sırada Bekliyor",
  ready: "Teslime Hazır",
  fulfilled: "Teslim Alındı",
  cancelled: "İptal Edildi",
  expired: "Süresi Doldu",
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

export const LOAN_NOTE_MAX_LENGTH = 500;

const optionalNotesSchema = z.preprocess(
  preprocessOptionalTrimmedString,
  z
    .string({ error: "Not alanı metin olmalıdır." })
    .max(
      LOAN_NOTE_MAX_LENGTH,
      `Not alanı en fazla ${LOAN_NOTE_MAX_LENGTH} karakter olabilir.`,
    )
    .optional(),
);

const optionalAssetNumberSchema = z
  .preprocess(
    preprocessOptionalTrimmedString,
    z.string({ error: "Demirbaş numarası metin olmalıdır." }).optional(),
  )
  .transform((val, ctx) => {
    if (val === undefined) {
      return undefined;
    }
    if (/\s/.test(val) || !isValidAssetCode(val)) {
      ctx.addIssue({
        code: "custom",
        message:
          "Demirbaş numarası geçerli bir demirbaş barkodu olmalıdır (1-32 karakter, harf/rakam/tek tire; ISBN veya kart kodu olamaz).",
      });
      return z.NEVER;
    }
    return val.toUpperCase();
  });

const optionalTeacherUserIdSchema = z.preprocess(
  preprocessOptionalTrimmedString,
  z.string().uuid("Geçersiz öğretmen kimliği.").optional(),
);

const optionalStudentCardCodeSchema = z
  .preprocess(
    preprocessOptionalTrimmedString,
    z.string({ error: "Öğrenci kart kodu metin olmalıdır." }).optional(),
  )
  .transform((val, ctx) => {
    if (val === undefined) {
      return undefined;
    }
    const parsed = parseBarcode(val);
    if (parsed.kind !== "STUDENT_CARD") {
      ctx.addIssue({
        code: "custom",
        message: "Geçersiz öğrenci kütüphane kartı barkodu.",
      });
      return z.NEVER;
    }
    return parsed.normalized;
  });

// ============================================================================
// Circulation Requests (Checkout, Return, Renewal, Loan Listing)
// ============================================================================

export const checkoutRequestSchema = z
  .object({
    studentId: z.preprocess(
      preprocessOptionalTrimmedString,
      z.string().uuid("Geçersiz öğrenci kimliği.").optional(),
    ),
    studentCardCode: optionalStudentCardCodeSchema,
    schoolNumber: z.preprocess(
      preprocessOptionalTrimmedString,
      z
        .string({ error: "Okul numarası metin olmalıdır." })
        .max(64, "Okul numarası en fazla 64 karakter olabilir.")
        .optional(),
    ),
    teacherUserId: optionalTeacherUserIdSchema,
    copyId: z.preprocess(
      preprocessOptionalTrimmedString,
      z.string().uuid("Geçersiz nüsha kimliği.").optional(),
    ),
    assetNumber: optionalAssetNumberSchema,
    notes: optionalNotesSchema,
  })
  .superRefine((data, ctx) => {
    const borrowerIdentifiers = [
      data.studentId,
      data.studentCardCode,
      data.schoolNumber,
      data.teacherUserId,
    ].filter((val) => val !== undefined);

    if (borrowerIdentifiers.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["studentId"],
        message:
          "Öğrenci kimliği, öğrenci kart kodu, okul numarası veya öğretmen kimliği belirtilmelidir.",
      });
    } else if (borrowerIdentifiers.length > 1) {
      ctx.addIssue({
        code: "custom",
        path: ["studentId"],
        message:
          "Ödünç alan için yalnızca tek bir tanımlayıcı (studentId, studentCardCode, schoolNumber veya teacherUserId) gönderilmelidir.",
      });
    }

    const copyIdentifiers = [data.copyId, data.assetNumber].filter(
      (val) => val !== undefined,
    );

    if (copyIdentifiers.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["copyId"],
        message: "Nüsha kimliği veya demirbaş numarası belirtilmelidir.",
      });
    } else if (copyIdentifiers.length > 1) {
      ctx.addIssue({
        code: "custom",
        path: ["copyId"],
        message:
          "Nüsha seçimi için yalnızca tek bir tanımlayıcı (copyId veya assetNumber) gönderilmelidir.",
      });
    }
  });

export type CheckoutRequestInput = z.input<typeof checkoutRequestSchema>;
export type CheckoutRequestParsed = z.infer<typeof checkoutRequestSchema>;

export const returnRequestSchema = z
  .object({
    copyId: z.preprocess(
      preprocessOptionalTrimmedString,
      z.string().uuid("Geçersiz nüsha kimliği.").optional(),
    ),
    assetNumber: optionalAssetNumberSchema,
    condition: z
      .enum(COPY_CONDITIONS, {
        error:
          "Geçersiz fiziksel kondisyon durumu. Kayıp işlemleri nüsha durumu üzerinden ayrıca yürütülmelidir.",
      })
      .optional(),
    notes: optionalNotesSchema,
  })
  .superRefine((data, ctx) => {
    const copyIdentifiers = [data.copyId, data.assetNumber].filter(
      (val) => val !== undefined,
    );

    if (copyIdentifiers.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["copyId"],
        message: "İade için nüsha kimliği veya demirbaş numarası belirtilmelidir.",
      });
    } else if (copyIdentifiers.length > 1) {
      ctx.addIssue({
        code: "custom",
        path: ["copyId"],
        message:
          "Nüsha seçimi için yalnızca tek bir tanımlayıcı (copyId veya assetNumber) gönderilmelidir.",
      });
    }
  });

export type ReturnRequestInput = z.input<typeof returnRequestSchema>;
export type ReturnRequestParsed = z.infer<typeof returnRequestSchema>;

export const renewLoanRequestSchema = z
  .object({
    notes: optionalNotesSchema,
  })
  .default({});

export type RenewLoanRequestInput = z.input<typeof renewLoanRequestSchema>;
export type RenewLoanRequestParsed = z.infer<typeof renewLoanRequestSchema>;

/** Eleven digits in a row, spaced or not: a national ID or a phone number. An ISBN has thirteen. */
function containsPersonalNumber(text: string): boolean {
  return (text.match(/\d(?:[ -]?\d)*/g) ?? []).some(
    (run) => run.replace(/\D/g, "").length === 11,
  );
}

export const closeLoanAsLostRequestSchema = z
  .object({
    notes: optionalNotesSchema.refine(
      (value) => value === undefined || !containsPersonalNumber(value),
      "Nota T.C. kimlik numarası veya telefon numarası yazılamaz.",
    ),
  })
  .default({});

export type CloseLoanAsLostRequestInput = z.input<
  typeof closeLoanAsLostRequestSchema
>;
export type CloseLoanAsLostRequestParsed = z.infer<
  typeof closeLoanAsLostRequestSchema
>;

const optionalSearchSchema = z.preprocess(
  preprocessOptionalTrimmedString,
  z
    .string({ error: "Arama metni geçerli bir metin olmalıdır." })
    .max(200, "Arama metni en fazla 200 karakter olabilir.")
    .optional(),
);

export const loansListQuerySchema = paginationQuerySchema.extend({
  status: z.preprocess(
    preprocessOptionalTrimmedString,
    z
      .enum(LOAN_LIST_STATUSES, { error: "Geçersiz ödünç durumu filtresi." })
      .optional(),
  ),
  studentId: z.preprocess(
    preprocessOptionalTrimmedString,
    z.string().uuid("Geçersiz öğrenci kimliği.").optional(),
  ),
  teacherUserId: optionalTeacherUserIdSchema,
  q: optionalSearchSchema,
});

export type LoansListQuery = z.infer<typeof loansListQuerySchema>;

/** Teachers a book can be lent to. */
export const teachersListQuerySchema = paginationQuerySchema.extend({
  q: optionalSearchSchema,
});

export type TeachersListQuery = z.infer<typeof teachersListQuerySchema>;

// ============================================================================
// Reservations Requests
// ============================================================================

export const createReservationSchema = z.object({
  schoolMaterialId: z
    .string({ error: "Materyal kimliği zorunludur." })
    .uuid("Geçersiz materyal kimliği."),
  studentId: z.preprocess(
    preprocessOptionalTrimmedString,
    z.string().uuid("Geçersiz öğrenci kimliği.").optional(),
  ),
});

export type CreateReservationInput = z.input<typeof createReservationSchema>;
export type CreateReservationParsed = z.infer<typeof createReservationSchema>;

export const reservationsListQuerySchema = paginationQuerySchema.extend({
  status: z.preprocess(
    preprocessOptionalTrimmedString,
    z
      .enum(RESERVATION_STATUSES, {
        error: "Geçersiz rezervasyon durumu filtresi.",
      })
      .optional(),
  ),
  schoolMaterialId: z.preprocess(
    preprocessOptionalTrimmedString,
    z.string().uuid("Geçersiz materyal kimliği.").optional(),
  ),
  studentId: z.preprocess(
    preprocessOptionalTrimmedString,
    z.string().uuid("Geçersiz öğrenci kimliği.").optional(),
  ),
});

export type ReservationsListQuery = z.infer<typeof reservationsListQuerySchema>;

// ============================================================================
// Response DTO Schemas
// ============================================================================

export const loanDetailDtoSchema = z.object({
  id: z.string().uuid(),
  copyId: z.string().uuid(),
  assetNumber: z.string(),
  schoolMaterialId: z.string().uuid(),
  materialTitle: z.string(),
  materialAuthor: z.string().nullable(),
  materialIsbn: z.string().nullable(),
  studentId: z.string().uuid().nullable(),
  studentFullName: z.string().nullable(),
  studentSchoolNumber: z.string().nullable(),
  studentGrade: z.string().nullable(),
  studentSection: z.string().nullable(),
  /** Set instead of the student fields when the borrower is a teacher. */
  teacherUserId: z.string().uuid().nullable(),
  teacherFullName: z.string().nullable(),
  checkedOutBy: z.string().uuid(),
  returnedTo: z.string().uuid().nullable(),
  academicYear: z.string(),
  loanedAt: z.string(),
  dueAt: z.string(),
  /** When the loan was closed: the book came back or, if `lostAt` is set, was given up as lost. */
  returnedAt: z.string().nullable(),
  lostAt: z.string().nullable(),
  renewalCount: z.number().int().min(0),
  status: z.enum(COMPUTED_LOAN_STATUSES),
  isOverdue: z.boolean(),
  overdueDays: z.number().int().min(0),
});

export type LoanDetailDto = z.infer<typeof loanDetailDtoSchema>;

/** Loan as shown at the desk. Fields about people are left out for a student assistant. */
export const deskLoanDtoSchema = loanDetailDtoSchema.partial({
  studentId: true,
  studentFullName: true,
  studentSchoolNumber: true,
  studentGrade: true,
  studentSection: true,
  teacherUserId: true,
  teacherFullName: true,
  checkedOutBy: true,
  returnedTo: true,
});

export type DeskLoanDto = z.infer<typeof deskLoanDtoSchema>;

export const circulationCopySummaryDtoSchema = z.object({
  id: z.string().uuid(),
  schoolMaterialId: z.string().uuid(),
  unitId: z.string().uuid(),
  assetNumber: z.string(),
  loanStatus: z.enum(COPY_LOAN_STATUSES),
  condition: z.enum(COPY_CONDITIONS),
  shelfLocation: copyShelfLocationRefSchema.nullable().optional(),
  updatedAt: z.string(),
});

export type CirculationCopySummaryDto = z.infer<
  typeof circulationCopySummaryDtoSchema
>;

export const reservationDtoSchema = z.object({
  id: z.string().uuid(),
  schoolMaterialId: z.string().uuid(),
  materialTitle: z.string(),
  materialAuthor: z.string().nullable(),
  materialIsbn: z.string().nullable(),
  studentId: z.string().uuid(),
  studentFullName: z.string(),
  studentSchoolNumber: z.string(),
  assignedCopyId: z.string().uuid().nullable(),
  assignedCopyAssetNumber: z.string().nullable(),
  queuePosition: z.number().int().min(1),
  status: z.enum(RESERVATION_STATUSES),
  expiresAt: z.string().nullable(),
  createdAt: z.string(),
});

export type ReservationDto = z.infer<typeof reservationDtoSchema>;

export const checkoutResponseSchema = z.object({
  loan: deskLoanDtoSchema,
  fulfilledReservationId: z.string().uuid().nullable(),
});

export type CheckoutResponse = z.infer<typeof checkoutResponseSchema>;

export const returnResponseSchema = z.object({
  loan: deskLoanDtoSchema,
  copy: circulationCopySummaryDtoSchema,
  promotedReservation: reservationDtoSchema.nullable(),
});

export type ReturnResponse = z.infer<typeof returnResponseSchema>;

export const renewLoanResponseSchema = z.object({
  loan: loanDetailDtoSchema,
});

export type RenewLoanResponse = z.infer<typeof renewLoanResponseSchema>;

export const closeLoanAsLostResponseSchema = z.object({
  loan: loanDetailDtoSchema,
  copy: circulationCopySummaryDtoSchema,
});

export type CloseLoanAsLostResponse = z.infer<
  typeof closeLoanAsLostResponseSchema
>;

/** The username tells teachers of the same name apart. */
export const teacherSummaryDtoSchema = z.object({
  userId: z.string().uuid(),
  fullName: z.string(),
  username: z.string(),
});

export type TeacherSummaryDto = z.infer<typeof teacherSummaryDtoSchema>;

export const paginatedTeachersResponseSchema = z.object({
  items: z.array(teacherSummaryDtoSchema),
  meta: paginatedMetaSchema,
});

export type PaginatedTeachersResponse = z.infer<
  typeof paginatedTeachersResponseSchema
>;

export const paginatedLoansResponseSchema = z.object({
  items: z.array(loanDetailDtoSchema),
  meta: paginatedMetaSchema,
});

export type PaginatedLoansResponse = z.infer<
  typeof paginatedLoansResponseSchema
>;

export const createReservationResponseSchema = z.object({
  reservation: reservationDtoSchema,
});

export type CreateReservationResponse = z.infer<
  typeof createReservationResponseSchema
>;

export const cancelReservationResponseSchema = z.object({
  reservation: reservationDtoSchema,
  promotedReservation: reservationDtoSchema.nullable(),
});

export type CancelReservationResponse = z.infer<
  typeof cancelReservationResponseSchema
>;

export const paginatedReservationsResponseSchema = z.object({
  items: z.array(reservationDtoSchema),
  meta: paginatedMetaSchema,
});

export type PaginatedReservationsResponse = z.infer<
  typeof paginatedReservationsResponseSchema
>;
