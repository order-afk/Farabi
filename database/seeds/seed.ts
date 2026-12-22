import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  and,
  catalogRecords,
  copies,
  createDbClient,
  eq,
  isNull,
  isValidEan13,
  libraryCards,
  libraryUnits,
  MEB_DEFAULT_SETTINGS,
  memberships,
  parseBarcode,
  schoolMaterials,
  schools,
  sql,
  students,
  users,
  type LibraryUnitType,
  type UserRole,
} from "../../apps/farabi-api/src/db/index";
import { hashPassword } from "../../apps/farabi-api/src/modules/auth/crypto";

/**
 * Synthetic development-only fallback password for local/CI testing.
 * Never execute this seed script against a production environment.
 */
const SYNTHETIC_DEV_FALLBACK_PASSWORD = "FarabiDev2026!";

const PILOT_SCHOOL = {
  code: "DZC-FARABI-AL",
  name: "Farabi Anadolu Lisesi",
  city: "Düzce",
  district: "Merkez",
} as const;

const PILOT_UNITS: ReadonlyArray<{ name: string; unitType: LibraryUnitType }> = [
  { name: "Ana Kütüphane", unitType: "main" },
  { name: "Depo", unitType: "storage" },
];

const SYNTHETIC_ACCOUNTS: ReadonlyArray<{
  username: string;
  email: string | null;
  fullName: string;
  role: UserRole;
}> = [
  {
    username: "synthetic.school.admin",
    email: "synthetic.admin@farabi-pilot.invalid",
    fullName: "Sentetik Okul Yöneticisi (Demo)",
    role: "school_admin",
  },
  {
    username: "synthetic.librarian",
    email: "synthetic.librarian@farabi-pilot.invalid",
    fullName: "Sentetik Kütüphaneci (Demo)",
    role: "librarian",
  },
  {
    username: "synthetic.teacher",
    email: null,
    fullName: "Sentetik Öğretmen (Demo)",
    role: "teacher",
  },
  {
    username: "synthetic.student.assistant",
    email: null,
    fullName: "Sentetik Nöbetçi Öğrenci (Demo)",
    role: "student_assistant",
  },
  {
    username: "synthetic.student",
    email: null,
    fullName: "SentetikÖğrenciBir DenemeAlfa (Demo)",
    role: "student",
  },
];

const SYNTHETIC_STUDENTS: ReadonlyArray<{
  schoolNumber: string;
  firstName: string;
  lastName: string;
  grade: string;
  section: string;
  cardToken: string;
  linkedUsername?: string;
}> = [
  {
    schoolNumber: "SYN-0901",
    firstName: "SentetikÖğrenciBir",
    lastName: "DenemeAlfa",
    grade: "9",
    section: "A",
    cardToken: "frb_card_synthetic_pilot_card_0001_alfa",
    linkedUsername: "synthetic.student",
  },
  {
    schoolNumber: "SYN-1002",
    firstName: "SentetikÖğrenciİki",
    lastName: "DenemeBeta",
    grade: "10",
    section: "B",
    cardToken: "frb_card_synthetic_pilot_card_0002_beta",
  },
  {
    schoolNumber: "SYN-1103",
    firstName: "SentetikÖğrenciÜç",
    lastName: "DenemeGama",
    grade: "11",
    section: "C",
    cardToken: "frb_card_synthetic_pilot_card_0003_gama",
  },
];

const PUBLIC_DOMAIN_CLASSICS: ReadonlyArray<{
  isbn: string;
  title: string;
  author: string;
  publisher: string;
  publicationYear: number;
  editionNumber: number;
  deweyCode: string;
  copies: ReadonlyArray<{ assetNumber: string; unitName: string; notes: string }>;
}> = [
  {
    isbn: "9789750800016",
    title: "Yunus Emre Divanı (Seçmeler)",
    author: "Yunus Emre",
    publisher: "Kamu Malı Klasikler Dizisi",
    publicationYear: 2021,
    editionNumber: 1,
    deweyCode: "811",
    // Two distinct physical copies of the same bibliographic material (Material != Copy)
    copies: [
      {
        assetNumber: "FRB-000001",
        unitName: "Ana Kütüphane",
        notes: "Sentetik pilot nüsha 1",
      },
      {
        assetNumber: "FRB-000002",
        unitName: "Ana Kütüphane",
        notes: "Sentetik pilot nüsha 2",
      },
    ],
  },
  {
    isbn: "9789750800023",
    title: "Seçme Hikâyeler",
    author: "Ömer Seyfettin",
    publisher: "Kamu Malı Klasikler Dizisi",
    publicationYear: 2022,
    editionNumber: 2,
    deweyCode: "813",
    copies: [
      {
        assetNumber: "FRB-000003",
        unitName: "Ana Kütüphane",
        notes: "Sentetik pilot nüsha 3",
      },
    ],
  },
  {
    isbn: "9789750800030",
    title: "Leylâ ile Mecnun",
    author: "Fuzûlî",
    publisher: "Kamu Malı Klasikler Dizisi",
    publicationYear: 2020,
    editionNumber: 1,
    deweyCode: "811",
    copies: [
      {
        assetNumber: "FRB-000004",
        unitName: "Depo",
        notes: "Sentetik pilot depo nüshası",
      },
    ],
  },
];

