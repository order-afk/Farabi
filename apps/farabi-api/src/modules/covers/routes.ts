import type { FastifyInstance } from "fastify";
import { coverBackfillActionSchema } from "@farabi/shared";
import type { FarabiDatabase } from "../../db/index";
import { AppError } from "../../errors";
import type { createAuthGuards } from "../../plugins/auth-guard";
import {
  changeCoverBackfill,
  getCoverBackfill,
  startCoverBackfill,
} from "./backfill-service";
import type { CoverWorker } from "./worker";

interface RegisterCoverRoutesDeps {
  db: FarabiDatabase;
  guards: ReturnType<typeof createAuthGuards>;
  /** Whether the server may use the internet at all. */
  online: boolean;
  worker: CoverWorker;
}

const PATH = "/api/v1/inventory/cover-backfill";

export async function registerCoverRoutes(
  app: FastifyInstance,
  { db, guards, online, worker }: RegisterCoverRoutesDeps,
): Promise<void> {
  const adminOnly = {
    preHandler: [guards.requireAuth, guards.requireRole(["school_admin"])],
  };
  const requireInternet = () => {
    if (!online) {
      throw new AppError(
        409,
        "COVER_BACKFILL_DISABLED",
        "Bu sunucuda internetten kitap bilgisi alma kapalı.",
      );
    }
  };

  app.get(
    PATH,
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    (req) => getCoverBackfill(db, req.auth!.schoolId, online),
  );

  app.post(PATH, adminOnly, async (req, reply) => {
    requireInternet();
    await startCoverBackfill(db, req.auth!);
    worker.retryNow();
    return reply
      .code(201)
      .send(await getCoverBackfill(db, req.auth!.schoolId, online));
  });

  app.patch(PATH, adminOnly, async (req) => {
    const { action } = coverBackfillActionSchema.parse(req.body);
    if (action === "resume") requireInternet();
    await changeCoverBackfill(db, req.auth!, action);
    if (action === "resume") worker.retryNow();
    return getCoverBackfill(db, req.auth!.schoolId, online);
  });
}
