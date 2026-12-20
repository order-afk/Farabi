import { and, asc, desc, eq, isNull } from "drizzle-orm";
import {
  AUDIT_ACTION_LABELS_TR,
  DEFAULT_SCHOOL_POLICY,
  SCHOOL_BACKUP_SCHEMA_VERSION,
  SCHOOL_LOGO_MAX_BYTES,
  schoolPolicySchema,
  type AuditFeedItemDto,
  type SchoolLogoResponse,
  type SchoolPolicy,
  type SchoolPolicyResponse,
  type SchoolSettings,
  type UpdateSchoolPolicyParsed,
} from "@farabi/shared";
import {
  auditLogs,
  catalogRecords,
  copies,
  libraryUnits,
  loans,
  memberships,
  reservations,
  schoolMaterials,
  schools,
  students,
  users,
  type FarabiDatabase,
} from "../../db/index";
import { AppError } from "../../errors";
import { writeAuditLog } from "../inventory-helpers";

function formatIsoDate(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Resolves the effective circulation policy from schools.settings_json using the exact
 * same key precedence as modules/circulation/service.ts.
 */
export function resolveMergedSchoolPolicy(
  rawSettings: unknown,
  socialFeedEnabled = true,
): SchoolPolicy {
  const raw =
    typeof rawSettings === "object" && rawSettings !== null
      ? (rawSettings as Record<string, unknown>)
      : {};

  const maxActiveLoans =
    typeof raw.maxActiveLoans === "number" && raw.maxActiveLoans >= 1
      ? Math.min(10, Math.floor(raw.maxActiveLoans))
      : typeof raw.maxStudentLoans === "number" && raw.maxStudentLoans >= 1
        ? Math.min(10, Math.floor(raw.maxStudentLoans))
        : DEFAULT_SCHOOL_POLICY.maxActiveLoans;

  const loanPeriodDays =
    typeof raw.loanPeriodDays === "number" && raw.loanPeriodDays >= 1
      ? Math.min(60, Math.floor(raw.loanPeriodDays))
      : typeof raw.loanDays === "number" && raw.loanDays >= 1
        ? Math.min(60, Math.floor(raw.loanDays))
        : DEFAULT_SCHOOL_POLICY.loanPeriodDays;

  const maxRenewals =
    typeof raw.maxRenewals === "number" && raw.maxRenewals >= 0
      ? Math.min(5, Math.floor(raw.maxRenewals))
      : DEFAULT_SCHOOL_POLICY.maxRenewals;

  const reservationHoldHours =
    typeof raw.reservationHoldHours === "number" &&
    raw.reservationHoldHours >= 1
      ? Math.min(168, Math.max(12, Math.floor(raw.reservationHoldHours)))
      : DEFAULT_SCHOOL_POLICY.reservationHoldHours;

  const blockCheckoutWhenOverdue =
    typeof raw.blockCheckoutWhenOverdue === "boolean"
      ? raw.blockCheckoutWhenOverdue
      : DEFAULT_SCHOOL_POLICY.blockCheckoutWhenOverdue;

  return {
    maxActiveLoans,
    loanPeriodDays,
    maxRenewals,
    reservationHoldHours,
    blockCheckoutWhenOverdue,
    socialFeedEnabled,
  };
}

const POLICY_FIELD_LABELS_TR: Readonly<Record<string, string>> = {
  maxActiveLoans: "maksimum ödünç",
  loanPeriodDays: "ödünç süresi",
  maxRenewals: "süre uzatma",
  reservationHoldHours: "rezervasyon bekletme",
  blockCheckoutWhenOverdue: "gecikme engeli",
  socialFeedEnabled: "öğrenci okuma akışı",
};

function buildSafeAuditSummary(
  action: string,
  entityType: string,
  metadata: unknown,
): string {
  const baseLabel = AUDIT_ACTION_LABELS_TR[action] ?? action;
  const meta =
    typeof metadata === "object" && metadata !== null
      ? (metadata as Record<string, unknown>)
      : {};

  // Strictly project numeric counts and allow-listed field keys only (zero PII / raw blobs).
  if (action === "OVERDUE_REPORT_EXPORTED" && typeof meta.rowCount === "number") {
    return `${baseLabel}: ${meta.rowCount} gecikmiş kayıt dışa aktarıldı.`;
  }

  if (action === "MEB_EXCEL_EXPORT" && typeof meta.rowCount === "number") {
    return `${baseLabel}: ${meta.rowCount} nüsha dışa aktarıldı.`;
  }

  if (action === "MEB_EXCEL_IMPORT") {
    const createdCopies =
      typeof meta.createdCopies === "number" ? meta.createdCopies : 0;
    const skippedRows =
      typeof meta.skippedRows === "number" ? meta.skippedRows : 0;
    return `${baseLabel}: ${createdCopies} nüsha eklendi, ${skippedRows} satır atlandı.`;
  }

  if (action === "SCHOOL_BACKUP_EXPORTED") {
    const copyCount = typeof meta.copyCount === "number" ? meta.copyCount : 0;
    const studentCount =
      typeof meta.studentCount === "number" ? meta.studentCount : 0;
    const loanCount = typeof meta.loanCount === "number" ? meta.loanCount : 0;
    return `${baseLabel}: ${copyCount} nüsha, ${studentCount} öğrenci, ${loanCount} ödünç kaydı.`;
  }

  if (action === "SCHOOL_POLICY_UPDATED" && Array.isArray(meta.updatedKeys)) {
    const safeLabels = meta.updatedKeys
      .filter((key): key is string => typeof key === "string")
      .map((key) => POLICY_FIELD_LABELS_TR[key])
      .filter((label): label is string => Boolean(label));
    if (safeLabels.length > 0) {
      return `${baseLabel}: ${safeLabels.join(", ")} güncellendi.`;
    }
  }

  if (action === "SCHOOL_LOGO_UPDATED") {
    return "Okul logosu güncellendi.";
  }

  if (action === "SCHOOL_LOGO_REMOVED") {
    return "Okul logosu kaldırıldı.";
  }

  if (action === "AUTH_LOGIN") {
    return "Oturum açıldı.";
  }

  if (action === "AUTH_LOGOUT") {
    return "Oturum kapatıldı.";
  }

  if (action === "AUTH_REFRESH_REUSE_DETECTED") {
    return "Yetkisiz oturum yenileme denemesi algılandı.";
  }

  if (action === "STUDENT_BULK_IMPORT") {
    const createdCount =
      typeof meta.createdCount === "number" ? meta.createdCount : 0;
    const updatedCount =
      typeof meta.updatedCount === "number" ? meta.updatedCount : 0;
    if (createdCount > 0 || updatedCount > 0) {
      return `${baseLabel}: ${createdCount} yeni, ${updatedCount} güncellendi.`;
    }
    return `${baseLabel} tamamlandı.`;
  }

  const entityLabelTr: Readonly<Record<string, string>> = {
    school: "okul",
    unit: "birim",
    material: "eser",
    copy: "nüsha",
    loan: "ödünç",
    reservation: "rezervasyon",
    student: "öğrenci",
    library_card: "kütüphane kartı",
    report: "rapor",
    user: "kullanıcı",
    auth: "oturum",
    session: "oturum",
  };
  const entityLabel = entityLabelTr[entityType] ?? "kayıt";
  return `${baseLabel} (${entityLabel}).`;
}

export async function getSchoolPolicy(
  db: FarabiDatabase,
  schoolId: string,
): Promise<SchoolPolicyResponse> {
  const [school] = await db
    .select({
      id: schools.id,
      name: schools.name,
      code: schools.code,
      settingsJson: schools.settingsJson,
      socialFeedEnabled: schools.socialFeedEnabled,
      updatedAt: schools.updatedAt,
    })
    .from(schools)
    .where(eq(schools.id, schoolId))
    .limit(1);

  if (!school) {
    throw new AppError(404, "SCHOOL_NOT_FOUND", "Okul kaydı bulunamadı.");
  }

  return {
    schoolId: school.id,
    schoolName: school.name,
    schoolCode: school.code,
    policy: resolveMergedSchoolPolicy(
      school.settingsJson,
      school.socialFeedEnabled,
    ),
    updatedAt: school.updatedAt.toISOString(),
  };
}

export async function updateSchoolPolicy(
  db: FarabiDatabase,
  auth: { schoolId: string; userId: string },
  input: UpdateSchoolPolicyParsed,
): Promise<SchoolPolicyResponse> {
  return db.transaction(async (tx) => {
    const [school] = await tx
      .select({
        id: schools.id,
        name: schools.name,
        code: schools.code,
        settingsJson: schools.settingsJson,
        socialFeedEnabled: schools.socialFeedEnabled,
      })
      .from(schools)
      .where(eq(schools.id, auth.schoolId))
      .for("update")
      .limit(1);

    if (!school) {
      throw new AppError(404, "SCHOOL_NOT_FOUND", "Okul kaydı bulunamadı.");
    }

    const existingSettings =
      typeof school.settingsJson === "object" && school.settingsJson !== null
        ? (school.settingsJson as Record<string, unknown>)
        : {};

    const currentPolicy = resolveMergedSchoolPolicy(
      existingSettings,
      school.socialFeedEnabled,
    );
    const nextPolicy = schoolPolicySchema.parse({
      ...currentPolicy,
      ...input,
    });

    const nextSettingsJson = {
      ...existingSettings,
      maxActiveLoans: nextPolicy.maxActiveLoans,
      loanPeriodDays: nextPolicy.loanPeriodDays,
      maxRenewals: nextPolicy.maxRenewals,
      reservationHoldHours: nextPolicy.reservationHoldHours,
      blockCheckoutWhenOverdue: nextPolicy.blockCheckoutWhenOverdue,
    } as unknown as SchoolSettings;

    const now = new Date();
    const [updated] = await tx
      .update(schools)
      .set({
        settingsJson: nextSettingsJson,
        socialFeedEnabled: nextPolicy.socialFeedEnabled,
        updatedAt: now,
      })
      .where(eq(schools.id, auth.schoolId))
      .returning({
        id: schools.id,
        name: schools.name,
        code: schools.code,
        updatedAt: schools.updatedAt,
      });

    if (!updated) {
      throw new AppError(404, "SCHOOL_NOT_FOUND", "Okul kaydı bulunamadı.");
    }

    await writeAuditLog(tx, {
      schoolId: auth.schoolId,
      actorUserId: auth.userId,
      action: "SCHOOL_POLICY_UPDATED",
      entityType: "school",
      entityId: auth.schoolId,
      metadataJson: {
        updatedKeys: Object.keys(input),
        policy: nextPolicy,
      },
    });

    return {
      schoolId: updated.id,
      schoolName: updated.name,
      schoolCode: updated.code,
      policy: nextPolicy,
      updatedAt: updated.updatedAt.toISOString(),
    };
  });
}

export async function listAuditFeed(
  db: FarabiDatabase,
  schoolId: string,
  limit: number,
): Promise<{ items: AuditFeedItemDto[] }> {
  const rows = await db
    .select({
      id: auditLogs.id,
      action: auditLogs.action,
      entityType: auditLogs.entityType,
      metadataJson: auditLogs.metadataJson,
      createdAt: auditLogs.createdAt,
      actorName: users.fullName,
      actorRole: memberships.role,
    })
    .from(auditLogs)
    .leftJoin(users, eq(users.id, auditLogs.actorUserId))
    .leftJoin(
      memberships,
      and(
        eq(memberships.schoolId, auditLogs.schoolId),
        eq(memberships.userId, auditLogs.actorUserId),
      ),
    )
    .where(eq(auditLogs.schoolId, schoolId))
    .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
    .limit(limit);

  const items: AuditFeedItemDto[] = rows.map((row) => ({
    id: row.id,
    action: row.action,
    entityType: row.entityType,
    createdAt: row.createdAt.toISOString(),
    actorName: row.actorName,
    actorRole: row.actorRole,
    safeSummary: buildSafeAuditSummary(
      row.action,
      row.entityType,
      row.metadataJson,
    ),
  }));

  return { items };
}

const FORBIDDEN_BACKUP_SETTINGS_KEYS = new Set([
  "passwordHash",
  "password_hash",
  "refreshToken",
  "refresh_token",
  "refreshTokens",
  "refresh_tokens",
  "cardToken",
  "card_token",
]);

function sanitizeBackupSettings(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "object" || raw === null) {
    return {};
  }
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!FORBIDDEN_BACKUP_SETTINGS_KEYS.has(key)) {
      clean[key] = value;
    }
  }
  return clean;
}

