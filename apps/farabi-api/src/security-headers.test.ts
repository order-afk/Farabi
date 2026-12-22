import { describe, expect, it } from "vitest";
import { buildApp } from "./app";
import { loadConfig } from "./config";
import type { FarabiDatabase } from "./db/index";

describe("API security headers", () => {
  it.each([
    ["GET", "/health", 503],
    ["GET", "/api/v1/catalog", 401],
    ["GET", "/api/v1/yok", 404],
    ["POST", "/api/v1/auth/login", 400],
  ] as const)("%s %s (%i) allows nothing to run or be framed", async (method, url, status) => {
    const app = await buildApp({
      config: loadConfig({
        NODE_ENV: "test",
        DATABASE_URL: "postgresql://unused",
        JWT_ACCESS_SECRET: "test-access-secret-with-at-least-32-characters",
        JWT_REFRESH_SECRET: "test-refresh-secret-with-at-least-32-characters",
        CORS_ORIGINS: "http://localhost:5173",
        API_PORT: "3000",
      }),
      // Without a database every query fails; the headers have to be there all the same.
      db: {} as FarabiDatabase,
    });
    const response = await app.inject({ method, url, payload: method === "POST" ? {} : undefined });
    await app.close();

    expect(response.statusCode).toBe(status);
    expect(response.headers["content-security-policy"]).toBe(
      "default-src 'none';base-uri 'none';form-action 'none';frame-ancestors 'none'",
    );
    expect(response.headers["x-frame-options"]).toBe("DENY");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
  });
});
