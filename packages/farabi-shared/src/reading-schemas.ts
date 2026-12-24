import { z } from "zod";
import { computeIsbn10CheckDigit, isbn10ToIsbn13 } from "./barcode";
import { MATERIAL_TYPES } from "./constants";
import { materialCoverResponseSchema } from "./cover-schemas";
import { MAX_PUBLICATION_YEAR } from "./inventory-schemas";

export const READING_SHELVES = [
  "want_to_read",
  "currently_reading",
  "read",
  "dnf",
] as const;

export const readingShelfSchema = z.enum(READING_SHELVES, {
  error: "Geçersiz raf seçimi.",
});

export type ReadingShelf = z.infer<typeof readingShelfSchema>;

export const READING_SHELF_LABELS_TR: Record<ReadingShelf, string> = {
  want_to_read: "Okumak İstediklerim",
  currently_reading: "Şu An Okuyorum",
  read: "Bitirdiklerim",
  dnf: "Yarım Bıraktıklarım",
} as const;

export const READING_SHELF_ACTION_LABELS_TR: Record<ReadingShelf, string> = {
  want_to_read: "Okumak İstiyorum",
  currently_reading: "Şu An Okuyorum",
  read: "Bitirdim",
  dnf: "Yarım Bıraktım",
} as const;

export const READING_JOURNAL_TYPES = ["note", "quote"] as const;

export const readingJournalTypeSchema = z.enum(READING_JOURNAL_TYPES, {
  error: "Geçersiz günlük notu türü.",
});

export type ReadingJournalType = z.infer<typeof readingJournalTypeSchema>;

export const READING_JOURNAL_TYPE_LABELS_TR: Record<ReadingJournalType, string> =
  {
    note: "Not",
    quote: "Alıntı",
  } as const;

/**
 * Pure helper computing reading progress percentage clamped to 0..100.
 * Returns null if totalPages is null/undefined/<=0 or not finite.
 */
export function computeReadingProgressPercent(
  currentPage: number,
  totalPages: number | null | undefined,
): number | null {
  if (
    totalPages === null ||
    totalPages === undefined ||
    !Number.isFinite(totalPages) ||
    totalPages <= 0
  ) {
    return null;
  }
  const safeCurrent = Number.isFinite(currentPage) ? currentPage : 0;
  const raw = Math.round((safeCurrent / totalPages) * 100);
  if (!Number.isFinite(raw)) {
    return 0;
  }
  return Math.max(0, Math.min(100, raw));
}