export async function exportSchoolBackupSnapshot(
  db: FarabiDatabase,
  auth: { schoolId: string; userId: string },
): Promise<{ json: string; filename: string }> {
  const { schoolId, userId } = auth;
  const exportedAt = new Date();

  const snapshot = await db.transaction(async (tx) => {
    const [school] = await tx
      .select({
        id: schools.id,
        name: schools.name,
        code: schools.code,
        settingsJson: schools.settingsJson,
      })
      .from(schools)
      .where(eq(schools.id, schoolId))
      .limit(1);

    if (!school) {
      throw new AppError(404, "SCHOOL_NOT_FOUND", "Okul kaydı bulunamadı.");
    }

    const unitRows = await tx
      .select({
        id: libraryUnits.id,
        name: libraryUnits.name,
        unitType: libraryUnits.unitType,
        isActive: libraryUnits.isActive,
        createdAt: libraryUnits.createdAt,
      })
      .from(libraryUnits)
      .where(eq(libraryUnits.schoolId, schoolId))
      .orderBy(asc(libraryUnits.name));

    const materialRows = await tx
      .select({
        schoolMaterialId: schoolMaterials.id,
        catalogRecordId: schoolMaterials.catalogRecordId,
        isLoanable: schoolMaterials.isLoanable,
        createdAt: schoolMaterials.createdAt,
        isbn: catalogRecords.isbn,
        title: catalogRecords.title,
        author: catalogRecords.author,
        publisher: catalogRecords.publisher,
        publicationYear: catalogRecords.publicationYear,
        editionNumber: catalogRecords.editionNumber,
        deweyCode: catalogRecords.deweyCode,
        materialType: catalogRecords.materialType,
        language: catalogRecords.language,
      })
      .from(schoolMaterials)
      .innerJoin(
        catalogRecords,
        eq(catalogRecords.id, schoolMaterials.catalogRecordId),
      )
      .where(
        and(
          eq(schoolMaterials.schoolId, schoolId),
          isNull(schoolMaterials.deletedAt),
        ),
      )
      .orderBy(asc(catalogRecords.title), asc(schoolMaterials.id));

    const copyRows = await tx
      .select({
        id: copies.id,
        schoolMaterialId: copies.schoolMaterialId,
        unitId: copies.unitId,
        assetNumber: copies.assetNumber,
        loanStatus: copies.loanStatus,
        condition: copies.condition,
        notes: copies.notes,
        createdAt: copies.createdAt,
        updatedAt: copies.updatedAt,
      })
      .from(copies)
      .where(and(eq(copies.schoolId, schoolId), isNull(copies.deletedAt)))
      .orderBy(asc(copies.assetNumber));

    // KVKK: strictly export roster fields only; never export auth hashes, tokens, or card secrets.
    const studentRows = await tx
      .select({
        id: students.id,
        schoolNumber: students.schoolNumber,
        firstName: students.firstName,
        lastName: students.lastName,
        grade: students.grade,
        section: students.section,
        isActive: students.isActive,
      })
      .from(students)
      .where(eq(students.schoolId, schoolId))
      .orderBy(asc(students.schoolNumber));

    const loanRows = await tx
      .select({
        id: loans.id,
        copyId: loans.copyId,
        studentId: loans.studentId,
        academicYear: loans.academicYear,
        loanedAt: loans.loanedAt,
        dueAt: loans.dueAt,
        returnedAt: loans.returnedAt,
        renewalCount: loans.renewalCount,
      })
      .from(loans)
      .where(eq(loans.schoolId, schoolId))
      .orderBy(asc(loans.loanedAt), asc(loans.id));

    const reservationRows = await tx
      .select({
        id: reservations.id,
        schoolMaterialId: reservations.schoolMaterialId,
        studentId: reservations.studentId,
        assignedCopyId: reservations.assignedCopyId,
        queuePosition: reservations.queuePosition,
        status: reservations.status,
        expiresAt: reservations.expiresAt,
        createdAt: reservations.createdAt,
      })
      .from(reservations)
      .where(eq(reservations.schoolId, schoolId))
      .orderBy(asc(reservations.createdAt), asc(reservations.id));

    await writeAuditLog(tx, {
      schoolId,
      actorUserId: userId,
      action: "SCHOOL_BACKUP_EXPORTED",
      entityType: "school",
      entityId: schoolId,
      metadataJson: {
        unitCount: unitRows.length,
        materialCount: materialRows.length,
        copyCount: copyRows.length,
        studentCount: studentRows.length,
        loanCount: loanRows.length,
        reservationCount: reservationRows.length,
      },
    });

    return {
      schemaVersion: SCHOOL_BACKUP_SCHEMA_VERSION,
      exportedAt: exportedAt.toISOString(),
      school: {
        id: school.id,
        name: school.name,
        code: school.code,
        settingsJson: sanitizeBackupSettings(school.settingsJson),
      },
      units: unitRows.map((unit) => ({
        ...unit,
        createdAt: unit.createdAt.toISOString(),
      })),
      materials: materialRows.map((material) => ({
        ...material,
        createdAt: material.createdAt.toISOString(),
      })),
      copies: copyRows.map((copy) => ({
        ...copy,
        createdAt: copy.createdAt.toISOString(),
        updatedAt: copy.updatedAt.toISOString(),
      })),
      students: studentRows,
      loans: loanRows.map((loan) => ({
        ...loan,
        loanedAt: loan.loanedAt.toISOString(),
        dueAt: loan.dueAt.toISOString(),
        returnedAt: loan.returnedAt ? loan.returnedAt.toISOString() : null,
      })),
      reservations: reservationRows.map((res) => ({
        ...res,
        expiresAt: res.expiresAt ? res.expiresAt.toISOString() : null,
        createdAt: res.createdAt.toISOString(),
      })),
    };
  });

  const filename = `farabi-okul-yedek-${formatIsoDate(exportedAt)}.json`;
  return {
    json: JSON.stringify(snapshot, null, 2),
    filename,
  };
}

