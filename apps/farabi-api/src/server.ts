import { startServer } from "./start-server";

startServer().catch((err: unknown) => {
  console.error("[farabi-api] Failed to start server:", err);
  process.exit(1);
});
