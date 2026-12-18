import type { FastifyInstance } from "fastify";
import { labelPdfRequestSchema } from "@farabi/shared";
import type { FarabiDatabase } from "../../db/index";
import type { createAuthGuards } from "../../plugins/auth-guard";
import { generateLabelsPdf } from "./service";

interface RegisterLabelRoutesDeps {
  db: FarabiDatabase;
  guards: ReturnType<typeof createAuthGuards>;
}

export async function registerLabelRoutes(
  app: FastifyInstance,
  deps: RegisterLabelRoutesDeps,
): Promise<void> {
  const { db, guards } = deps;

  app.post(
    "/api/v1/labels/pdf",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const body = labelPdfRequestSchema.parse(req.body ?? {});
      const { buffer, filename } = await generateLabelsPdf(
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
}
