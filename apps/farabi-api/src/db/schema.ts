import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import {
  CARD_STATUSES,
  COPY_CONDITIONS,
  COPY_LOAN_STATUSES,
  DAMAGE_SEVERITIES,
  INVENTORY_SCAN_RESULTS,
  INVENTORY_SESSION_STATUSES,
  LIBRARY_UNIT_TYPES,
  MATERIAL_TYPES,
  MEB_DEFAULT_SETTINGS,
  RESERVATION_STATUSES,
  USER_ROLES,
  type CoverBackfillPauseReason,
  type CoverBackfillStatus,
  type CoverSource,
  type CoverStatus,
  type SchoolSettings,
} from "@farabi/shared";

// PostgreSQL Enums
export const userRoleEnum = pgEnum("user_role", USER_ROLES);
export const materialTypeEnum = pgEnum("material_type", MATERIAL_TYPES);
export const copyLoanStatusEnum = pgEnum("copy_loan_status", COPY_LOAN_STATUSES);
export const copyConditionEnum = pgEnum("copy_condition", COPY_CONDITIONS);
export const cardStatusEnum = pgEnum("card_status", CARD_STATUSES);
export const reservationStatusEnum = pgEnum(
  "reservation_status",
  RESERVATION_STATUSES,
);
export const damageSeverityEnum = pgEnum("damage_severity", DAMAGE_SEVERITIES);
export const libraryUnitTypeEnum = pgEnum(
  "library_unit_type",
  LIBRARY_UNIT_TYPES,
);
export const inventorySessionStatusEnum = pgEnum(
  "inventory_session_status",
  INVENTORY_SESSION_STATUSES,
);
export const inventoryScanResultEnum = pgEnum(
  "inventory_scan_result",
  INVENTORY_SCAN_RESULTS,
);

// 1. schools
export const schools = pgTable("schools", {
  id: uuid("id").defaultRandom().primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  city: text("city").notNull(),
  district: text("district").notNull(),
  settingsJson: jsonb("settings_json")
    .$type<SchoolSettings>()
    .notNull()
    .default(MEB_DEFAULT_SETTINGS),
  assetSequence: integer("asset_sequence").notNull().default(0),
  socialFeedEnabled: boolean("social_feed_enabled").notNull().default(true),
  kioskEnabled: boolean("kiosk_enabled").notNull().default(true),
  logoDataUrl: text("logo_data_url"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// 2. users
export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    username: text("username").notNull().unique(),
    email: text("email"),
    passwordHash: text("password_hash").notNull(),
    /** Set while the password is one that staff handed out; the API then allows only changing it. */
    mustChangePassword: boolean("must_change_password")
      .notNull()
      .default(false),
    fullName: text("full_name").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("users_email_lower_uidx")
      .on(sql`lower(${t.email})`)
      .where(sql`${t.email} IS NOT NULL`),
    check(
      "users_email_lower_chk",
      sql`${t.email} IS NULL OR ${t.email} = lower(${t.email})`,
    ),
  ],
);

// 3. memberships
export const memberships = pgTable(
  "memberships",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    role: userRoleEnum("role").notNull(),
    permissionsJson: jsonb("permissions_json")
      .$type<Record<string, boolean>>()
      .notNull()
      .default({}),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("memberships_school_id_user_id_unique").on(t.schoolId, t.userId),
    index("memberships_user_id_idx").on(t.userId),
  ],
);

// 4. refresh_tokens
export const refreshTokens = pgTable(
  "refresh_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    /** Set only by rotation: with the raw token it yields the successor again (see deriveSuccessorToken). */
    rotationSalt: text("rotation_salt"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("refresh_tokens_school_user_idx").on(t.schoolId, t.userId),
  ],
);

// 5. students — KVKK data minimization: strictly school roster fields only, zero national IDs
export const students = pgTable(
  "students",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    schoolNumber: text("school_number").notNull(),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    grade: text("grade").notNull(),
    section: text("section").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("students_school_id_id_unique").on(t.schoolId, t.id),
    unique("students_school_id_school_number_unique").on(
      t.schoolId,
      t.schoolNumber,
    ),
    index("students_school_id_idx").on(t.schoolId),
  ],
);