const ALLOWED_LOGO_PREFIXES = [
  { prefix: "data:image/png;base64,", mime: "image/png" },
  { prefix: "data:image/jpeg;base64,", mime: "image/jpeg" },
  { prefix: "data:image/webp;base64,", mime: "image/webp" },
] as const;

type AllowedLogoMime = (typeof ALLOWED_LOGO_PREFIXES)[number]["mime"];

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
const WEBP_RIFF = Buffer.from([0x52, 0x49, 0x46, 0x46]);
const WEBP_TAG = Buffer.from([0x57, 0x45, 0x42, 0x50]);

function hasMatchingMagicBytes(buffer: Buffer, mime: AllowedLogoMime): boolean {
  if (mime === "image/png") {
    return buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_MAGIC);
  }
  if (mime === "image/jpeg") {
    return buffer.length >= 3 && buffer.subarray(0, 3).equals(JPEG_MAGIC);
  }
  if (mime === "image/webp") {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).equals(WEBP_RIFF) &&
      buffer.subarray(8, 12).equals(WEBP_TAG)
    );
  }
  return false;
}

function isStrictBase64(raw: string): boolean {
  if (raw.length === 0 || raw.length % 4 !== 0) {
    return false;
  }
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    const isUpper = code >= 65 && code <= 90;
    const isLower = code >= 97 && code <= 122;
    const isDigit = code >= 48 && code <= 57;
    const isPlusOrSlash = code === 43 || code === 47;
    const isPad = code === 61 && i >= raw.length - 2;
    if (!isUpper && !isLower && !isDigit && !isPlusOrSlash && !isPad) {
      return false;
    }
  }
  return true;
}

