import { and, asc, eq, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
  barcodeLookupRequestSchema,
  parseBarcode,
  type BarcodeLookupResponse,
  type StudentCardDeskSummary,
} from "@farabi/shared";
import {
  catalogRecords,
  copies,
  libraryCards,
  libraryUnits,
  schoolMaterials,
  shelfLocations,
  students,
  type FarabiDatabase,
} from "../../db/index";
import { AppError } from "../../errors";
import type { createAuthGuards } from "../../plugins/auth-guard";
import {
  COPY_DETAIL_SELECT_FIELDS,
  MATERIAL_SUMMARY_SELECT_FIELDS,
  getCopyCountsByMaterialIds,
  mapCopyDetailDto,
  mapMaterialSummaryDto,
} from "../inventory-helpers";
import {
  toAssistantCopyView,
  toAssistantStudentView,
} from "../student-assistant-view";

interface RegisterBarcodeRoutesDeps {
  db: FarabiDatabase;
  guards: ReturnType<typeof createAuthGuards>;
}

const SENSITIVE_UNKNOWN_RE = /^(frb_card_|fc-)/i;
const POTENTIAL_TCKN_RE = /^\d{11}$/;

function isSensitiveUnknownCode(input: string): boolean {
  const trimmed = input.trim();
  return SENSITIVE_UNKNOWN_RE.test(trimmed) || POTENTIAL_TCKN_RE.test(trimmed);
}

function sanitizeUnknownRawCode(input: string): string {
  const trimmed = input.trim();
  if (isSensitiveUnknownCode(trimmed)) {
    return "[GİZLENDİ]";
  }
  if (trimmed.length > 64) {
    return `${trimmed.slice(0, 64)}…`;
  }
  return trimmed;
}

function formatUnknownBarcodeMessage(reason: string): string {
  if (reason === "INVALID_ISBN13_CHECKSUM") {
    return "Geçersiz ISBN-13 kontrol basamağı. Lütfen barkodu tekrar okutun.";
  }
  return reason;
}

export async function registerBarcodeRoutes(
  app: FastifyInstance,
  deps: RegisterBarcodeRoutesDeps,
): Promise<void> {
  const { db, guards } = deps;

  // POST so that student card tokens never appear in a URL, browser history or access log.
  app.post(
    "/api/v1/barcode/lookup",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian", "student_assistant"]),
      ],
    },
    async (req, reply) => {
      const body = barcodeLookupRequestSchema.parse(req.body);
      const { schoolId, role } = req.auth!;
      const isAssistant = role === "student_assistant";
      const parsed = parseBarcode(body.code);

      if (parsed.kind === "ISBN_13") {
        const materialRows = await db
          .select(MATERIAL_SUMMARY_SELECT_FIELDS)
          .from(schoolMaterials)
          .innerJoin(
            catalogRecords,
            eq(catalogRecords.id, schoolMaterials.catalogRecordId),
          )
          .where(
            and(
              eq(schoolMaterials.schoolId, schoolId),
              isNull(schoolMaterials.deletedAt),
              eq(catalogRecords.isbn, parsed.normalized),
            ),
          )
          .orderBy(asc(catalogRecords.title));

        const countsMap = await getCopyCountsByMaterialIds(
          db,
          schoolId,
          materialRows.map((r) => r.schoolMaterialId),
        );

        const response: BarcodeLookupResponse = {
          kind: "ISBN_13",
          normalizedCode: parsed.normalized,
          materials: materialRows.map((row) =>
            mapMaterialSummaryDto(row, countsMap.get(row.schoolMaterialId)),
          ),
        };
        return reply.code(200).send(response);
      }

      if (
        parsed.kind === "ASSET_CODE" &&
        !isSensitiveUnknownCode(body.code)
      ) {
        const [copyRow] = await db
          .select(COPY_DETAIL_SELECT_FIELDS)
          .from(copies)
          .innerJoin(
            schoolMaterials,
            and(
              eq(schoolMaterials.id, copies.schoolMaterialId),
              eq(schoolMaterials.schoolId, copies.schoolId),
            ),
          )
          .innerJoin(
            catalogRecords,
            eq(catalogRecords.id, schoolMaterials.catalogRecordId),
          )
          .innerJoin(
            libraryUnits,
            and(
              eq(libraryUnits.id, copies.unitId),
              eq(libraryUnits.schoolId, copies.schoolId),
            ),
          )
          .leftJoin(
            shelfLocations,
            and(
              eq(shelfLocations.id, copies.shelfLocationId),
              eq(shelfLocations.schoolId, copies.schoolId),
            ),
          )
          .where(
            and(
              eq(copies.schoolId, schoolId),
              eq(copies.assetNumber, parsed.normalized),
              isNull(copies.deletedAt),
            ),
          )
          .limit(1);

        const copy = copyRow ? mapCopyDetailDto(copyRow) : null;
        const response: BarcodeLookupResponse = {
          kind: "ASSET_CODE",
          normalizedCode: parsed.normalized,
          copy: isAssistant && copy ? toAssistantCopyView(copy) : copy,
        };
        return reply.code(200).send(response);
      }

      if (parsed.kind === "STUDENT_CARD") {
        const [cardRow] = await db
          .select({
            cardStatus: libraryCards.status,
            studentId: students.id,
            schoolNumber: students.schoolNumber,
            firstName: students.firstName,
            lastName: students.lastName,
            grade: students.grade,
            section: students.section,
            isActive: students.isActive,
          })
          .from(libraryCards)
          .innerJoin(
            students,
            and(
              eq(students.id, libraryCards.studentId),
              eq(students.schoolId, libraryCards.schoolId),
            ),
          )
          .where(
            and(
              eq(libraryCards.schoolId, schoolId),
              eq(libraryCards.cardToken, parsed.normalized),
            ),
          )
          .limit(1);

        if (!cardRow) {
          throw new AppError(
            404,
            "CARD_NOT_FOUND",
            "Bu öğrenci kartı okulunuzda kayıtlı değil.",
          );
        }

        if (cardRow.cardStatus === "revoked") {
          throw new AppError(
            403,
            "CARD_REVOKED",
            "Bu öğrenci kütüphane kartı iptal edilmiştir.",
          );
        }

        const student: StudentCardDeskSummary = {
          id: cardRow.studentId,
          schoolNumber: cardRow.schoolNumber,
          fullName: `${cardRow.firstName} ${cardRow.lastName}`.trim(),
          grade: cardRow.grade,
          section: cardRow.section,
          isActive: cardRow.isActive,
        };
        const response: BarcodeLookupResponse = {
          kind: "STUDENT_CARD",
          student: isAssistant ? toAssistantStudentView(student) : student,
        };
        return reply.code(200).send(response);
      }

      const unknownReason =
        parsed.kind === "UNKNOWN"
          ? formatUnknownBarcodeMessage(parsed.reason)
          : "Geçersiz veya hassas olabilecek barkod formatı.";

      const response: BarcodeLookupResponse = {
        kind: "UNKNOWN",
        rawCode: sanitizeUnknownRawCode(body.code),
        message: unknownReason,
      };
      return reply.code(200).send(response);
    },
  );
}