// 6. library_cards
export const libraryCards = pgTable(
  "library_cards",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    studentId: uuid("student_id").notNull(),
    cardToken: text("card_token").notNull().unique(),
    status: cardStatusEnum("status").notNull().default("active"),
    issuedAt: timestamp("issued_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by").references(() => users.id, {
      onDelete: "set null",
    }),
  },
  (t) => [
    foreignKey({
      columns: [t.schoolId, t.studentId],
      foreignColumns: [students.schoolId, students.id],
      name: "library_cards_school_student_fk",
    }).onDelete("restrict"),
    uniqueIndex("library_cards_school_student_active_uidx")
      .on(t.schoolId, t.studentId)
      .where(sql`${t.status} = 'active'`),
  ],
);

// 7. library_units
export const libraryUnits = pgTable(
  "library_units",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    unitType: libraryUnitTypeEnum("unit_type").notNull().default("main"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("library_units_school_id_id_unique").on(t.schoolId, t.id),
    unique("library_units_school_id_name_unique").on(t.schoolId, t.name),
  ],
);

// 7b. shelf_locations — D&R-style physical shelf grid codes (e.g. A1, B4, TARIH-1)
export const shelfLocations = pgTable(
  "shelf_locations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    libraryUnitId: uuid("library_unit_id").notNull(),
    code: varchar("code", { length: 24 }).notNull(),
    label: varchar("label", { length: 120 }),
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("shelf_locations_school_id_id_unique").on(t.schoolId, t.id),
    foreignKey({
      columns: [t.schoolId, t.libraryUnitId],
      foreignColumns: [libraryUnits.schoolId, libraryUnits.id],
      name: "shelf_locations_school_unit_fk",
    }).onDelete("cascade"),
    uniqueIndex("shelf_locations_school_unit_code_uidx").on(
      t.schoolId,
      t.libraryUnitId,
      t.code,
    ),
    index("shelf_locations_school_active_sort_idx").on(
      t.schoolId,
      t.isActive,
      t.sortOrder,
    ),
  ],
);

// 8. catalog_records — shared bibliographic metadata (isbn is NOT unique across editions)
export const catalogRecords = pgTable(
  "catalog_records",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    isbn: text("isbn"),
    title: text("title").notNull(),
    author: text("author"),
    publisher: text("publisher"),
    publicationYear: integer("publication_year"),
    editionNumber: integer("edition_number"),
    deweyCode: text("dewey_code"),
    materialType: materialTypeEnum("material_type").notNull().default("book"),
    language: text("language").notNull().default("tr"),
    pageCount: integer("page_count"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("catalog_records_isbn_idx").on(t.isbn),
    index("catalog_records_title_idx").on(t.title),
    index("catalog_records_dewey_code_idx").on(t.deweyCode),
    // Serves the "contains" searches of searchMatches() and of ILIKE on the ISBN.
    // farabi_search_key() and pg_trgm come from migration 0009; Drizzle cannot declare them.
    index("catalog_records_search_idx").using(
      "gin",
      sql`farabi_search_key(${t.title}) gin_trgm_ops`,
      sql`farabi_search_key(${t.author}) gin_trgm_ops`,
      sql`farabi_search_key(${t.deweyCode}) gin_trgm_ops`,
      sql`${t.isbn} gin_trgm_ops`,
    ),
    check(
      "catalog_records_page_count_range_chk",
      sql`${t.pageCount} IS NULL OR (${t.pageCount} >= 1 AND ${t.pageCount} <= 20000)`,
    ),
  ],
);

// 9. school_materials — school-scoped bibliographic holdings (Material != Copy)
export const schoolMaterials = pgTable(
  "school_materials",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    catalogRecordId: uuid("catalog_record_id")
      .notNull()
      .references(() => catalogRecords.id, { onDelete: "restrict" }),
    isLoanable: boolean("is_loanable").notNull().default(true),
    coverDataUrl: text("cover_data_url"),
    /** Changes with the image and is null without one, so lists never have to read the image. */
    coverVersion: text("cover_version").generatedAlwaysAs(
      sql`md5(cover_data_url)`,
    ),
    coverStatus: varchar("cover_status", { length: 16 })
      .$type<CoverStatus>()
      .notNull()
      .default("pending"),
    /** The site a fetched cover came from. */
    coverSource: varchar("cover_source", { length: 32 }).$type<CoverSource>(),
    /** How often the server has looked since the title was added or its data changed. */
    coverAttempts: smallint("cover_attempts").notNull().default(0),
    coverLastAttemptedAt: timestamp("cover_last_attempted_at", { withTimezone: true }),
    /** Set while the server is to look for the cover by itself, without a backfill job. */
    coverNextAttemptAt: timestamp("cover_next_attempt_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    unique("school_materials_school_id_id_unique").on(t.schoolId, t.id),
    uniqueIndex("school_materials_school_catalog_active_uidx")
      .on(t.schoolId, t.catalogRecordId)
      .where(sql`${t.deletedAt} IS NULL`),
    index("school_materials_cover_next_attempt_idx")
      .on(t.coverNextAttemptAt)
      .where(sql`${t.coverNextAttemptAt} IS NOT NULL`),
    check(
      "school_materials_cover_status_chk",
      sql`${t.coverStatus} IN ('pending', 'fetched', 'not_found', 'failed', 'manual')`,
    ),
    check(
      "school_materials_fetched_cover_chk",
      sql`${t.coverStatus} <> 'fetched' OR ${t.coverDataUrl} IS NOT NULL`,
    ),
  ],
);

