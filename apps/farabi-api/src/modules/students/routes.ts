import multipart from "@fastify/multipart";
import type { FastifyInstance } from "fastify";
import {
  STUDENT_IMPORT_MAX_FILE_BYTES,
  createStudentSchema,
  revokeCardSchema,
  studentCardsPdfQuerySchema,
  studentCardsPdfRequestSchema,
  studentImportCommitRequestSchema,
  studentsListQuerySchema,
  updateStudentSchema,
} from "@farabi/shared";
import type { FarabiDatabase } from "../../db/index";
import { AppError } from "../../errors";
import type { createAuthGuards } from "../../plugins/auth-guard";
import { parseUuidParam } from "../inventory-helpers";
import {
  buildStudentImportTemplate,
  commitStudentImport,
  previewStudentImportWorkbook,
} from "./import-service";
import {
  createStudent,
  generateStudentCardsPdf,
  getMyLibraryCard,
  getStudentProfile,
  issueStudentCard,
  listStudents,
  resetStudentPassword,
  revokeStudentCard,
  updateStudent,
} from "./service";

const XLSX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const ALLOWED_UPLOAD_MIMES = new Set([
  XLSX_MIME_TYPE,
  "application/octet-stream",
]);

interface RegisterStudentRoutesDeps {
  db: FarabiDatabase;
  guards: ReturnType<typeof createAuthGuards>;
}

const STAFF_ONLY_ROLES = ["school_admin", "librarian"] as const;

