import type { FastifyInstance } from "fastify";
import { reportsOverviewQuerySchema } from "@farabi/shared";
import type { FarabiDatabase } from "../../db/index";
import type { createAuthGuards } from "../../plugins/auth-guard";
import { exportOverdueReportWorkbook, getReportsOverview } from "./service";

interface RegisterReportsRoutesDeps {
  db: FarabiDatabase;
  guards: ReturnType<typeof createAuthGuards>;
}

const XLSX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export async function registerReportsRoutes(
  app: FastifyInstance,
  deps: RegisterReportsRoutesDeps,
): Promise<void> {
  const { db, guards } = deps;

  app.get(
    "/api/v1/reports/overview",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const query = reportsOverviewQuerySchema.parse(req.query);
      const overview = await getReportsOverview(
        db,
        req.auth!.schoolId,
        query.period,
      );
      return reply.code(200).send(overview);
    },
  );

  app.get(
    "/api/v1/reports/overdue/export",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const { buffer, filename } = await exportOverdueReportWorkbook(
        db,
        req.auth!,
      );
      return reply
        .code(200)
        .header("Content-Type", XLSX_MIME_TYPE)
        .header("Content-Disposition", `attachment; filename="${filename}"`)
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "no-store")
        .send(buffer);
    },
  );
}
