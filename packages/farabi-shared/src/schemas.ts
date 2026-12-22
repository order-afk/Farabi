import { z } from "zod";
import { MEB_DEFAULT_SETTINGS } from "./constants";
import { isbn10ToIsbn13, isValidAssetCode, isValidEan13 } from "./barcode";

export const MAX_TEACHER_LOANS_LIMIT = 100;

/** How many books a teacher may have at once. */
export const maxTeacherLoansSchema = z
  .number({ error: "Öğretmen ödünç limiti sayı olmalıdır." })
  .int("Öğretmen ödünç limiti tam sayı olmalıdır.")
  .min(1, "Öğretmen ödünç limiti en az 1 olmalıdır.")
  .max(
    MAX_TEACHER_LOANS_LIMIT,
    `Öğretmen ödünç limiti en fazla ${MAX_TEACHER_LOANS_LIMIT} olabilir.`,
  );

export const schoolSettingsSchema = z.object({
  loanDays: z
    .number()
    .int("Ödünç süresi tam sayı olmalıdır.")
    .min(1, "Ödünç süresi en az 1 gün olmalıdır.")
    .max(365, "Ödünç süresi en fazla 365 gün olabilir.")
    .default(MEB_DEFAULT_SETTINGS.loanDays),
  maxStudentLoans: z
    .number()
    .int("Öğrenci ödünç limiti tam sayı olmalıdır.")
    .min(1, "Öğrenci ödünç limiti en az 1 olmalıdır.")
    .max(50, "Öğrenci ödünç limiti en fazla 50 olabilir.")
    .default(MEB_DEFAULT_SETTINGS.maxStudentLoans),
  maxTeacherLoans: maxTeacherLoansSchema.default(
    MEB_DEFAULT_SETTINGS.maxTeacherLoans,
  ),
  maxRenewals: z
    .number()
    .int("Uzatma hakkı tam sayı olmalıdır.")
    .min(0, "Uzatma hakkı negatif olamaz.")
    .max(10, "Uzatma hakkı en fazla 10 olabilir.")
    .default(MEB_DEFAULT_SETTINGS.maxRenewals),
  reservationHoldHours: z
    .number()
    .int("Rezervasyon bekleme süresi tam sayı olmalıdır.")
    .min(1, "Rezervasyon bekleme süresi en az 1 saat olmalıdır.")
    .max(336, "Rezervasyon bekleme süresi en fazla 336 saat olabilir.")
    .default(MEB_DEFAULT_SETTINGS.reservationHoldHours),
  maxExcelImportRows: z
    .number()
    .int("Maksimum Excel satır sayısı tam sayı olmalıdır.")
    .min(1, "Maksimum Excel satır sayısı en az 1 olmalıdır.")
    .max(
      MEB_DEFAULT_SETTINGS.maxExcelImportRows,
      `Excel aktarımı en fazla ${MEB_DEFAULT_SETTINGS.maxExcelImportRows} satır içerebilir.`,
    )
    .default(MEB_DEFAULT_SETTINGS.maxExcelImportRows),
  defaultAssetPrefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(
      /^[A-Z0-9]{2,10}$/,
      "Varsayılan demirbaş öneki 2-10 karakterli harf veya rakam olmalıdır.",
    )
    .default(MEB_DEFAULT_SETTINGS.defaultAssetPrefix),
});

export type SchoolSettings = z.infer<typeof schoolSettingsSchema>;

function coercePositiveIntParam(value: unknown): unknown {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value === "number") {
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") {
      return Number.NaN;
    }
    return Number(trimmed);
  }
  return Number.NaN;
}

export const paginationQuerySchema = z.object({
  page: z.preprocess(
    coercePositiveIntParam,
    z
      .number({ error: "Sayfa numarası geçerli bir sayı olmalıdır." })
      .int("Sayfa numarası tam sayı olmalıdır.")
      .min(1, "Sayfa numarası en az 1 olmalıdır.")
      .default(1),
  ),
  limit: z.preprocess(
    coercePositiveIntParam,
    z
      .number({ error: "Sayfa boyutu geçerli bir sayı olmalıdır." })
      .int("Sayfa boyutu tam sayı olmalıdır.")
      .min(1, "Sayfa boyutu en az 1 olmalıdır.")
      .max(100, "Sayfa boyutu en fazla 100 olabilir.")
      .default(25),
  ),
});