function validateSyntheticSeedBarcodes(): void {
  for (const student of SYNTHETIC_STUDENTS) {
    const parsed = parseBarcode(student.cardToken);
    if (parsed.kind !== "STUDENT_CARD") {
      throw new Error(`Invalid synthetic student card token: ${student.cardToken}`);
    }
  }

  for (const book of PUBLIC_DOMAIN_CLASSICS) {
    if (!isValidEan13(book.isbn)) {
      throw new Error(`Invalid seed ISBN-13 checksum: ${book.isbn}`);
    }
    for (const copy of book.copies) {
      const parsed = parseBarcode(copy.assetNumber);
      if (parsed.kind !== "ASSET_CODE") {
        throw new Error(`Invalid seed asset number: ${copy.assetNumber}`);
      }
    }
  }
}

export async function runPilotSeed(): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "Refusing to execute synthetic development seed when NODE_ENV=production.",
    );
  }

  validateSyntheticSeedBarcodes();

  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL environment variable is required to run the pilot seed.",
    );
  }

  const rawSeedPassword =
    process.env.SEED_DEFAULT_PASSWORD &&
    process.env.SEED_DEFAULT_PASSWORD.length > 0
      ? process.env.SEED_DEFAULT_PASSWORD
      : SYNTHETIC_DEV_FALLBACK_PASSWORD;
  const syntheticPasswordHash = await hashPassword(rawSeedPassword);

  const { pool, db } = createDbClient(connectionString);

  try {
    await db.transaction(async (tx) => {
      // 1. Upsert pilot school
      const [school] = await tx
        .insert(schools)
        .values({
          code: PILOT_SCHOOL.code,
          name: PILOT_SCHOOL.name,
          city: PILOT_SCHOOL.city,
          district: PILOT_SCHOOL.district,
          settingsJson: { ...MEB_DEFAULT_SETTINGS },
          assetSequence: 4,
        })
        .onConflictDoUpdate({
          target: schools.code,
          set: {
            name: PILOT_SCHOOL.name,
            city: PILOT_SCHOOL.city,
            district: PILOT_SCHOOL.district,
            assetSequence: sql`GREATEST(${schools.assetSequence}, 4)`,
            updatedAt: new Date(),
          },
        })
        .returning({ id: schools.id });

      if (!school) {
        throw new Error("Failed to upsert pilot school record.");
      }

      // 2. Upsert library units
      const unitIdsByName = new Map<string, string>();
      for (const unit of PILOT_UNITS) {
        const [upsertedUnit] = await tx
          .insert(libraryUnits)
          .values({
            schoolId: school.id,
            name: unit.name,
            unitType: unit.unitType,
            isActive: true,
          })
          .onConflictDoUpdate({
            target: [libraryUnits.schoolId, libraryUnits.name],
            set: {
              unitType: unit.unitType,
              isActive: true,
            },
          })
          .returning({ id: libraryUnits.id });

        if (!upsertedUnit) {
          throw new Error(`Failed to upsert library unit: ${unit.name}`);
        }
        unitIdsByName.set(unit.name, upsertedUnit.id);
      }

      // 3. Upsert synthetic accounts (dev-only Argon2id hashes) and school memberships
      const userIdsByUsername = new Map<string, string>();
      for (const account of SYNTHETIC_ACCOUNTS) {
        const [user] = await tx
          .insert(users)
          .values({
            username: account.username,
            email: account.email,
            passwordHash: syntheticPasswordHash,
            fullName: account.fullName,
            isActive: true,
          })
          .onConflictDoUpdate({
            target: users.username,
            set: {
              email: account.email,
              passwordHash: syntheticPasswordHash,
              mustChangePassword: false,
              fullName: account.fullName,
              isActive: true,
              updatedAt: new Date(),
            },
          })
          .returning({ id: users.id });

        if (!user) {
          throw new Error(`Failed to upsert synthetic user: ${account.username}`);
        }
        userIdsByUsername.set(account.username, user.id);

        await tx
          .insert(memberships)
          .values({
            schoolId: school.id,
            userId: user.id,
            role: account.role,
            permissionsJson: {},
            isActive: true,
          })
          .onConflictDoUpdate({
            target: [memberships.schoolId, memberships.userId],
            set: {
              role: account.role,
              isActive: true,
            },
          });
      }

      // 4. Upsert synthetic students and active revocable library cards
      for (const studentSpec of SYNTHETIC_STUDENTS) {
        const linkedUserId = studentSpec.linkedUsername
          ? (userIdsByUsername.get(studentSpec.linkedUsername) ?? null)
          : null;

        const [student] = await tx
          .insert(students)
          .values({
            schoolId: school.id,
            userId: linkedUserId,
            schoolNumber: studentSpec.schoolNumber,
            firstName: studentSpec.firstName,
            lastName: studentSpec.lastName,
            grade: studentSpec.grade,
            section: studentSpec.section,
            isActive: true,
          })
          .onConflictDoUpdate({
            target: [students.schoolId, students.schoolNumber],
            set: {
              userId: linkedUserId,
              firstName: studentSpec.firstName,
              lastName: studentSpec.lastName,
              grade: studentSpec.grade,
              section: studentSpec.section,
              isActive: true,
              updatedAt: new Date(),
            },
          })
          .returning({ id: students.id });

        if (!student) {
          throw new Error(
            `Failed to upsert synthetic student: ${studentSpec.schoolNumber}`,
          );
        }

        const existingActiveCard = await tx
          .select({ id: libraryCards.id })
          .from(libraryCards)
          .where(
            and(
              eq(libraryCards.schoolId, school.id),
              eq(libraryCards.studentId, student.id),
              eq(libraryCards.status, "active"),
            ),
          )
          .limit(1);

        if (existingActiveCard.length === 0) {
          await tx
            .insert(libraryCards)
            .values({
              schoolId: school.id,
              studentId: student.id,
              cardToken: studentSpec.cardToken,
              status: "active",
            })
            .onConflictDoNothing({ target: libraryCards.cardToken });
        }
      }

      // 5. Idempotently insert public-domain catalog records, school materials, and physical copies
      for (const classic of PUBLIC_DOMAIN_CLASSICS) {
        const existingCatalog = await tx
          .select({ id: catalogRecords.id })
          .from(catalogRecords)
          .where(
            and(
              eq(catalogRecords.isbn, classic.isbn),
              eq(catalogRecords.title, classic.title),
            ),
          )
          .limit(1);

        let catalogRecordId = existingCatalog[0]?.id;
        if (!catalogRecordId) {
          const [insertedCatalog] = await tx
            .insert(catalogRecords)
            .values({
              isbn: classic.isbn,
              title: classic.title,
              author: classic.author,
              publisher: classic.publisher,
              publicationYear: classic.publicationYear,
              editionNumber: classic.editionNumber,
              deweyCode: classic.deweyCode,
              materialType: "book",
              language: "tr",
            })
            .returning({ id: catalogRecords.id });

          if (!insertedCatalog) {
            throw new Error(`Failed to insert catalog record: ${classic.title}`);
          }
          catalogRecordId = insertedCatalog.id;
        }

        const existingMaterial = await tx
          .select({ id: schoolMaterials.id })
          .from(schoolMaterials)
          .where(
            and(
              eq(schoolMaterials.schoolId, school.id),
              eq(schoolMaterials.catalogRecordId, catalogRecordId),
              isNull(schoolMaterials.deletedAt),
            ),
          )
          .limit(1);

        let schoolMaterialId = existingMaterial[0]?.id;
        if (!schoolMaterialId) {
          const [insertedMaterial] = await tx
            .insert(schoolMaterials)
            .values({
              schoolId: school.id,
              catalogRecordId,
              isLoanable: true,
            })
            .returning({ id: schoolMaterials.id });

          if (!insertedMaterial) {
            throw new Error(
              `Failed to insert school material for: ${classic.title}`,
            );
          }
          schoolMaterialId = insertedMaterial.id;
        }

        for (const copySpec of classic.copies) {
          const unitId = unitIdsByName.get(copySpec.unitName);
          if (!unitId) {
            throw new Error(`Unknown library unit in seed: ${copySpec.unitName}`);
          }

          const existingCopy = await tx
            .select({ id: copies.id })
            .from(copies)
            .where(
              and(
                eq(copies.schoolId, school.id),
                eq(copies.assetNumber, copySpec.assetNumber),
                isNull(copies.deletedAt),
              ),
            )
            .limit(1);

          if (existingCopy.length === 0) {
            await tx.insert(copies).values({
              schoolId: school.id,
              schoolMaterialId,
              unitId,
              assetNumber: copySpec.assetNumber,
              loanStatus: "available",
              condition: "good",
              notes: copySpec.notes,
            });
          }
        }
      }
    });

    console.log(
      `[farabi-seed] Pilot seed completed idempotently for ${PILOT_SCHOOL.name} (${PILOT_SCHOOL.code}).`,
    );
  } finally {
    await pool.end();
  }
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isDirectExecution) {
  runPilotSeed().catch((err: unknown) => {
    console.error("[farabi-seed] Seed failed:", err);
    process.exitCode = 1;
  });
}