export function validateAndCanonicalizeSchoolLogoDataUrl(rawDataUrl: string): {
  dataUrl: string;
  mime: AllowedLogoMime;
  byteLength: number;
} {
  const trimmed = rawDataUrl.trim();
  let matchedMime: AllowedLogoMime | null = null;
  let base64Part = "";

  for (const candidate of ALLOWED_LOGO_PREFIXES) {
    if (trimmed.startsWith(candidate.prefix)) {
      matchedMime = candidate.mime;
      base64Part = trimmed.slice(candidate.prefix.length);
      break;
    }
  }

  if (!matchedMime) {
    throw new AppError(
      400,
      "INVALID_SCHOOL_LOGO_FORMAT",
      "Yalnızca PNG, JPEG veya WebP formatında okul logosu yüklenebilir (SVG desteklenmez).",
    );
  }

  if (!isStrictBase64(base64Part)) {
    throw new AppError(
      400,
      "INVALID_SCHOOL_LOGO_DATA",
      "Logo dosyası geçersiz base64 verisi içeriyor.",
    );
  }

  const buffer = Buffer.from(base64Part, "base64");
  if (buffer.length === 0) {
    throw new AppError(
      400,
      "INVALID_SCHOOL_LOGO_DATA",
      "Logo dosyası boş olamaz.",
    );
  }

  if (buffer.length > SCHOOL_LOGO_MAX_BYTES) {
    throw new AppError(
      400,
      "SCHOOL_LOGO_TOO_LARGE",
      "Okul logosu en fazla 128 KB boyutunda olabilir.",
    );
  }

  if (!hasMatchingMagicBytes(buffer, matchedMime)) {
    throw new AppError(
      400,
      "INVALID_SCHOOL_LOGO_SIGNATURE",
      "Dosya içeriği bildirilen görsel formatıyla (PNG/JPEG/WebP) eşleşmiyor.",
    );
  }

  return {
    dataUrl: `data:${matchedMime};base64,${buffer.toString("base64")}`,
    mime: matchedMime,
    byteLength: buffer.length,
  };
}

