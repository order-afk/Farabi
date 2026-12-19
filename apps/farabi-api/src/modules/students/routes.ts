import type { FastifyInstance } from "fastify";
import {
  createStudentSchema,
  revokeCardSchema,
  studentCardsPdfRequestSchema,
  studentsListQuerySchema,
  updateStudentSchema,
} from "@farabi/shared";
import type { FarabiDatabase } from "../../db/index";
import type { createAuthGuards } from "../../plugins/auth-guard";
import { parseUuidParam } from "../inventory-helpers";
import {
  createStudent,
  generateStudentCardsPdf,
  getMyLibraryCard,
  getStudentProfile,
  issueStudentCard,
  listStudents,
  revokeStudentCard,
  updateStudent,
} from "./service";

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
      const body = studentCardsPdfRequestSchema.parse(req.body ?? {});
      const { buffer, filename } = await generateStudentCardsPdf(
        db,
        req.auth!,
        body,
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
}
