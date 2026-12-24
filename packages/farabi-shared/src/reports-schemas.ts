import { z } from "zod";
import { MEB_DEFAULT_SETTINGS, USER_ROLES } from "./constants";
import { maxTeacherLoansSchema } from "./schemas";

export const REPORTS_PERIODS = ["30d", "90d", "180d", "365d", "all"] as const;
export type ReportsPeriod = (typeof REPORTS_PERIODS)[number];

export const REPORTS_PERIOD_LABELS_TR: Readonly<Record<ReportsPeriod, string>> =
  {
    "30d": "Son 30 Gün",
    "90d": "Son 90 Gün",
    "180d": "Son 6 Ay",
    "365d": "Son 1 Yıl",
    all: "Tümü",
  };

export const OVERDUE_REPORT_HEADERS = [
  "Okul No",
  "Ad Soyad",
  "Sınıf / Şube",
  "Eser Adı",
  "Demirbaş No",
  "Veriliş Tarihi",
  "Son Teslim Tarihi",
  "Gecikme (Gün)",
] as const;

export const CLEARANCE_REPORT_HEADERS = [
  "Okul No",
  "Ad Soyad",
  "Sınıf / Şube",
  "İlişik Durumu",
  "Aktif Kitap Sayısı",
  "Geciken Kitap Sayısı",
  "Üzerindeki Kitaplar",
] as const;

export const CLEARANCE_STATUSES = ["cleared", "pending"] as const;
export type ClearanceStatus = (typeof CLEARANCE_STATUSES)[number];

export const CLEARANCE_STATUS_LABELS_TR: Readonly<
  Record<ClearanceStatus, string>
> = {
  cleared: "İlişiksiz",
  pending: "İlişiği Kesilemez",
};

export const SCHOOL_BACKUP_SCHEMA_VERSION = "farabi.school-backup.v1" as const;

export const DEFAULT_SCHOOL_POLICY = {
  maxActiveLoans: 3,
  maxTeacherLoans: MEB_DEFAULT_SETTINGS.maxTeacherLoans,
  loanPeriodDays: 14,
  maxRenewals: 1,
  reservationHoldHours: 48,
  blockCheckoutWhenOverdue: true,
  socialFeedEnabled: true,
  kioskEnabled: true,
} as const;