export async function updateSchoolLogo(
  db: FarabiDatabase,
  auth: { schoolId: string; userId: string },
  rawDataUrl: string,
): Promise<SchoolLogoResponse> {
  const validated = validateAndCanonicalizeSchoolLogoDataUrl(rawDataUrl);

  return db.transaction(async (tx) => {
    const [updated] = await tx
      .update(schools)
      .set({
        logoDataUrl: validated.dataUrl,
        updatedAt: new Date(),
      })
      .where(eq(schools.id, auth.schoolId))
      .returning({
        id: schools.id,
        logoDataUrl: schools.logoDataUrl,
      });

    if (!updated) {
      throw new AppError(404, "SCHOOL_NOT_FOUND", "Okul kaydı bulunamadı.");
    }

    await writeAuditLog(tx, {
      schoolId: auth.schoolId,
      actorUserId: auth.userId,
      action: "SCHOOL_LOGO_UPDATED",
      entityType: "school",
      entityId: auth.schoolId,
      metadataJson: {
        mime: validated.mime,
        byteLength: validated.byteLength,
      },
    });

    return {
      schoolLogoDataUrl: updated.logoDataUrl ?? null,
    };
  });
}

export async function removeSchoolLogo(
  db: FarabiDatabase,
  auth: { schoolId: string; userId: string },
): Promise<SchoolLogoResponse> {
  return db.transaction(async (tx) => {
    const [updated] = await tx
      .update(schools)
      .set({
        logoDataUrl: null,
        updatedAt: new Date(),
      })
      .where(eq(schools.id, auth.schoolId))
      .returning({
        id: schools.id,
      });

    if (!updated) {
      throw new AppError(404, "SCHOOL_NOT_FOUND", "Okul kaydı bulunamadı.");
    }

    await writeAuditLog(tx, {
      schoolId: auth.schoolId,
      actorUserId: auth.userId,
      action: "SCHOOL_LOGO_REMOVED",
      entityType: "school",
      entityId: auth.schoolId,
      metadataJson: {},
    });

    return {
      schoolLogoDataUrl: null,
    };
  });
}
