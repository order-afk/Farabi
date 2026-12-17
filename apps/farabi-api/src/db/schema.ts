import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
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
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("catalog_records_isbn_idx").on(t.isbn),
    index("catalog_records_title_idx").on(t.title),
    index("catalog_records_dewey_code_idx").on(t.deweyCode),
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
    assetNumber: text("asset_number").notNull(),
    loanStatus: copyLoanStatusEnum("loan_status").notNull().default("available"),
    condition: copyConditionEnum("condition").notNull().default("good"),
    notes: text("notes"),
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
    check(
      "copies_asset_number_upper_chk",
      sql`${t.assetNumber} = upper(${t.assetNumber})`,
    ),
    uniqueIndex("copies_school_asset_active_uidx")
      .on(t.schoolId, t.assetNumber)
      .where(sql`${t.deletedAt} IS NULL`),
    index("copies_school_material_idx").on(t.schoolId, t.schoolMaterialId),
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
    returnedAt: timestamp("returned_at", { withTimezone: true }),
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
    uniqueIndex("loans_active_copy_uidx")
      .on(t.copyId)
      .where(sql`${t.returnedAt} IS NULL`),
    check(
      "loans_borrower_present_chk",
      sql`${t.studentId} IS NOT NULL OR ${t.borrowerUserId} IS NOT NULL`,
    ),
    check(
      "loans_renewal_count_non_negative_chk",
      sql`${t.renewalCount} >= 0`,
    ),
    check("loans_due_after_loaned_chk", sql`${t.dueAt} > ${t.loanedAt}`),
    index("loans_school_student_idx").on(t.schoolId, t.studentId),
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