export const readingEntryDtoSchema = z.object({
  id: z.string().uuid(),
  schoolMaterialId: z.string().uuid().nullable(),
  title: z.string(),
  author: z.string().nullable(),
  isbn: z.string().nullable(),
  /** A personal book whose ISBN is correct, but was found neither in the school nor online. */
  isbnUnverified: z.boolean(),
  publisher: z.string().nullable(),
  publishedYear: z.number().int().nullable(),
  deweyCode: z.string().nullable(),
  materialType: z.enum(MATERIAL_TYPES).nullable(),
  ...materialCoverResponseSchema.shape,
  isCustom: z.boolean(),
  shelf: readingShelfSchema,
  currentPage: z.number().int().min(0).max(20000),
  totalPages: z.number().int().min(1).max(20000).nullable(),
  effectiveTotalPages: z.number().int().min(1).max(20000).nullable(),
  progressPercent: z.number().int().min(0).max(100).nullable(),
  rating: z.number().int().min(1).max(5).nullable(),
  journalCount: z.number().int().min(0),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type ReadingEntryDto = z.infer<typeof readingEntryDtoSchema>;

export const readingEntriesListResponseSchema = z.object({
  items: z.array(readingEntryDtoSchema),
  shelfCounts: z.object({
    currentlyReading: z.number().int().min(0),
    wantToRead: z.number().int().min(0),
    read: z.number().int().min(0),
    dnf: z.number().int().min(0),
  }),
});

export type ReadingEntriesListResponse = z.infer<
  typeof readingEntriesListResponseSchema
>;

export const ISBN_REQUIRED_MESSAGE =
  "ISBN zorunludur. Kitabın arka kapağındaki 10 veya 13 haneli numarayı gir ya da barkodunu tara.";
export const ISBN_INVALID_MESSAGE =
  "Geçersiz ISBN. Numarayı kontrol et: 10 haneli ya da 978/979 ile başlayan 13 haneli olmalıdır.";

/** Where the book is from. Kept with the student's own entry only. */
const customEditionFields = {
  customPublisher: z
    .string({ error: "Yayınevi metin olmalıdır." })
    .trim()
    .max(255, "Yayınevi en fazla 255 karakter olabilir.")
    .nullable()
    .optional(),
  customPublishedYear: z
    .number({ error: "Basım yılı geçerli bir tam sayı olmalıdır." })
    .int("Basım yılı tam sayı olmalıdır.")
    .min(1450, "Basım yılı 1450 veya sonrasında olmalıdır.")
    .max(MAX_PUBLICATION_YEAR, `Basım yılı en fazla ${MAX_PUBLICATION_YEAR} olabilir.`)
    .nullable()
    .optional(),
};

export const createReadingEntryInputSchema = z
  .object({
    schoolMaterialId: z
      .string({ error: "Materyal kimliği geçersiz." })
      .uuid("Geçersiz materyal kimliği.")
      .optional(),
    customTitle: z
      .string({ error: "Kitap başlığı metin olmalıdır." })
      .trim()
      .min(1, "Kitap başlığı boş olamaz.")
      .max(240, "Kitap başlığı en fazla 240 karakter olabilir.")
      .optional(),
    customAuthor: z
      .string({ error: "Yazar adı metin olmalıdır." })
      .trim()
      .max(160, "Yazar adı en fazla 160 karakter olabilir.")
      .nullable()
      .optional(),
    customIsbn: z
      .string({ error: "ISBN metin olmalıdır." })
      .trim()
      .max(20, "ISBN en fazla 20 karakter olabilir.")
      .nullable()
      .optional(),
    ...customEditionFields,
    shelf: readingShelfSchema.default("want_to_read"),
    currentPage: z
      .number({ error: "Mevcut sayfa geçerli bir tam sayı olmalıdır." })
      .int("Mevcut sayfa tam sayı olmalıdır.")
      .min(0, "Mevcut sayfa 0'dan küçük olamaz.")
      .max(20000, "Mevcut sayfa en fazla 20000 olabilir.")
      .optional(),
    totalPages: z
      .number({ error: "Toplam sayfa geçerli bir tam sayı olmalıdır." })
      .int("Toplam sayfa tam sayı olmalıdır.")
      .min(1, "Toplam sayfa en az 1 olmalıdır.")
      .max(20000, "Toplam sayfa en fazla 20000 olabilir.")
      .nullable()
      .optional(),
    rating: z
      .number({ error: "Puan 1 ile 5 arasında bir tam sayı olmalıdır." })
      .int("Puan tam sayı olmalıdır.")
      .min(1, "Puan en az 1 olmalıdır.")
      .max(5, "Puan en fazla 5 olabilir.")
      .nullable()
      .optional(),
  })
  .refine(
    (data) =>
      Boolean(data.schoolMaterialId) ||
      Boolean(data.customTitle && data.customTitle.trim().length > 0),
    {
      message: "Kütüphane kitabı seçin veya kitap başlığı girin.",
      path: ["customTitle"],
    },
  )
  .refine((data) => Boolean(data.schoolMaterialId) || Boolean(data.customIsbn), {
    message: ISBN_REQUIRED_MESSAGE,
    path: ["customIsbn"],
  })
  .refine((data) => !data.customIsbn || toIsbn13(data.customIsbn) !== null, {
    message: ISBN_INVALID_MESSAGE,
    path: ["customIsbn"],
  })
  .refine(
    (data) =>
      data.totalPages === undefined ||
      data.totalPages === null ||
      data.currentPage === undefined ||
      data.currentPage <= data.totalPages,
    {
      message: "Mevcut sayfa, toplam sayfa sayısından büyük olamaz.",
      path: ["currentPage"],
    },
  )
  .transform((data) => ({
    ...data,
    customIsbn: data.customIsbn ? toIsbn13(data.customIsbn) : null,
  }));

export type CreateReadingEntryInput = z.input<
  typeof createReadingEntryInputSchema
>;
export type CreateReadingEntryParsed = z.infer<
  typeof createReadingEntryInputSchema
>;

export const updateReadingEntryInputSchema = z
  .object({
    customTitle: z
      .string({ error: "Kitap başlığı metin olmalıdır." })
      .trim()
      .min(1, "Kitap başlığı boş olamaz.")
      .max(240, "Kitap başlığı en fazla 240 karakter olabilir.")
      .optional(),
    customAuthor: z
      .string({ error: "Yazar adı metin olmalıdır." })
      .trim()
      .max(160, "Yazar adı en fazla 160 karakter olabilir.")
      .nullable()
      .optional(),
    customIsbn: z
      .string({ error: "ISBN metin olmalıdır." })
      .trim()
      .max(20, "ISBN en fazla 20 karakter olabilir.")
      .nullable()
      .optional(),
    ...customEditionFields,
    shelf: readingShelfSchema.optional(),
    currentPage: z
      .number({ error: "Mevcut sayfa geçerli bir tam sayı olmalıdır." })
      .int("Mevcut sayfa tam sayı olmalıdır.")
      .min(0, "Mevcut sayfa 0'dan küçük olamaz.")
      .max(20000, "Mevcut sayfa en fazla 20000 olabilir.")
      .optional(),
    totalPages: z
      .number({ error: "Toplam sayfa geçerli bir tam sayı olmalıdır." })
      .int("Toplam sayfa tam sayı olmalıdır.")
      .min(1, "Toplam sayfa en az 1 olmalıdır.")
      .max(20000, "Toplam sayfa en fazla 20000 olabilir.")
      .nullable()
      .optional(),
    rating: z
      .number({ error: "Puan 1 ile 5 arasında bir tam sayı olmalıdır." })
      .int("Puan tam sayı olmalıdır.")
      .min(1, "Puan en az 1 olmalıdır.")
      .max(5, "Puan en fazla 5 olabilir.")
      .nullable()
      .optional(),
  })
  .refine((data) => !data.customIsbn || toIsbn13(data.customIsbn) !== null, {
    message: ISBN_INVALID_MESSAGE,
    path: ["customIsbn"],
  })
  .refine(
    (data) =>
      data.customTitle !== undefined ||
      data.customAuthor !== undefined ||
      data.customIsbn !== undefined ||
      data.customPublisher !== undefined ||
      data.customPublishedYear !== undefined ||
      data.shelf !== undefined ||
      data.currentPage !== undefined ||
      data.totalPages !== undefined ||
      data.rating !== undefined,
    { message: "Güncellenecek en az bir alan belirtilmelidir." },
  )
  .transform((data) => ({
    ...data,
    ...(data.customIsbn === undefined
      ? {}
      : { customIsbn: data.customIsbn ? toIsbn13(data.customIsbn) : null }),
  }));

export type UpdateReadingEntryInput = z.infer<
  typeof updateReadingEntryInputSchema
>;

export const readingJournalDtoSchema = z.object({
  id: z.string().uuid(),
  readingEntryId: z.string().uuid(),
  entryType: readingJournalTypeSchema,
  pageNumber: z.number().int().min(1).max(20000).nullable(),
  content: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type ReadingJournalDto = z.infer<typeof readingJournalDtoSchema>;

export const readingJournalsListResponseSchema = z.object({
  items: z.array(readingJournalDtoSchema),
});

export type ReadingJournalsListResponse = z.infer<
  typeof readingJournalsListResponseSchema
>;

export const createReadingJournalInputSchema = z.object({
  entryType: readingJournalTypeSchema.default("note"),
  pageNumber: z
    .number({ error: "Sayfa numarası geçerli bir tam sayı olmalıdır." })
    .int("Sayfa numarası tam sayı olmalıdır.")
    .min(1, "Sayfa numarası en az 1 olmalıdır.")
    .max(20000, "Sayfa numarası en fazla 20000 olabilir.")
    .nullable()
    .optional(),
  content: z
    .string({ error: "Not içeriği zorunludur." })
    .trim()
    .min(1, "Not veya alıntı metni boş olamaz.")
    .max(1500, "Not veya alıntı en fazla 1500 karakter olabilir."),
});

export type CreateReadingJournalInput = z.input<
  typeof createReadingJournalInputSchema
>;
export type CreateReadingJournalParsed = z.infer<
  typeof createReadingJournalInputSchema
>;

export const readingGoalDtoSchema = z.object({
  goalYear: z.number().int().min(2020).max(2100),
  targetBooks: z.number().int().min(1).max(500),
  completedBooksThisYear: z.number().int().min(0),
  progressPercent: z.number().int().min(0).max(100),
  updatedAt: z.string(),
});

export type ReadingGoalDto = z.infer<typeof readingGoalDtoSchema>;

export const upsertReadingGoalInputSchema = z.object({
  targetBooks: z
    .number({ error: "Hedef kitap sayısı tam sayı olmalıdır." })
    .int("Hedef kitap sayısı tam sayı olmalıdır.")
    .min(1, "Hedef en az 1 kitap olmalıdır.")
    .max(500, "Hedef en fazla 500 kitap olabilir."),
});

export type UpsertReadingGoalInput = z.infer<
  typeof upsertReadingGoalInputSchema
>;

export const recentlyReturnedPromptDtoSchema = z.object({
  schoolMaterialId: z.string().uuid(),
  title: z.string(),
  author: z.string().nullable(),
  deweyCode: z.string().nullable(),
  materialType: z.enum(MATERIAL_TYPES),
  pageCount: z.number().int().min(1).max(20000).nullable(),
  returnedAt: z.string(),
});

export type RecentlyReturnedPromptDto = z.infer<
  typeof recentlyReturnedPromptDtoSchema
>;

export const readingDashboardDtoSchema = z.object({
  year: z.number().int().min(2020).max(2100),
  currentlyReading: z.array(readingEntryDtoSchema),
  statsThisMonth: z.object({
    booksFinished: z.number().int().min(0),
    pagesRead: z.number().int().min(0),
  }),
  statsAllTime: z.object({
    totalBooksRead: z.number().int().min(0),
    totalPagesRead: z.number().int().min(0),
    totalJournalEntries: z.number().int().min(0),
    shelfCounts: z.object({
      currentlyReading: z.number().int().min(0),
      wantToRead: z.number().int().min(0),
      read: z.number().int().min(0),
      dnf: z.number().int().min(0),
    }),
  }),
  goal: readingGoalDtoSchema.nullable(),
  completedBooksThisYear: z.number().int().min(0),
  recentlyReturnedPrompts: z.array(recentlyReturnedPromptDtoSchema),
  topActiveClassThisMonth: z
    .object({
      grade: z.string(),
      section: z.string().nullable(),
      completedLoans: z.number().int().min(0),
    })
    .nullable()
    .optional(),
});

export type ReadingDashboardDto = z.infer<typeof readingDashboardDtoSchema>;

// ============================================================================
// v2.0 Phase C: Offline Discovery, Student ISBN Lookup & Opt-In Peer Social
// ============================================================================

/**
 * Normalizes an ISBN string strictly in linear O(n) time without backtracking regexes.
 * Strips spaces and hyphens, uppercases characters, and keeps only digits plus optional trailing 'X'.
 */
export function normalizeStudentIsbn(raw: string): string {
  const cleaned: string[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!.toUpperCase();
    if (ch === "-" || ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      continue;
    }
    if (ch >= "0" && ch <= "9") {
      cleaned.push(ch);
      continue;
    }
    if (ch === "X") {
      cleaned.push("X");
      continue;
    }
    return "";
  }
  const normalized = cleaned.join("");
  if (normalized.length !== 10 && normalized.length !== 13) {
    return "";
  }
  for (let i = 0; i < normalized.length - 1; i += 1) {
    const ch = normalized[i]!;
    if (ch < "0" || ch > "9") {
      return "";
    }
  }
  const last = normalized[normalized.length - 1]!;
  if (normalized.length === 13 && (last < "0" || last > "9")) {
    return "";
  }
  return normalized;
}

/**
 * Validates ISBN-10 (mod-11, trailing X allowed) and ISBN-13 (mod-10, 978 or 979) checksums
 * strictly in linear O(n) time without backtracking regexes.
 */
export function isValidIsbnChecksum(raw: string): boolean {
  const normalized = normalizeStudentIsbn(raw);
  if (normalized.length === 10) {
    let sum = 0;
    for (let i = 0; i < 10; i += 1) {
      const ch = normalized[i]!;
      const value = i === 9 && ch === "X" ? 10 : ch.charCodeAt(0) - 48;
      if (value < 0 || value > 10) {
        return false;
      }
      sum += (10 - i) * value;
    }
    return sum % 11 === 0;
  }
  // Other 13-digit barcodes have the same checksum, but belong to groceries and magazines.
  if (
    normalized.length === 13 &&
    (normalized.startsWith("978") || normalized.startsWith("979"))
  ) {
    let sum = 0;
    for (let i = 0; i < 13; i += 1) {
      const value = normalized.charCodeAt(i) - 48;
      if (value < 0 || value > 9) {
        return false;
      }
      sum += i % 2 === 0 ? value : value * 3;
    }
    return sum % 10 === 0;
  }
  return false;
}

/** The ISBN-13 form of a valid ISBN-10 or ISBN-13, with or without hyphens; otherwise null. */
export function toIsbn13(raw: string): string | null {
  if (!isValidIsbnChecksum(raw)) {
    return null;
  }
  const normalized = normalizeStudentIsbn(raw);
  return normalized.length === 13 ? normalized : isbn10ToIsbn13(normalized);
}

/** The older ISBN-10 form of a valid ISBN-13. Numbers that start with 979 have none. */
export function isbn13ToIsbn10(isbn13: string): string | null {
  if (!isbn13.startsWith("978")) {
    return null;
  }
  const digits = isbn13.slice(3, 12);
  return `${digits}${computeIsbn10CheckDigit(digits)}`;
}

export const discoverBookItemSchema = z.object({
  materialId: z.string().uuid(),
  title: z.string(),
  author: z.string().nullable(),
  deweyCode: z.string().nullable(),
  materialType: z.enum(MATERIAL_TYPES),
  pageCount: z.number().int().min(1).max(20000).nullable(),
  ...materialCoverResponseSchema.shape,
  availableCopies: z.number().int().min(0),
  totalCopies: z.number().int().min(0),
  reasonLabel: z.string(),
  activityCount: z.number().int().min(0).optional(),
});

export type DiscoverBookItemDto = z.infer<typeof discoverBookItemSchema>;

export const readingDiscoverDtoSchema = z.object({
  personalized: z.array(discoverBookItemSchema),
  popularInSchool: z.array(discoverBookItemSchema),
  recentlyAdded: z.array(discoverBookItemSchema),
});

export type ReadingDiscoverDto = z.infer<typeof readingDiscoverDtoSchema>;

export const studentIsbnMatchedMaterialSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  author: z.string().nullable(),
  deweyCode: z.string().nullable(),
  materialType: z.enum(MATERIAL_TYPES),
  pageCount: z.number().int().min(1).max(20000).nullable(),
  ...materialCoverResponseSchema.shape,
  availableCopies: z.number().int().min(0),
  totalCopies: z.number().int().min(0),
});

export type StudentIsbnMatchedMaterialDto = z.infer<
  typeof studentIsbnMatchedMaterialSchema
>;

export const isbnLookupRequestSchema = z.object({
  isbn: z
    .string({ error: ISBN_REQUIRED_MESSAGE })
    .trim()
    .min(1, ISBN_REQUIRED_MESSAGE)
    .max(32, ISBN_INVALID_MESSAGE)
    .transform((raw, ctx) => {
      const isbn13 = toIsbn13(raw);
      if (!isbn13) {
        ctx.addIssue({ code: "custom", message: ISBN_INVALID_MESSAGE });
        return z.NEVER;
      }
      return isbn13;
    }),
});

export const BOOK_METADATA_SOURCES = [
  "school_catalog",
  "google_books",
  "open_library",
] as const;

export type BookMetadataSource = (typeof BOOK_METADATA_SOURCES)[number];

export const isbnLookupResponseSchema = z.object({
  /** Always the ISBN-13 form. */
  isbn: z.string(),
  found: z.boolean(),
  source: z.enum(BOOK_METADATA_SOURCES).nullable(),
  title: z.string().nullable(),
  author: z.string().nullable(),
  publisher: z.string().nullable(),
  publishedYear: z.number().int().nullable(),
  pageCount: z.number().int().min(1).max(20000).nullable(),
  coverAvailable: z.boolean(),
  /** Nobody knows the book, or the server could not reach the online sources. */
  offlineOrNotFound: z.boolean(),
  /** Set when the student's own school has the book. */
  matchedMaterial: studentIsbnMatchedMaterialSchema.nullable(),
});

export type IsbnLookupResponse = z.infer<typeof isbnLookupResponseSchema>;

export const socialStatusDtoSchema = z.object({
  schoolSocialEnabled: z.boolean(),
  socialOptIn: z.boolean(),
  followingCount: z.number().int().min(0),
  followerCount: z.number().int().min(0),
});

export type SocialStatusDto = z.infer<typeof socialStatusDtoSchema>;

export const socialOptInInputSchema = z.object({
  socialOptIn: z.boolean({
    error: "Katılım tercihi mantıksal değer olmalıdır.",
  }),
});

export type SocialOptInInput = z.infer<typeof socialOptInInputSchema>;

// KVKK: strictly NO schoolNumber, card code, email, or phone
export const socialPeerDtoSchema = z.object({
  userId: z.string().uuid(),
  displayName: z.string(),
  grade: z.string().nullable(),
  section: z.string().nullable(),
  booksReadThisYear: z.number().int().min(0),
  isFollowing: z.boolean(),
});

export type SocialPeerDto = z.infer<typeof socialPeerDtoSchema>;

export const socialPeersResponseSchema = z.object({
  items: z.array(socialPeerDtoSchema),
});

export type SocialPeersResponse = z.infer<typeof socialPeersResponseSchema>;

export const SOCIAL_FEED_EVENT_TYPES = [
  "FINISHED_BOOK",
  "STARTED_BOOK",
  "REACHED_GOAL",
] as const;

export const socialFeedEventTypeSchema = z.enum(SOCIAL_FEED_EVENT_TYPES);
export type SocialFeedEventType = z.infer<typeof socialFeedEventTypeSchema>;

export const socialFeedScopeSchema = z.enum(["following", "class"]);
export type SocialFeedScope = z.infer<typeof socialFeedScopeSchema>;

// Strictly structured reading milestones — zero free text, comments, or reading_journals
export const socialFeedEventDtoSchema = z.object({
  id: z.string(),
  eventType: socialFeedEventTypeSchema,
  actorUserId: z.string().uuid(),
  actorDisplayName: z.string(),
  actorGrade: z.string().nullable(),
  actorSection: z.string().nullable(),
  materialId: z.string().uuid().nullable(),
  bookTitle: z.string().nullable(),
  bookAuthor: z.string().nullable(),
  deweyCode: z.string().nullable(),
  rating: z.number().int().min(1).max(5).nullable(),
  goalYear: z.number().int().min(2020).max(2100).nullable(),
  goalTarget: z.number().int().min(1).max(500).nullable(),
  occurredAt: z.string(),
});

export type SocialFeedEventDto = z.infer<typeof socialFeedEventDtoSchema>;

export const socialFeedResponseSchema = z.object({
  scope: socialFeedScopeSchema,
  items: z.array(socialFeedEventDtoSchema),
});

export type SocialFeedResponse = z.infer<typeof socialFeedResponseSchema>;