export const AUDIT_ACTION_LABELS_TR: Readonly<Record<string, string>> = {
  LOGIN_SUCCESS: "Oturum Açma",
  AUTH_LOGIN: "Oturum Açıldı",
  LOGOUT: "Oturum Kapatma",
  AUTH_LOGOUT: "Oturum Kapatma",
  AUTH_REFRESH_REUSE_DETECTED: "Yetkisiz Oturum Yenileme Algılandı",
  LOAN_CHECKOUT: "Ödünç Verme",
  LOAN_RETURN: "İade Alma",
  LOAN_LOST: "Ödünç Kayıp Olarak Kapatıldı",
  LOAN_RENEW: "Süre Uzatma",
  LOAN_RENEWED: "Süre Uzatma",
  RESERVATION_CREATED: "Rezervasyon Oluşturma",
  RESERVATION_READY: "Rezervasyon Teslime Hazır",
  RESERVATION_FULFILLED: "Rezervasyon Teslim Edildi",
  RESERVATION_CANCELLED: "Rezervasyon İptali",
  RESERVATION_EXPIRED: "Rezervasyon Süresi Doldu",
  MATERIAL_CREATED: "Eser Ekleme",
  MATERIAL_UPDATED: "Eser Güncelleme",
  MATERIAL_DELETED: "Eser Arşivleme",
  COPY_CREATED: "Nüsha Ekleme",
  COPY_UPDATED: "Nüsha Güncelleme",
  COPY_DELETED: "Nüsha Arşivleme",
  UNIT_CREATED: "Birim Ekleme",
  UNIT_UPDATED: "Birim Güncelleme",
  SHELF_CREATED: "Fiziksel Raf Eklendi",
  SHELF_BATCH_CREATED: "Toplu Raf Dizisi Oluşturuldu",
  SHELF_UPDATED: "Fiziksel Raf Güncelleme",
  SHELF_BULK_ACTIVATED: "Toplu Raf Aktifleştirme",
  SHELF_BULK_DEACTIVATED: "Toplu Raf Pasife Alma",
  SHELF_BULK_UPDATED: "Toplu Raf Düzenleme",
  SHELF_BULK_DELETED: "Toplu Raf Silme",
  SHELF_STICKERS_PDF_GENERATED: "Raf QR Sticker PDF Üretildi",
  STUDENT_CREATED: "Öğrenci Kaydı",
  STUDENT_UPDATED: "Öğrenci Güncelleme",
  TEACHER_CREATED: "Öğretmen Hesabı Oluşturma",
  TEACHER_DEACTIVATED: "Öğretmen Hesabını Pasife Alma",
  TEACHER_REACTIVATED: "Öğretmen Hesabını Yeniden Etkinleştirme",
  TEACHER_PASSWORD_RESET: "Öğretmen Parola Sıfırlama",
  STUDENT_BULK_IMPORT: "Toplu Öğrenci İçe Aktarım",
  LIBRARY_CARD_ISSUED: "Kütüphane Kartı Üretimi",
  LIBRARY_CARD_REVOKED: "Kütüphane Kartı İptali",
  STUDENT_CARDS_PDF_EXPORTED: "Öğrenci Kartları PDF Dışa Aktarım",
  STUDENT_CARDS_PDF_GENERATED: "Öğrenci Kartları PDF Oluşturma",
  MEB_EXCEL_IMPORT: "MEB Excel İçe Aktarım",
  MEB_EXCEL_EXPORT: "MEB Excel Dışa Aktarım",
  LABEL_PDF_EXPORT: "Etiket PDF Dışa Aktarım",
  LABELS_PDF_GENERATED: "Etiket PDF Oluşturma",
  OVERDUE_REPORT_EXPORTED: "Gecikme Raporu (.xlsx) İndirme",
  CLEARANCE_REPORT_EXPORTED: "İlişik Kesme Raporu (.xlsx) İndirme",
  "student.password_reset": "Öğrenci Parola Sıfırlama",
  "auth.password_changed": "Parola Değişikliği",
  SCHOOL_POLICY_UPDATED: "Dolaşım Politikası Güncelleme",
  SCHOOL_BACKUP_EXPORTED: "Okul JSON Yedek Alma",
  SCHOOL_LOGO_UPDATED: "Okul Logosu Güncellendi",
  SCHOOL_LOGO_REMOVED: "Okul Logosu Kaldırıldı",
  MATERIAL_COVER_UPDATED: "Kitap Kapağı Güncellendi",
  MATERIAL_COVER_REMOVED: "Kitap Kapağı Kaldırıldı",
  COVER_BACKFILL_STARTED: "Eksik Kapakları Tamamlama Başlatıldı",
  COVER_BACKFILL_PAUSED: "Eksik Kapakları Tamamlama Duraklatıldı",
  COVER_BACKFILL_RESUMED: "Eksik Kapakları Tamamlamaya Devam Edildi",
  COVER_BACKFILL_CANCELLED: "Eksik Kapakları Tamamlama İptal Edildi",
  COVER_BACKFILL_COMPLETED: "Eksik Kapakları Tamamlama Bitti",
  MONTHLY_READERS_PDF_GENERATED: "Ayın Okurları PDF Üretildi",
};

export const reportsPeriodSchema = z
  .enum(REPORTS_PERIODS, { error: "Geçersiz rapor dönemi seçildi." })
  .default("90d");

export const reportsOverviewQuerySchema = z.object({
  period: reportsPeriodSchema.optional().default("90d"),
});

export type ReportsOverviewQuery = z.infer<typeof reportsOverviewQuerySchema>;

export const reportsSummarySchema = z.object({
  totalMaterials: z.number().int().min(0),
  totalCopies: z.number().int().min(0),
  availableCopies: z.number().int().min(0),
  loanedCopies: z.number().int().min(0),
  reservedCopies: z.number().int().min(0),
  damagedOrRepairCopies: z.number().int().min(0),
  activeStudents: z.number().int().min(0),
  activeLoans: z.number().int().min(0),
  overdueLoans: z.number().int().min(0),
  waitingReservations: z.number().int().min(0),
  readyReservations: z.number().int().min(0),
  loansInPeriod: z.number().int().min(0),
  returnsInPeriod: z.number().int().min(0),
});

export type ReportsSummary = z.infer<typeof reportsSummarySchema>;

export const reportsMonthlyTrendItemSchema = z.object({
  monthKey: z.string().regex(/^\d{4}-\d{2}$/, "Ay anahtarı YYYY-MM olmalıdır."),
  label: z.string().min(1),
  checkoutCount: z.number().int().min(0),
  returnCount: z.number().int().min(0),
});

export type ReportsMonthlyTrendItem = z.infer<
  typeof reportsMonthlyTrendItemSchema
>;

export const reportsTopMaterialItemSchema = z.object({
  schoolMaterialId: z.string().uuid(),
  title: z.string(),
  author: z.string().nullable(),
  isbn: z.string().nullable(),
  loanCount: z.number().int().min(0),
  availableCopies: z.number().int().min(0),
  totalCopies: z.number().int().min(0),
});

