import type { FastifyInstance } from "fastify";
import {
  clearanceReportQuerySchema,
  monthlyReadersQuerySchema,
  reportsOverviewQuerySchema,
} from "@farabi/shared";
import type { FarabiDatabase } from "../../db/index";
import type { createAuthGuards } from "../../plugins/auth-guard";
import {
  generateMonthlyReadersPdf,
  getMonthlyReadersReport,
} from "./monthly-readers-service";
import {
  exportClearanceReportWorkbook,
  exportOverdueReportWorkbook,
  getClearanceReport,
  getReportsOverview,
} from "./service";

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

  app.get(
    "/api/v1/reports/clearance",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const query = clearanceReportQuerySchema.parse(req.query ?? {});
      const report = await getClearanceReport(db, req.auth!.schoolId, query);
      return reply.code(200).header("Cache-Control", "no-store").send(report);
    },
  );

  app.get(
    "/api/v1/reports/clearance/export",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const query = clearanceReportQuerySchema.parse(req.query ?? {});
      const { buffer, filename } = await exportClearanceReportWorkbook(
        db,
        req.auth!,
        query,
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

  app.get(
    "/api/v1/reports/monthly-readers",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const query = monthlyReadersQuerySchema.parse(req.query ?? {});
      const report = await getMonthlyReadersReport(
        db,
        req.auth!.schoolId,
        query.month,
      );
      return reply.code(200).header("Cache-Control", "no-store").send(report);
    },
  );

  app.get(
    "/api/v1/reports/monthly-readers/pdf",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const query = monthlyReadersQuerySchema.parse(req.query ?? {});
      const { buffer, filename } = await generateMonthlyReadersPdf(
        db,
        req.auth!,
        query.month,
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
}
