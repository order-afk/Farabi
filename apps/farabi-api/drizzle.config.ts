import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "../../database/migrations",
  dbCredentials: {
    url:
      process.env.DATABASE_URL ??
      "postgresql://farabi:change_me_local_dev@127.0.0.1:5432/farabi",
  },
  strict: true,
  verbose: true,
});