export type ReportsTopMaterialItem = z.infer<
  typeof reportsTopMaterialItemSchema
>;

export const reportsOverdueItemSchema = z.object({
  loanId: z.string().uuid(),
  studentId: z.string().uuid().nullable(),
  studentFullName: z.string().nullable(),
  schoolNumber: z.string().nullable(),
  grade: z.string().nullable(),
  section: z.string().nullable(),
  teacherFullName: z.string().nullable(),
  title: z.string(),
  assetNumber: z.string(),
  dueAt: z.string(),
  overdueDays: z.number().int().min(0),
});

export type ReportsOverdueItem = z.infer<typeof reportsOverdueItemSchema>;

export const reportsOverviewResponseSchema = z.object({
  period: z.enum(REPORTS_PERIODS),
  generatedAt: z.string(),
  summary: reportsSummarySchema,
  monthlyTrend: z.array(reportsMonthlyTrendItemSchema).length(6),
  topMaterials: z.array(reportsTopMaterialItemSchema).max(10),
  overdueItems: z.array(reportsOverdueItemSchema).max(50),
});

export type ReportsOverviewResponse = z.infer<
  typeof reportsOverviewResponseSchema
>;

export const schoolPolicySchema = z.object({
  maxActiveLoans: z
    .number({ error: "Maksimum aktif ödünç sayısı sayı olmalıdır." })
    .int("Maksimum aktif ödünç sayısı tam sayı olmalıdır.")
    .min(1, "Maksimum aktif ödünç sayısı en az 1 olmalıdır.")
    .max(10, "Maksimum aktif ödünç sayısı en fazla 10 olabilir."),
  maxTeacherLoans: maxTeacherLoansSchema,
  loanPeriodDays: z
    .number({ error: "Ödünç süresi sayı olmalıdır." })
    .int("Ödünç süresi tam sayı olmalıdır.")
    .min(1, "Ödünç süresi en az 1 gün olmalıdır.")
    .max(60, "Ödünç süresi en fazla 60 gün olabilir."),
  maxRenewals: z
    .number({ error: "Maksimum süre uzatma sayısı sayı olmalıdır." })
    .int("Maksimum süre uzatma sayısı tam sayı olmalıdır.")
    .min(0, "Maksimum süre uzatma sayısı en az 0 olmalıdır.")
    .max(5, "Maksimum süre uzatma sayısı en fazla 5 olabilir."),
  reservationHoldHours: z
    .number({ error: "Rezervasyon bekletme süresi sayı olmalıdır." })
    .int("Rezervasyon bekletme süresi tam sayı olmalıdır.")
    .min(12, "Rezervasyon bekletme süresi en az 12 saat olmalıdır.")
    .max(168, "Rezervasyon bekletme süresi en fazla 168 saat olabilir."),
  blockCheckoutWhenOverdue: z.boolean({
    error: "Gecikmiş kitapta ödünç engeli alanı mantıksal değer olmalıdır.",
  }),
  socialFeedEnabled: z
    .boolean({
      error: "Öğrenci okuma akışı ayarı mantıksal değer olmalıdır.",
    })
    .default(true),
  kioskEnabled: z
    .boolean({
      error: "Kiosk raf bulucu ayarı mantıksal değer olmalıdır.",
    })
    .default(true),
});

export type SchoolPolicy = z.infer<typeof schoolPolicySchema>;

export const updateSchoolPolicySchema = schoolPolicySchema
  .extend({
    socialFeedEnabled: z.boolean({
      error: "Öğrenci okuma akışı ayarı mantıksal değer olmalıdır.",
    }),
    kioskEnabled: z.boolean({
      error: "Kiosk raf bulucu ayarı mantıksal değer olmalıdır.",
    }),
  })
  .partial()
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: "Güncellenecek en az bir politika alanı belirtilmelidir.",
  });

export type UpdateSchoolPolicyInput = z.input<typeof updateSchoolPolicySchema>;
export type UpdateSchoolPolicyParsed = z.infer<typeof updateSchoolPolicySchema>;

export const schoolPolicyResponseSchema = z.object({
  schoolId: z.string().uuid(),
  schoolName: z.string(),
  schoolCode: z.string(),
  policy: schoolPolicySchema,
  updatedAt: z.string(),
});

export type SchoolPolicyResponse = z.infer<typeof schoolPolicyResponseSchema>;

export const SCHOOL_LOGO_MAX_BYTES = 128 * 1024;