// Runs of "Eksik Kapakları İnternetten Tamamla". A job goes through the titles in the order of
// their ids, so it continues where it was after a pause or a restart.
export const coverBackfillJobs = pgTable(
  "cover_backfill_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    status: varchar("status", { length: 16 })
      .$type<CoverBackfillStatus>()
      .notNull()
      .default("running"),
    pauseReason: varchar("pause_reason", { length: 16 }).$type<CoverBackfillPauseReason>(),
    /** The last title that was dealt with. */
    lastMaterialId: uuid("last_material_id"),
    total: integer("total").notNull(),
    matched: integer("matched").notNull().default(0),
    skipped: integer("skipped").notNull().default(0),
    failed: integer("failed").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("cover_backfill_jobs_school_open_uidx")
      .on(t.schoolId)
      .where(sql`${t.status} IN ('running', 'paused')`),
    index("cover_backfill_jobs_school_created_idx").on(t.schoolId, t.createdAt.desc()),
    check(
      "cover_backfill_jobs_status_chk",
      sql`${t.status} IN ('running', 'paused', 'completed', 'cancelled')`,
    ),
    check(
      "cover_backfill_jobs_pause_reason_chk",
      sql`(${t.status} = 'paused') = (${t.pauseReason} IS NOT NULL)`,
    ),
  ],
);

