import { buildApp, type BuildAppOptions } from "./app";
import { loadConfig } from "./config";
import { createDbClient } from "./db/index";
import { findPendingMigrations } from "./db/schema-version";

/** Tests may replace the parts that reach the internet. */
export async function startServer(
  overrides: Pick<BuildAppOptions, "bookMetadata" | "coverWorker"> = {},
): Promise<void> {
  const config = loadConfig();
  const { db, pool } = createDbClient(config.databaseUrl);

  // Docker restarts the container until the migrations are in place.
  const pendingMigrations = await findPendingMigrations(pool);
  if (pendingMigrations.length > 0) {
    throw new Error(
      `The database schema is older than this version (missing: ${pendingMigrations.join(", ")}). Run scripts/ops/setup-pardus.sh.`,
    );
  }

  const app = await buildApp({ config, db, pool, coverWorker: {}, ...overrides });

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    app.log.info({ signal }, "Shutting down FARABİ API server");
    try {
      await app.close();
      await pool.end();
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, "Error during FARABİ API shutdown");
      process.exit(1);
    }
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await app.listen({
    port: config.apiPort,
    host: config.apiHost,
  });
}