export const updateSchoolLogoInputSchema = z.object({
  dataUrl: z
    .string({ error: "Logo verisi zorunludur." })
    .min(1, "Logo verisi boş olamaz.")
    .max(200_000, "Logo dosyası en fazla 128 KB olabilir."),
});

export type UpdateSchoolLogoInput = z.infer<typeof updateSchoolLogoInputSchema>;

export const schoolLogoResponseSchema = z.object({
  schoolLogoDataUrl: z.string().nullable(),
});

export type SchoolLogoResponse = z.infer<typeof schoolLogoResponseSchema>;

export const auditFeedQuerySchema = z.object({
  limit: z.coerce
    .number({ error: "Limit sayı olmalıdır." })
    .int("Limit tam sayı olmalıdır.")
    .min(1, "Limit en az 1 olmalıdır.")
    .max(50, "Limit en fazla 50 olabilir.")
    .default(20),
});

export type AuditFeedQuery = z.infer<typeof auditFeedQuerySchema>;

export const auditFeedItemDtoSchema = z.object({
  id: z.string().uuid(),
  action: z.string(),
  entityType: z.string(),
  createdAt: z.string(),
  actorName: z.string().nullable(),
  actorRole: z.enum(USER_ROLES).nullable().optional(),
  safeSummary: z.string(),
});

export type AuditFeedItemDto = z.infer<typeof auditFeedItemDtoSchema>;

export const auditFeedResponseSchema = z.object({
  items: z.array(auditFeedItemDtoSchema).max(50),
});

export type AuditFeedResponse = z.infer<typeof auditFeedResponseSchema>;

// ============================================================================
// End-of-Term Clearance Report Schemas & Helpers
// ============================================================================

/**
 * Normalizes a grade/section filter string using strictly linear O(n) logic.
 */
export function normalizeGradeSectionFilter(raw: string): string {
  let out = "";
  let prevSpace = false;
  const trimmed = raw.trim();
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!;
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      if (!prevSpace && out.length > 0) {
        out += " ";
        prevSpace = true;
      }
    } else {
      out += ch;
      prevSpace = false;
    }
  }
  return out;
}

export const clearanceReportQuerySchema = z.object({
  gradeSection: z.preprocess(
    (val) => {
      if (val === undefined || val === null) {
        return undefined;
      }
      if (typeof val === "string") {
        const normalized = normalizeGradeSectionFilter(val);
        return normalized.length === 0 ? undefined : normalized;
      }
      return val;
    },
    z
      .string({ error: "Sınıf / Şube filtresi geçerli bir metin olmalıdır." })
      .max(32, "Sınıf / Şube filtresi en fazla 32 karakter olabilir.")
      .optional(),
  ),
  onlyPending: z.preprocess(
    (val) => {
      if (val === undefined || val === null || val === "") {
        return true;
      }
      if (typeof val === "boolean") {
        return val;
      }
      if (typeof val === "string") {
        const lower = val.trim().toLowerCase();
        if (lower === "true" || lower === "1") {
          return true;
        }
        if (lower === "false" || lower === "0") {
          return false;
        }
      }
      return val;
    },
    z.boolean({
      error: "Yalnızca bekleyenler filtresi doğru/yanlış olmalıdır.",
    }),
  ),
});

export type ClearanceReportQuery = z.infer<typeof clearanceReportQuerySchema>;

export const clearanceUnreturnedBookSchema = z.object({
  loanId: z.string().uuid(),
  copyBarcode: z.string(),
  title: z.string(),
  dueAt: z.string(),
  isOverdue: z.boolean(),
  overdueDays: z.number().int().min(0),
});

export type ClearanceUnreturnedBook = z.infer<
  typeof clearanceUnreturnedBookSchema
>;

export const clearanceReportItemSchema = z.object({
  studentId: z.string().uuid(),
  schoolNumber: z.string(),
  fullName: z.string(),
  gradeSection: z.string(),
  clearanceStatus: z.enum(CLEARANCE_STATUSES),
  activeLoanCount: z.number().int().min(0),
  overdueLoanCount: z.number().int().min(0),
  unreturnedBooks: z.array(clearanceUnreturnedBookSchema),
});

export type ClearanceReportItem = z.infer<typeof clearanceReportItemSchema>;

export const clearanceReportSummarySchema = z.object({
  totalStudents: z.number().int().min(0),
  clearedStudents: z.number().int().min(0),
  pendingStudents: z.number().int().min(0),
  totalActiveLoans: z.number().int().min(0),
  totalOverdueLoans: z.number().int().min(0),
});

export type ClearanceReportSummary = z.infer<
  typeof clearanceReportSummarySchema
>;