// 10. copies — physical book instances identified by uppercase asset_number
export const copies = pgTable(
  "copies",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    schoolMaterialId: uuid("school_material_id").notNull(),
    unitId: uuid("unit_id").notNull(),
    shelfLocationId: uuid("shelf_location_id"),
    assetNumber: text("asset_number").notNull(),
    loanStatus: copyLoanStatusEnum("loan_status").notNull().default("available"),
    condition: copyConditionEnum("condition").notNull().default("good"),
    notes: text("notes"),
    donorNote: varchar("donor_note", { length: 120 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    unique("copies_school_id_id_unique").on(t.schoolId, t.id),
    foreignKey({
      columns: [t.schoolId, t.schoolMaterialId],
      foreignColumns: [schoolMaterials.schoolId, schoolMaterials.id],
      name: "copies_school_material_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.schoolId, t.unitId],
      foreignColumns: [libraryUnits.schoolId, libraryUnits.id],
      name: "copies_school_unit_fk",
    }).onDelete("restrict"),
    // Migration 0006 narrows this to ON DELETE SET NULL (shelf_location_id), which Drizzle cannot
    // express. Without the column list PostgreSQL would also clear school_id.
    foreignKey({
      columns: [t.schoolId, t.shelfLocationId],
      foreignColumns: [shelfLocations.schoolId, shelfLocations.id],
      name: "copies_school_shelf_location_fk",
    }).onDelete("set null"),
    check(
      "copies_asset_number_upper_chk",
      sql`${t.assetNumber} = upper(${t.assetNumber})`,
    ),
    uniqueIndex("copies_school_asset_active_uidx")
      .on(t.schoolId, t.assetNumber)
      .where(sql`${t.deletedAt} IS NULL`),
    index("copies_school_material_idx").on(t.schoolId, t.schoolMaterialId),
    index("copies_school_shelf_location_idx").on(t.schoolId, t.shelfLocationId),
  ],
);

// 11. loans — circulation history operating strictly on copy_id
export const loans = pgTable(
  "loans",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    copyId: uuid("copy_id").notNull(),
    studentId: uuid("student_id"),
    /** The borrowing teacher. A loan has either this or a student. */
    borrowerUserId: uuid("borrower_user_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    checkedOutBy: uuid("checked_out_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    returnedTo: uuid("returned_to").references(() => users.id, {
      onDelete: "restrict",
    }),
    academicYear: text("academic_year").notNull(),
    loanedAt: timestamp("loaned_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    /** When the loan was closed. On its own it means the book came back; see `lostAt`. */
    returnedAt: timestamp("returned_at", { withTimezone: true }),
    /** Set together with `returnedAt` when the loan was closed because the book is lost. */
    lostAt: timestamp("lost_at", { withTimezone: true }),
    renewalCount: integer("renewal_count").notNull().default(0),
  },
  (t) => [
    foreignKey({
      columns: [t.schoolId, t.copyId],
      foreignColumns: [copies.schoolId, copies.id],
      name: "loans_school_copy_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.schoolId, t.studentId],
      foreignColumns: [students.schoolId, students.id],
      name: "loans_school_student_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.schoolId, t.borrowerUserId],
      foreignColumns: [memberships.schoolId, memberships.userId],
      name: "loans_school_borrower_fk",
    }).onDelete("restrict"),
    uniqueIndex("loans_active_copy_uidx")
      .on(t.copyId)
      .where(sql`${t.returnedAt} IS NULL`),
    check(
      "loans_one_borrower_chk",
      sql`num_nonnulls(${t.studentId}, ${t.borrowerUserId}) = 1`,
    ),
    check(
      "loans_renewal_count_non_negative_chk",
      sql`${t.renewalCount} >= 0`,
    ),
    check(
      "loans_lost_is_closed_chk",
      sql`${t.lostAt} IS NULL OR ${t.returnedAt} IS NOT NULL`,
    ),
    check("loans_due_after_loaned_chk", sql`${t.dueAt} > ${t.loanedAt}`),
    index("loans_school_student_idx").on(t.schoolId, t.studentId),
    index("loans_school_borrower_idx")
      .on(t.schoolId, t.borrowerUserId)
      .where(sql`${t.borrowerUserId} IS NOT NULL`),
    index("loans_school_due_at_idx").on(t.schoolId, t.dueAt),
  ],
);

// 12. reservations — material-level FIFO reservation queue
export const reservations = pgTable(
  "reservations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    schoolMaterialId: uuid("school_material_id").notNull(),
    studentId: uuid("student_id").notNull(),
    assignedCopyId: uuid("assigned_copy_id"),
    queuePosition: integer("queue_position").notNull(),
    status: reservationStatusEnum("status").notNull().default("waiting"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.schoolId, t.schoolMaterialId],
      foreignColumns: [schoolMaterials.schoolId, schoolMaterials.id],
      name: "reservations_school_material_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.schoolId, t.studentId],
      foreignColumns: [students.schoolId, students.id],
      name: "reservations_school_student_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.schoolId, t.assignedCopyId],
      foreignColumns: [copies.schoolId, copies.id],
      name: "reservations_school_assigned_copy_fk",
    }).onDelete("restrict"),
    check(
      "reservations_queue_position_positive_chk",
      sql`${t.queuePosition} > 0`,
    ),
    uniqueIndex("reservations_school_material_student_active_uidx")
      .on(t.schoolId, t.schoolMaterialId, t.studentId)
      .where(sql`${t.status} IN ('waiting', 'ready')`),
    index("reservations_school_material_status_created_idx").on(
      t.schoolId,
      t.schoolMaterialId,
      t.status,
      t.createdAt,
    ),
  ],
);

// 13. inventory_sessions
export const inventorySessions = pgTable(
  "inventory_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    unitId: uuid("unit_id"),
    startedBy: uuid("started_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    status: inventorySessionStatusEnum("status")
      .notNull()
      .default("in_progress"),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    unique("inventory_sessions_school_id_id_unique").on(t.schoolId, t.id),
    foreignKey({
      columns: [t.schoolId, t.unitId],
      foreignColumns: [libraryUnits.schoolId, libraryUnits.id],
      name: "inventory_sessions_school_unit_fk",
    }).onDelete("restrict"),
    index("inventory_sessions_school_status_idx").on(t.schoolId, t.status),
  ],
);

// 14. inventory_scans
export const inventoryScans = pgTable(
  "inventory_scans",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    sessionId: uuid("session_id").notNull(),
    copyId: uuid("copy_id"),
    scannedCode: text("scanned_code").notNull(),
    result: inventoryScanResultEnum("result").notNull(),
    scannedBy: uuid("scanned_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    scannedAt: timestamp("scanned_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.schoolId, t.sessionId],
      foreignColumns: [inventorySessions.schoolId, inventorySessions.id],
      name: "inventory_scans_school_session_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.schoolId, t.copyId],
      foreignColumns: [copies.schoolId, copies.id],
      name: "inventory_scans_school_copy_fk",
    }).onDelete("restrict"),
    index("inventory_scans_school_session_idx").on(t.schoolId, t.sessionId),
  ],
);

