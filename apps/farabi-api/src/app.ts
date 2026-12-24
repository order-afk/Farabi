import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type RouteOptions,
} from "fastify";
import type pg from "pg";
import { ZodError } from "zod";
import {
  loadConfig,
  LOGGER_REDACT_PATHS,
  type ApiConfig,
} from "./config";
import {
  createDbClient,
  sql,
  type FarabiDatabase,
} from "./db/index";
import {
  AppError,
  formatErrorEnvelope,
  zodErrorToAppError,
} from "./errors";
import { LOG_SERIALIZERS } from "./logging";
import { registerAuthRoutes } from "./modules/auth/routes";
import { registerBarcodeRoutes } from "./modules/barcode/routes";
import {
  createBookMetadataClient,
  type BookMetadataClient,
} from "./modules/book-metadata/client";
import { registerCatalogRoutes } from "./modules/catalog/routes";
import { registerCirculationRoutes } from "./modules/circulation/routes";
import { registerCoverRoutes } from "./modules/covers/routes";
import { createCoverWorker, type CoverWorkerOptions } from "./modules/covers/worker";
import { registerCopyRoutes } from "./modules/copies/routes";
import { registerShelfRoutes } from "./modules/inventory/shelves-routes";
import { registerKioskRoutes } from "./modules/kiosk/routes";
import { registerLabelRoutes } from "./modules/labels/routes";
import { registerMebTransferRoutes } from "./modules/meb-transfer/routes";
import { registerOpsRoutes } from "./modules/ops/routes";
import { registerReadingRoutes } from "./modules/reading/routes";
import { registerReportsRoutes } from "./modules/reports/routes";
import { registerReservationRoutes } from "./modules/reservations/routes";
import { registerStudentRoutes } from "./modules/students/routes";
import { registerTeacherRoutes } from "./modules/teachers/routes";
import { registerUnitRoutes } from "./modules/units/routes";
import { createAuthGuards } from "./plugins/auth-guard";

export interface BuildAppOptions {
  config?: ApiConfig;
  db?: FarabiDatabase;
  pool?: pg.Pool;
  logger?: boolean;
  /** Replaces the client that asks Google Books and Open Library. */
  bookMetadata?: BookMetadataClient;
  /** Looks for covers in the background. Without this the app only notes what is to be done. */
  coverWorker?: CoverWorkerOptions;
  /** Receives log lines instead of stdout. */
  logStream?: { write(line: string): void };
  /** Called for every route as it is registered, so tests can check them all. */
  onRoute?: (route: Pick<RouteOptions, "method" | "url">) => void;
}

/**
 * Trusts only the peer connected to the API (the bundled nginx), so `req.ip` is the address
 * nginx saw and never an X-Forwarded-For entry supplied by the client.
 * Fastify treats a numeric `trustProxy` as "trust nobody", hence the function.
 */
function trustFirstHopOnly(_address: string, hop: number): boolean {
  return hop === 0;
}

