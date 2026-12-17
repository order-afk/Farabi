import { buildApp } from "./app";
import { loadConfig } from "./config";
import { createDbClient } from "./db/index";

async function startServer(): Promise<void> {
  const config = loadConfig();
  const { db, pool } = createDbClient(config.databaseUrl);
  const app = await buildApp({ config, db, pool });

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

startServer().catch((err: unknown) => {
  console.error("[farabi-api] Failed to start server:", err);
  process.exit(1);
});