export const clearanceReportResponseSchema = z.object({
  summary: clearanceReportSummarySchema,
  availableGradeSections: z.array(z.string()),
  items: z.array(clearanceReportItemSchema),
});

export type ClearanceReportResponse = z.infer<
  typeof clearanceReportResponseSchema
>;

export function formatClearanceStatusLabel(status: ClearanceStatus): string {
  return CLEARANCE_STATUS_LABELS_TR[status];
}

/**
 * Formats unreturned books into a single semicolon-separated summary line (linear O(n)).
 */
export function formatUnreturnedBooksSummary(
  books: ReadonlyArray<{
    copyBarcode: string;
    title: string;
    dueAtTr: string;
  }>,
): string {
  if (books.length === 0) {
    return "";
  }
  const parts: string[] = [];
  for (let i = 0; i < books.length; i += 1) {
    const book = books[i]!;
    parts.push(`${book.copyBarcode} - ${book.title} (Son Tarih: ${book.dueAtTr})`);
  }
  return parts.join("; ");
}

// ============================================================================
// Monthly Readers Report Schemas (v2.1-b)
// ============================================================================

export const TR_MONTH_FULL_LABELS = [
  "Ocak",
  "Şubat",
  "Mart",
  "Nisan",
  "Mayıs",
  "Haziran",
  "Temmuz",
  "Ağustos",
  "Eylül",
  "Ekim",
  "Kasım",
  "Aralık",
] as const;

export function isValidYearMonthKey(raw: string): boolean {
  if (raw.length !== 7 || raw[4] !== "-") {
    return false;
  }
  for (let i = 0; i < 7; i += 1) {
    if (i === 4) continue;
    const ch = raw.charCodeAt(i);
    if (ch < 48 || ch > 57) {
      return false;
    }
  }
  const year = Number(raw.slice(0, 4));
  const month = Number(raw.slice(5, 7));
  return year >= 2000 && year <= 2100 && month >= 1 && month <= 12;
}

export function formatYearMonthLabelTr(yearMonth: string): string {
  if (!isValidYearMonthKey(yearMonth)) {
    return yearMonth;
  }
  const year = yearMonth.slice(0, 4);
  const monthIndex = Number(yearMonth.slice(5, 7)) - 1;
  return `${TR_MONTH_FULL_LABELS[monthIndex] ?? ""} ${year}`.trim();
}

export const monthlyReadersQuerySchema = z.object({
  month: z
    .string({ error: "Ay parametresi metin olmalıdır." })
    .trim()
    .refine(isValidYearMonthKey, {
      message: "Ay parametresi YYYY-MM formatında olmalıdır.",
    })
    .optional(),
});

export type MonthlyReadersQuery = z.infer<typeof monthlyReadersQuerySchema>;

export const monthlyReaderStudentDtoSchema = z.object({
  rank: z.number().int().min(1),
  studentId: z.string().uuid(),
  fullName: z.string(),
  grade: z.string(),
  section: z.string(),
  schoolNumber: z.string(),
  returnedBooksCount: z.number().int().min(0),
});

export type MonthlyReaderStudentDto = z.infer<
  typeof monthlyReaderStudentDtoSchema
>;

export const monthlyReaderClassDtoSchema = z.object({
  rank: z.number().int().min(1),
  grade: z.string(),
  section: z.string(),
  returnedBooksCount: z.number().int().min(0),
  uniqueReadersCount: z.number().int().min(0),
});

export type MonthlyReaderClassDto = z.infer<typeof monthlyReaderClassDtoSchema>;

export const monthlyReadersReportDtoSchema = z.object({
  month: z.string().refine(isValidYearMonthKey),
  monthLabelTr: z.string(),
  schoolName: z.string(),
  totalReturnedBooks: z.number().int().min(0),
  activeReadersCount: z.number().int().min(0),
  topStudents: z.array(monthlyReaderStudentDtoSchema).max(10),
  topClasses: z.array(monthlyReaderClassDtoSchema).max(5),
});

export type MonthlyReadersReportDto = z.infer<
  typeof monthlyReadersReportDtoSchema
>;

/**
 * The documented backup runs on weekdays at 17:00, so Friday's is normally 72 hours old when the
 * next one starts. The rest is slack for the backup itself.
 */
export const BACKUP_STALE_AFTER_HOURS = 75;

export const backupStatusResponseSchema = z.object({
  status: z.enum(["fresh", "stale", "missing"]),
  lastBackupAt: z.string().datetime().nullable(),
  fileName: z.string().nullable(),
  ageHours: z.number().int().min(0).nullable(),
});

export type BackupStatusResponse = z.infer<typeof backupStatusResponseSchema>;
