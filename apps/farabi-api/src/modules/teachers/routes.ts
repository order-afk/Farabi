import type { FastifyInstance } from "fastify";
import {
  createTeacherSchema,
  teacherAccountsListQuerySchema,
  updateTeacherSchema,
} from "@farabi/shared";
import type { FarabiDatabase } from "../../db/index";
import type { createAuthGuards } from "../../plugins/auth-guard";
import { parseUuidParam } from "../inventory-helpers";
import {
  createTeacher,
  listTeacherAccounts,
  resetTeacherPassword,
  setTeacherActive,
} from "./service";

interface RegisterTeacherRoutesDeps {
  db: FarabiDatabase;
  guards: ReturnType<typeof createAuthGuards>;
}

export async function registerTeacherRoutes(
  app: FastifyInstance,
  { db, guards }: RegisterTeacherRoutesDeps,
): Promise<void> {
  const staffOnly = {
    preHandler: [
      guards.requireAuth,
      guards.requireRole(["school_admin", "librarian"]),
    ],
  };

  app.get("/api/v1/teachers", staffOnly, async (req, reply) => {
    const query = teacherAccountsListQuerySchema.parse(req.query);
    return reply
      .code(200)
      .send(await listTeacherAccounts(db, req.auth!.schoolId, query));
  });

  app.post("/api/v1/teachers", staffOnly, async (req, reply) => {
    const input = createTeacherSchema.parse(req.body);
    const created = await createTeacher(db, req.auth!, input);
    return reply.code(201).header("Cache-Control", "no-store").send(created);
  });

  app.patch("/api/v1/teachers/:userId", staffOnly, async (req, reply) => {
    const { userId } = req.params as { userId: string };
    const teacherUserId = parseUuidParam(userId, "öğretmen");
    const { isActive } = updateTeacherSchema.parse(req.body);
    return reply
      .code(200)
      .send(await setTeacherActive(db, req.auth!, teacherUserId, isActive));
  });

  app.post(
    "/api/v1/teachers/:userId/reset-password",
    staffOnly,
    async (req, reply) => {
      const { userId } = req.params as { userId: string };
      const teacherUserId = parseUuidParam(userId, "öğretmen");
      const issued = await resetTeacherPassword(db, req.auth!, teacherUserId);
      return reply.code(200).header("Cache-Control", "no-store").send(issued);
    },
  );
}