export async function buildApp(
  opts: BuildAppOptions = {},
): Promise<FastifyInstance> {
  const config = opts.config ?? loadConfig();

  const ownsPool = !opts.db;
  let pool: pg.Pool | undefined = opts.pool;
  let db: FarabiDatabase;

  if (opts.db) {
    db = opts.db;
  } else {
    const client = createDbClient(config.databaseUrl);
    db = client.db;
    pool = client.pool;
  }

  const enableLogger = opts.logger ?? config.nodeEnv !== "test";

  const app = Fastify({
    trustProxy: config.trustProxy ? trustFirstHopOnly : false,
    logger: enableLogger
      ? {
          level: config.nodeEnv === "development" ? "debug" : "info",
          serializers: LOG_SERIALIZERS,
          redact: {
            paths: [...LOGGER_REDACT_PATHS],
            censor: "[REDACTED]",
          },
          ...(opts.logStream ? { stream: opts.logStream } : {}),
        }
      : false,
  });

  if (opts.onRoute) {
    app.addHook("onRoute", opts.onRoute);
  }

  if (ownsPool && pool) {
    const ownedPool = pool;
    app.addHook("onClose", async () => {
      await ownedPool.end();
    });
  }

  await app.register(helmet, {
    // The API serves data only; nothing it returns may run or be framed. The policy of the web
    // pages is in docker/nginx/security-headers.conf.
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
    frameguard: { action: "deny" },
  });

  const allowedOrigins = new Set(config.corsOrigins);
  await app.register(cors, {
    credentials: true,
    origin(origin, cb) {
      // Allow non-browser / same-origin requests with no Origin header.
      if (!origin || allowedOrigins.has(origin)) {
        cb(null, true);
        return;
      }
      cb(
        new AppError(
          403,
          "CORS_ORIGIN_DENIED",
          "Bu kaynak adresinden API erişimine izin verilmiyor.",
        ),
        false,
      );
    },
  });

  await app.register(cookie);

  await app.register(rateLimit, {
    global: false,
  });

  app.setNotFoundHandler((_req, reply) => {
    return reply
      .code(404)
      .send(
        formatErrorEnvelope("NOT_FOUND", "İstenen API uç noktası bulunamadı."),
      );
  });

  app.setErrorHandler((err: FastifyError | Error, req, reply) => {
    if (err instanceof AppError) {
      return reply
        .code(err.statusCode)
        .send(formatErrorEnvelope(err.code, err.message, err.details));
    }

    if (err instanceof ZodError) {
      const appErr = zodErrorToAppError(err);
      return reply
        .code(appErr.statusCode)
        .send(formatErrorEnvelope(appErr.code, appErr.message, appErr.details));
    }

    const statusCode =
      "statusCode" in err && typeof err.statusCode === "number"
        ? err.statusCode
        : 500;

    if (statusCode === 429) {
      return reply
        .code(429)
        .send(
          formatErrorEnvelope(
            "RATE_LIMITED",
            "Çok fazla deneme yapıldı. Lütfen kısa bir süre bekleyip tekrar deneyin.",
          ),
        );
    }

    if (statusCode >= 400 && statusCode < 500) {
      return reply
        .code(statusCode)
        .send(
          formatErrorEnvelope(
            "BAD_REQUEST",
            "Geçersiz istek gönderildi. Lütfen girdiğiniz bilgileri kontrol edin.",
          ),
        );
    }

    req.log.error({ err }, "Unhandled API error");
    return reply
      .code(500)
      .send(
        formatErrorEnvelope(
          "INTERNAL_SERVER_ERROR",
          "Sunucu tarafında beklenmeyen bir hata oluştu.",
        ),
      );
  });

  app.get("/health", async (req, reply) => {
    try {
      await db.execute(sql`SELECT 1`);
      return reply.code(200).send({ status: "ok", db: "up" });
    } catch (err) {
      req.log.error({ err }, "PostgreSQL health check failed");
      return reply.code(503).send({ status: "degraded", db: "down" });
    }
  });

  const guards = createAuthGuards({ db, config });
  const bookMetadata =
    opts.bookMetadata ??
    createBookMetadataClient({
      online: config.bookMetadataOnline,
      googleApiKey: config.googleBooksApiKey,
    });

  const coverWorker = createCoverWorker(
    { db, bookMetadata, log: app.log },
    opts.coverWorker,
  );
  if (opts.coverWorker) {
    app.addHook("onReady", async () => coverWorker.start());
    app.addHook("onClose", () => coverWorker.stop());
  }

  await registerAuthRoutes(app, { db, config, guards });
  await registerUnitRoutes(app, { db, guards });
  await registerCatalogRoutes(app, { db, guards, bookMetadata, coverWorker });
  await registerCoverRoutes(app, {
    db,
    guards,
    online: bookMetadata.online,
    worker: coverWorker,
  });
  await registerCopyRoutes(app, { db, guards });
  await registerBarcodeRoutes(app, { db, guards });
  await registerCirculationRoutes(app, { db, guards });
  await registerReservationRoutes(app, { db, guards });
  await registerMebTransferRoutes(app, { db, guards, coverWorker });
  await registerLabelRoutes(app, { db, guards });
  await registerStudentRoutes(app, { db, guards });
  await registerTeacherRoutes(app, { db, guards });
  await registerReportsRoutes(app, { db, guards });
  await registerReadingRoutes(app, { db, guards, bookMetadata });
  await registerOpsRoutes(app, { db, guards });
  await registerShelfRoutes(app, { db, guards });
  await registerKioskRoutes(app, { db });

  app.get(
    "/api/v1/admin/ping",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      return reply.code(200).send({
        status: "ok",
        schoolId: req.auth?.schoolId,
        role: req.auth?.role,
      });
    },
  );

  return app;
}