export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export const apiErrorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});

export type ApiErrorEnvelope = z.infer<typeof apiErrorEnvelopeSchema>;

export const barcodeScanInputSchema = z.object({
  code: z
    .string({ error: "Barkod alanı zorunludur." })
    .trim()
    .min(1, "Barkod alanı boş olamaz.")
    .max(256, "Barkod uzunluğu en fazla 256 karakter olabilir."),
});

export type BarcodeScanInput = z.infer<typeof barcodeScanInputSchema>;

function normalizeNullishToUndefined(value: unknown): unknown {
  return value === null || value === undefined ? undefined : value;
}

function normalizeMebIsbn(raw: string): string | null {
  const compact = raw.replace(/[\s-]+/g, "").toUpperCase();
  if (/^(?:978|979)\d{10}$/.test(compact) && isValidEan13(compact)) {
    return compact;
  }
  if (/^\d{9}[\dX]$/.test(compact)) {
    return isbn10ToIsbn13(compact);
  }
  return null;
}

const MAX_PUBLICATION_YEAR = new Date().getFullYear() + 1;

/**
 * Validates a single row from the official 6-column MEB library Excel template:
 * ISBN | Demirbaş | Basım yılı | Başlık | Basım sayısı | Yayınevi
 */
export const mebExcelRowSchema = z.object({
  ISBN: z
    .preprocess(
      normalizeNullishToUndefined,
      z
        .string({
          error:
            "ISBN sütunu sayı olarak değil Metin (Text) biçiminde olmalıdır; baştaki sıfırların silinmemesi için sütunu Metin yapın.",
        })
        .optional(),
    )
    .transform((val, ctx) => {
      if (val === undefined) {
        return undefined;
      }
      const trimmed = val.trim();
      if (trimmed.length === 0) {
        return undefined;
      }
      const normalized = normalizeMebIsbn(trimmed);
      if (normalized === null) {
        ctx.addIssue({
          code: "custom",
          message: "Geçersiz ISBN-13 veya ISBN-10 kontrol basamağı.",
        });
        return z.NEVER;
      }
      return normalized;
    }),
  Demirbaş: z
    .preprocess(
      normalizeNullishToUndefined,
      z
        .string({
          error:
            "Demirbaş sütunu sayı olarak değil Metin (Text) biçiminde olmalıdır; baştaki sıfırların silinmemesi için sütunu Metin yapın.",
        })
        .optional(),
    )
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
  "Basım yılı": z.preprocess(
    coercePositiveIntParam,
    z
      .number({ error: "Basım yılı geçerli bir yıl olmalıdır." })
      .int("Basım yılı tam sayı olmalıdır.")
      .min(1500, "Basım yılı 1500 veya sonrasında olmalıdır.")
      .max(
        MAX_PUBLICATION_YEAR,
        `Basım yılı en fazla ${MAX_PUBLICATION_YEAR} olabilir.`,
      ),
  ),
  Başlık: z
    .string({ error: "Kitap başlığı zorunludur." })
    .trim()
    .min(1, "Kitap başlığı boş olamaz.")
    .max(500, "Kitap başlığı en fazla 500 karakter olabilir."),
  "Basım sayısı": z.preprocess(
    coercePositiveIntParam,
    z
      .number({ error: "Basım sayısı geçerli bir tam sayı olmalıdır." })
      .int("Basım sayısı tam sayı olmalıdır.")
      .min(1, "Basım sayısı en az 1 olmalıdır.")
      .max(1000, "Basım sayısı en fazla 1000 olabilir."),
  ),
  Yayınevi: z
    .string({ error: "Yayınevi alanı zorunludur." })
    .trim()
    .min(1, "Yayınevi alanı boş olamaz.")
    .max(255, "Yayınevi alanı en fazla 255 karakter olabilir."),
});

export type MebExcelRow = z.infer<typeof mebExcelRowSchema>;