// 15. damage_reports
export const damageReports = pgTable(
  "damage_reports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    copyId: uuid("copy_id").notNull(),
    reportedBy: uuid("reported_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    severity: damageSeverityEnum("severity").notNull(),
    description: text("description").notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedBy: uuid("resolved_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.schoolId, t.copyId],
      foreignColumns: [copies.schoolId, copies.id],
      name: "damage_reports_school_copy_fk",
    }).onDelete("restrict"),
    index("damage_reports_school_copy_idx").on(t.schoolId, t.copyId),
  ],
);

// 16. audit_logs
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    metadataJson: jsonb("metadata_json")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("audit_logs_school_created_at_idx").on(
      t.schoolId,
      t.createdAt.desc(),
    ),
  ],
);

// Public facts about books found online, so that a book is fetched once and is then known without
// the internet. Like catalog_records it belongs to no school, and it does not say who asked.
export const isbnMetadataCache = pgTable("isbn_metadata_cache", {
  isbn13: varchar("isbn13", { length: 13 }).primaryKey(),
  source: varchar("source", { length: 32 })
    .$type<"google_books" | "open_library">()
    .notNull(),
  title: varchar("title", { length: 240 }).notNull(),
  author: varchar("author", { length: 160 }),
  publisher: varchar("publisher", { length: 255 }),
  publishedYear: smallint("published_year"),
  pageCount: integer("page_count"),
  coverAvailable: boolean("cover_available").notNull(),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
});

// 17. reading_entries — strictly owner-only & tenant-scoped reading shelves
export const readingEntries = pgTable(
  "reading_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    schoolMaterialId: uuid("school_material_id"),
    customTitle: varchar("custom_title", { length: 240 }),
    customAuthor: varchar("custom_author", { length: 160 }),
    customIsbn: varchar("custom_isbn", { length: 20 }),
    customPublisher: varchar("custom_publisher", { length: 255 }),
    customPublishedYear: smallint("custom_published_year"),
    /** The ISBN is correct, but neither the school nor an online source knew the book. */
    isbnUnverified: boolean("isbn_unverified").notNull().default(false),
    shelf: varchar("shelf", { length: 32 }).notNull(),
    currentPage: integer("current_page").notNull().default(0),
    totalPages: integer("total_pages"),
    rating: smallint("rating"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("reading_entries_school_user_id_unique").on(
      t.schoolId,
      t.userId,
      t.id,
    ),
    foreignKey({
      columns: [t.schoolId, t.schoolMaterialId],
      foreignColumns: [schoolMaterials.schoolId, schoolMaterials.id],
      name: "reading_entries_school_material_fk",
    }).onDelete("set null"),
    check(
      "reading_entries_shelf_chk",
      sql`${t.shelf} IN ('want_to_read', 'currently_reading', 'read', 'dnf')`,
    ),
    check(
      "reading_entries_current_page_range_chk",
      sql`${t.currentPage} >= 0 AND ${t.currentPage} <= 20000`,
    ),
    check(
      "reading_entries_total_pages_range_chk",
      sql`${t.totalPages} IS NULL OR (${t.totalPages} >= 1 AND ${t.totalPages} <= 20000)`,
    ),
    check(
      "reading_entries_rating_range_chk",
      sql`${t.rating} IS NULL OR (${t.rating} >= 1 AND ${t.rating} <= 5)`,
    ),
    check(
      "reading_entries_material_or_custom_title_chk",
      sql`${t.schoolMaterialId} IS NOT NULL OR (${t.customTitle} IS NOT NULL AND length(btrim(${t.customTitle})) > 0)`,
    ),
    check(
      "reading_entries_current_lte_total_chk",
      sql`${t.totalPages} IS NULL OR ${t.currentPage} <= ${t.totalPages}`,
    ),
    check(
      "reading_entries_unverified_has_isbn_chk",
      sql`NOT ${t.isbnUnverified} OR ${t.customIsbn} IS NOT NULL`,
    ),
    uniqueIndex("reading_entries_school_user_material_uidx")
      .on(t.schoolId, t.userId, t.schoolMaterialId)
      .where(sql`${t.schoolMaterialId} IS NOT NULL`),
    index("reading_entries_school_user_shelf_updated_idx").on(
      t.schoolId,
      t.userId,
      t.shelf,
      t.updatedAt.desc(),
    ),
  ],
);

