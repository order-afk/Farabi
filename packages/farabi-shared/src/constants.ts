export const STUDENT_CARD_PREFIX = "frb_card_" as const;

export const MEB_DEFAULT_SETTINGS = {
  loanDays: 15,
  maxStudentLoans: 3,
  maxTeacherLoans: 5,
  maxRenewals: 1,
  reservationHoldHours: 48,
  maxExcelImportRows: 500,
  defaultAssetPrefix: "FRB",
} as const;

export const MEB_EXCEL_COLUMNS = [
  "ISBN",
  "Demirbaş",
  "Basım yılı",
  "Başlık",
  "Basım sayısı",
  "Yayınevi",
] as const;

export const USER_ROLES = [
  "school_admin",
  "librarian",
  "student_assistant",
  "teacher",
  "student",
] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const MATERIAL_TYPES = [
  "book",
  "reference",
  "periodical",
  "audiovisual",
  "ebook",
] as const;
export type MaterialType = (typeof MATERIAL_TYPES)[number];

export const COPY_LOAN_STATUSES = [
  "available",
  "loaned",
  "reserved",
  "lost",
  "withdrawn",
] as const;
export type CopyLoanStatus = (typeof COPY_LOAN_STATUSES)[number];

export const COPY_CONDITIONS = ["good", "damaged", "under_repair"] as const;
export type CopyCondition = (typeof COPY_CONDITIONS)[number];

export const CARD_STATUSES = ["active", "revoked"] as const;
export type CardStatus = (typeof CARD_STATUSES)[number];

export const RESERVATION_STATUSES = [
  "waiting",
  "ready",
  "fulfilled",
  "cancelled",
  "expired",
] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];

export const DAMAGE_SEVERITIES = ["minor", "moderate", "severe"] as const;
export type DamageSeverity = (typeof DAMAGE_SEVERITIES)[number];

export const LIBRARY_UNIT_TYPES = [
  "main",
  "branch",
  "archive",
  "storage",
  "classroom",
] as const;
export type LibraryUnitType = (typeof LIBRARY_UNIT_TYPES)[number];

export const INVENTORY_SESSION_STATUSES = [
  "in_progress",
  "completed",
  "cancelled",
] as const;
export type InventorySessionStatus = (typeof INVENTORY_SESSION_STATUSES)[number];

export const INVENTORY_SCAN_RESULTS = [
  "found",
  "misplaced",
  "unexpected_status",
  "unregistered",
  "duplicate",
] as const;
export type InventoryScanResult = (typeof INVENTORY_SCAN_RESULTS)[number];