export async function registerStudentRoutes(
  app: FastifyInstance,
  deps: RegisterStudentRoutesDeps,
): Promise<void> {
  const { db, guards } = deps;

  // Student self-service card endpoint (strictly student role only)
  app.get(
    "/api/v1/me/library-card",
    {
      preHandler: [guards.requireAuth, guards.requireRole(["student"])],
    },
    async (req, reply) => {
      const result = await getMyLibraryCard(db, req.auth!);
      return reply
        .code(200)
        .header("Cache-Control", "no-store")
        .send(result);
    },
  );

  // Staff: list paginated students
  app.get(
    "/api/v1/students",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole([...STAFF_ONLY_ROLES]),
      ],
    },
    async (req, reply) => {
      const query = studentsListQuerySchema.parse(req.query);
      const result = await listStudents(db, req.auth!.schoolId, query);
      return reply.code(200).send(result);
    },
  );

  // Staff: create student
  app.post(
    "/api/v1/students",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole([...STAFF_ONLY_ROLES]),
      ],
    },
    async (req, reply) => {
      const body = createStudentSchema.parse(req.body);
      const result = await createStudent(db, req.auth!, body);
      return reply.code(201).send(result);
    },
  );

  // Staff: bulk student Excel import routes (registered before :id routes)
  await app.register(async (scoped) => {
    await scoped.register(multipart, {
      limits: {
        fileSize: STUDENT_IMPORT_MAX_FILE_BYTES,
        files: 1,
        fields: 5,
      },
    });

    scoped.get(
      "/api/v1/students/import/template",
      {
        preHandler: [
          guards.requireAuth,
          guards.requireRole([...STAFF_ONLY_ROLES]),
        ],
      },
      async (_req, reply) => {
        const { buffer, filename } = await buildStudentImportTemplate();
        return reply
          .code(200)
          .header("Content-Type", XLSX_MIME_TYPE)
          .header("Content-Disposition", `attachment; filename="${filename}"`)
          .header("X-Content-Type-Options", "nosniff")
          .header("Cache-Control", "no-store")
          .send(buffer);
      },
    );

    scoped.post(
      "/api/v1/students/import/preview",
      {
        preHandler: [
          guards.requireAuth,
          guards.requireRole([...STAFF_ONLY_ROLES]),
        ],
      },
      async (req, reply) => {
        const file = await req.file().catch((err: unknown) => {
          if (
            typeof err === "object" &&
            err !== null &&
            "code" in err &&
            err.code === "FST_REQ_FILE_TOO_LARGE"
          ) {
            throw new AppError(
              413,
              "FILE_TOO_LARGE",
              "Excel dosyası en fazla 5 MB olabilir.",
            );
          }
          throw new AppError(
            400,
            "INVALID_UPLOAD",
            "Dosya yükleme isteği işlenemedi. Lütfen tek bir .xlsx dosyası gönderin.",
          );
        });

        if (!file) {
          throw new AppError(
            400,
            "FILE_REQUIRED",
            "Önizleme için bir .xlsx dosyası seçilmelidir.",
          );
        }

        const lowerName = file.filename.trim().toLowerCase();
        const lowerMime = file.mimetype.trim().toLowerCase();
        if (
          !lowerName.endsWith(".xlsx") ||
          !ALLOWED_UPLOAD_MIMES.has(lowerMime)
        ) {
          file.file.resume();
          throw new AppError(
            400,
            "INVALID_FILE_TYPE",
            "Yalnızca .xlsx biçimindeki Excel dosyaları kabul edilir.",
          );
        }

        let buffer: Buffer;
        try {
          buffer = await file.toBuffer();
        } catch {
          throw new AppError(
            413,
            "FILE_TOO_LARGE",
            "Excel dosyası en fazla 5 MB olabilir.",
          );
        }

        if (file.file.truncated) {
          throw new AppError(
            413,
            "FILE_TOO_LARGE",
            "Excel dosyası en fazla 5 MB olabilir.",
          );
        }

        if (buffer.length === 0) {
          throw new AppError(
            400,
            "EMPTY_FILE",
            "Yüklenen Excel dosyası boş.",
          );
        }

        const preview = await previewStudentImportWorkbook(
          db,
          req.auth!.schoolId,
          buffer,
        );
        return reply.code(200).send(preview);
      },
    );

    scoped.post(
      "/api/v1/students/import/commit",
      {
        preHandler: [
          guards.requireAuth,
          guards.requireRole([...STAFF_ONLY_ROLES]),
        ],
      },
      async (req, reply) => {
        const body = studentImportCommitRequestSchema.parse(req.body);
        const result = await commitStudentImport(db, req.auth!, body);
        return reply.code(200).send(result);
      },
    );
  });

  // Staff: generate printable A4 student library card PDF via GET query filter
  app.get(
    "/api/v1/students/cards/pdf",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole([...STAFF_ONLY_ROLES]),
      ],
    },
    async (req, reply) => {
      const query = studentCardsPdfQuerySchema.parse(req.query ?? {});
      const { buffer, filename } = await generateStudentCardsPdf(
        db,
        req.auth!,
        query,
      );

      return reply
        .code(200)
        .header("Content-Type", "application/pdf")
        .header("Content-Disposition", `attachment; filename="${filename}"`)
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "no-store")
        .send(buffer);
    },
  );

  // Staff: generate printable A4 student library card PDF (registered before :id routes)
  app.post(
    "/api/v1/students/cards/pdf",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole([...STAFF_ONLY_ROLES]),
      ],
    },
    async (req, reply) => {
      const query = studentCardsPdfQuerySchema.parse(req.query ?? {});
      const parsedBody = studentCardsPdfRequestSchema.parse(req.body ?? {});
      const { buffer, filename } = await generateStudentCardsPdf(
        db,
        req.auth!,
        {
          ...parsedBody,
          gradeSection: parsedBody.gradeSection ?? query.gradeSection,
          grade: parsedBody.grade ?? query.grade,
          section: parsedBody.section ?? query.section,
        },
      );

      return reply
        .code(200)
        .header("Content-Type", "application/pdf")
        .header("Content-Disposition", `attachment; filename="${filename}"`)
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "no-store")
        .send(buffer);
    },
  );

  // Staff: student profile with masked card history and active loans
  app.get(
    "/api/v1/students/:id",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole([...STAFF_ONLY_ROLES]),
      ],
    },
    async (req, reply) => {
      const params = req.params as { id: string };
      const studentId = parseUuidParam(params.id, "öğrenci");
      const result = await getStudentProfile(db, req.auth!.schoolId, studentId);
      return reply.code(200).send(result);
    },
  );

  // Staff: update student metadata or active status
  app.patch(
    "/api/v1/students/:id",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole([...STAFF_ONLY_ROLES]),
      ],
    },
    async (req, reply) => {
      const params = req.params as { id: string };
      const studentId = parseUuidParam(params.id, "öğrenci");
      const body = updateStudentSchema.parse(req.body);
      const result = await updateStudent(db, req.auth!, studentId, body);
      return reply.code(200).send(result);
    },
  );

  // Staff: atomically issue or rotate a student's library card
  app.post(
    "/api/v1/students/:id/cards/issue",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole([...STAFF_ONLY_ROLES]),
      ],
    },
    async (req, reply) => {
      const params = req.params as { id: string };
      const studentId = parseUuidParam(params.id, "öğrenci");
      const result = await issueStudentCard(db, req.auth!, studentId);
      return reply
        .code(201)
        .header("Cache-Control", "no-store")
        .send(result);
    },
  );

  // Staff: explicitly revoke an active library card
  app.post(
    "/api/v1/students/:id/cards/:cardId/revoke",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole([...STAFF_ONLY_ROLES]),
      ],
    },
    async (req, reply) => {
      const params = req.params as { id: string; cardId: string };
      const studentId = parseUuidParam(params.id, "öğrenci");
      const cardId = parseUuidParam(params.cardId, "kart");
      const body = revokeCardSchema.parse(req.body ?? {});
      const result = await revokeStudentCard(
        db,
        req.auth!,
        studentId,
        cardId,
        body,
      );
      return reply.code(200).send(result);
    },
  );

  // Staff: one-time student password reset / account activation
  app.post(
    "/api/v1/students/:id/reset-password",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole([...STAFF_ONLY_ROLES]),
      ],
    },
    async (req, reply) => {
      const params = req.params as { id: string };
      const studentId = parseUuidParam(params.id, "öğrenci");
      const result = await resetStudentPassword(db, req.auth!, studentId);
      return reply
        .code(200)
        .header("Cache-Control", "no-store")
        .send(result);
    },
  );
}