// 18. reading_progress_logs — page delta history for monthly & all-time reading stats
export const readingProgressLogs = pgTable(
  "reading_progress_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    readingEntryId: uuid("reading_entry_id").notNull(),
    previousPage: integer("previous_page").notNull(),
    newPage: integer("new_page").notNull(),
    pagesDelta: integer("pages_delta").notNull(),
    loggedAt: timestamp("logged_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.schoolId, t.userId, t.readingEntryId],
      foreignColumns: [
        readingEntries.schoolId,
        readingEntries.userId,
        readingEntries.id,
      ],
      name: "reading_progress_logs_entry_fk",
    }).onDelete("cascade"),
    check(
      "reading_progress_logs_previous_page_chk",
      sql`${t.previousPage} >= 0`,
    ),
    check("reading_progress_logs_new_page_chk", sql`${t.newPage} >= 0`),
    index("reading_progress_logs_school_user_logged_idx").on(
      t.schoolId,
      t.userId,
      t.loggedAt.desc(),
    ),
  ],
);

// 19. reading_journals — strictly owner-only private notes & quotes (KVKK)
export const readingJournals = pgTable(
  "reading_journals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    readingEntryId: uuid("reading_entry_id").notNull(),
    entryType: varchar("entry_type", { length: 16 }).notNull().default("note"),
    pageNumber: integer("page_number"),
    content: text("content").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.schoolId, t.userId, t.readingEntryId],
      foreignColumns: [
        readingEntries.schoolId,
        readingEntries.userId,
        readingEntries.id,
      ],
      name: "reading_journals_entry_fk",
    }).onDelete("cascade"),
    check(
      "reading_journals_entry_type_chk",
      sql`${t.entryType} IN ('note', 'quote')`,
    ),
    check(
      "reading_journals_page_number_range_chk",
      sql`${t.pageNumber} IS NULL OR (${t.pageNumber} >= 1 AND ${t.pageNumber} <= 20000)`,
    ),
    check(
      "reading_journals_content_length_chk",
      sql`length(btrim(${t.content})) >= 1 AND length(${t.content}) <= 1500`,
    ),
    index("reading_journals_school_user_entry_created_idx").on(
      t.schoolId,
      t.userId,
      t.readingEntryId,
      t.createdAt.desc(),
    ),
  ],
);

// 20. reading_goals — annual per-student book reading goal
export const readingGoals = pgTable(
  "reading_goals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    goalYear: integer("goal_year").notNull(),
    targetBooks: integer("target_books").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("reading_goals_school_user_year_unique").on(
      t.schoolId,
      t.userId,
      t.goalYear,
    ),
    check(
      "reading_goals_year_range_chk",
      sql`${t.goalYear} >= 2020 AND ${t.goalYear} <= 2100`,
    ),
    check(
      "reading_goals_target_books_range_chk",
      sql`${t.targetBooks} >= 1 AND ${t.targetBooks} <= 500`,
    ),
  ],
);

// 21. reading_social_profiles — strictly opt-in (default false) peer activity visibility per school
export const readingSocialProfiles = pgTable(
  "reading_social_profiles",
  {
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    socialOptIn: boolean("social_opt_in").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.schoolId, t.userId] })],
);

// 22. student_follows — same-school peer follow graph (no self-follow)
export const studentFollows = pgTable(
  "student_follows",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    followerUserId: uuid("follower_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    followedUserId: uuid("followed_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("student_follows_school_follower_followed_uidx").on(
      t.schoolId,
      t.followerUserId,
      t.followedUserId,
    ),
    index("student_follows_school_followed_idx").on(
      t.schoolId,
      t.followedUserId,
    ),
    check(
      "student_follows_no_self_follow_chk",
      sql`${t.followerUserId} <> ${t.followedUserId}`,
    ),
  ],
);

// backup_runs — finished pg_dump backups, written by scripts/ops/backup-db.sh. No school_id: one
// backup holds the whole server. Rows are read by id, which stays in order when the clock is wrong.
export const backupRuns = pgTable("backup_runs", {
  id: bigint("id", { mode: "number" }).generatedAlwaysAsIdentity().primaryKey(),
  fileName: text("file_name").notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
