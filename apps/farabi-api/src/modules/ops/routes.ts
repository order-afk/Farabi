import type { FastifyInstance } from "fastify";
import {
  auditFeedQuerySchema,
  updateSchoolLogoInputSchema,
  updateSchoolPolicySchema,
} from "@farabi/shared";
import type { FarabiDatabase } from "../../db/index";
import type { createAuthGuards } from "../../plugins/auth-guard";
import {
  exportSchoolBackupSnapshot,
  getBackupStatus,
  getSchoolPolicy,
  listAuditFeed,
  removeSchoolLogo,
  updateSchoolLogo,
  updateSchoolPolicy,
} from "./service";

interface RegisterOpsRoutesDeps {
  db: FarabiDatabase;
  guards: ReturnType<typeof createAuthGuards>;
}

export async function registerOpsRoutes(
  app: FastifyInstance,
  deps: RegisterOpsRoutesDeps,
): Promise<void> {
  const { db, guards } = deps;

  app.get(
    "/api/v1/ops/policy",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const response = await getSchoolPolicy(db, req.auth!.schoolId);
      return reply.code(200).send(response);
    },
  );

  app.patch(
    "/api/v1/ops/policy",
    {
      preHandler: [guards.requireAuth, guards.requireRole(["school_admin"])],
    },
    async (req, reply) => {
      const body = updateSchoolPolicySchema.parse(req.body);
      const response = await updateSchoolPolicy(db, req.auth!, body);
      return reply.code(200).send(response);
    },
  );

  app.put(
    "/api/v1/ops/school-logo",
    {
      preHandler: [guards.requireAuth, guards.requireRole(["school_admin"])],
    },
    async (req, reply) => {
      const body = updateSchoolLogoInputSchema.parse(req.body);
      const response = await updateSchoolLogo(db, req.auth!, body.dataUrl);
      return reply.code(200).send(response);
    },
  );

  app.delete(
    "/api/v1/ops/school-logo",
    {
      preHandler: [guards.requireAuth, guards.requireRole(["school_admin"])],
    },
    async (req, reply) => {
      const response = await removeSchoolLogo(db, req.auth!);
      return reply.code(200).send(response);
    },
  );

  app.get(
    "/api/v1/ops/audit-logs",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const query = auditFeedQuerySchema.parse(req.query);
      const response = await listAuditFeed(db, req.auth!.schoolId, query.limit);
      return reply.code(200).send(response);
    },
  );

  app.get(
    "/api/v1/ops/backup/status",
    {
      preHandler: [guards.requireAuth, guards.requireRole(["school_admin"])],
    },
    async (_req, reply) => reply.code(200).send(await getBackupStatus(db)),
  );

  app.get(
    "/api/v1/ops/backup/snapshot",
    {
      preHandler: [guards.requireAuth, guards.requireRole(["school_admin"])],
    },
    async (req, reply) => {
      const { json, filename } = await exportSchoolBackupSnapshot(
        db,
        req.auth!,
      );
      return reply
        .code(200)
        .header("Content-Type", "application/json; charset=utf-8")
        .header("Content-Disposition", `attachment; filename="${filename}"`)
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "no-store")
        .send(json);
    },
  );
}
