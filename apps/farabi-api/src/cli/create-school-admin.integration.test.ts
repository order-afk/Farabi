import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../app";
import { loadConfig } from "../config";

const API_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MIGRATIONS_DIR = path.join(API_ROOT, "../../database/migrations");
const PASSWORD = "Sentetik-Parola-2026!";

const ANSWERS = {
  schoolCode: "syn-lise-01",
  schoolName: "Sentetik Anadolu Lisesi",
  city: "Düzce",
  district: "Merkez",
  username: "Okul.Yoneticisi",
  fullName: "Sentetik Yönetici",
  password: PASSWORD,
  passwordAgain: PASSWORD,
};

interface CliResult {
  readonly code: number | null;
  readonly output: string;
}

/** Runs the exact command documented for the production container. */
function runCli(
  databaseUrl: string,
  overrides: Partial<typeof ANSWERS> = {},
): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "./node_modules/.bin/tsx",
      ["src/cli/create-school-admin.ts"],
      {
        cwd: API_ROOT,
        env: {
          PATH: process.env.PATH,
          NODE_ENV: "production",
          DATABASE_URL: databaseUrl,
        },
      },
    );
    let output = "";
    child.stdout.on("data", (chunk) => (output += String(chunk)));
    child.stderr.on("data", (chunk) => (output += String(chunk)));
    child.stdin.on("error", () => undefined); // CLI may exit before reading all answers
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, output }));
    child.stdin.end(
      `${Object.values({ ...ANSWERS, ...overrides }).join("\n")}\n`,
    );
  });
}

describe("create-school-admin ops command (empty PostgreSQL 16 database)", () => {
  const dbName = `farabi_bootstrap_${randomUUID().slice(0, 8)}`;
  const baseUrl = process.env.DATABASE_URL ?? "";
  let databaseUrl = "";
  let maintenance: pg.Pool;
  let pool: pg.Pool;

  async function counts(): Promise<Record<string, number>> {
    const { rows } = await pool.query<Record<string, number>>(
      `SELECT (SELECT count(*)::int FROM schools) AS schools,
              (SELECT count(*)::int FROM users) AS users,
              (SELECT count(*)::int FROM memberships) AS memberships`,
    );
    return rows[0]!;
  }

  beforeAll(async () => {
    if (!baseUrl) {
      throw new Error("DATABASE_URL is required for this integration test.");
    }
    maintenance = new pg.Pool({ connectionString: baseUrl, max: 1 });
    await maintenance.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(baseUrl);
    url.pathname = `/${dbName}`;
    databaseUrl = url.toString();
    pool = new pg.Pool({ connectionString: databaseUrl, max: 2 });
    const files = (await readdir(MIGRATIONS_DIR))
      .filter((f) => f.endsWith(".sql"))
      .sort();
    for (const file of files) {
      await pool.query(await readFile(path.join(MIGRATIONS_DIR, file), "utf8"));
    }
  });

  beforeEach(async () => {
    await pool.query("TRUNCATE schools, users CASCADE");
  });

  afterAll(async () => {
    await pool?.end();
    // Not WITH (FORCE): pool.end() returns before its connections have closed, and killing one of
    // them is an uncaught error. A plain DROP waits up to 5 seconds for them.
    await maintenance?.query(`DROP DATABASE IF EXISTS ${dbName}`);
    await maintenance?.end();
  });

  it("creates a school and an admin who can log in with admin rights", async () => {
    const result = await runCli(databaseUrl);
    expect(result.output).toContain("okul.yoneticisi");
    expect(result.code).toBe(0);
    expect(result.output).not.toContain(PASSWORD);

    const app = await buildApp({
      config: loadConfig({
        NODE_ENV: "test",
        DATABASE_URL: databaseUrl,
        JWT_ACCESS_SECRET: "test-jwt-access-secret-minimum-32-characters!!",
        JWT_REFRESH_SECRET: "test-jwt-refresh-secret-minimum-32-characters!!",
        CORS_ORIGINS: "http://localhost:5173",
        API_PORT: "3000",
      }),
      logger: false,
    });
    try {
      const login = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        payload: {
          schoolCode: "SYN-LISE-01",
          username: "okul.yoneticisi",
          password: PASSWORD,
        },
      });
      expect(login.statusCode).toBe(200);
      const body = login.json<{ accessToken: string; user: { role: string } }>();
      expect(body.user.role).toBe("school_admin");
      const ping = await app.inject({
        method: "GET",
        url: "/api/v1/admin/ping",
        headers: { authorization: `Bearer ${body.accessToken}` },
      });
      expect(ping.statusCode).toBe(200);
    } finally {
      await app.close();
    }

    const { rows } = await pool.query(
      "SELECT action, metadata_json FROM audit_logs WHERE action <> 'AUTH_LOGIN'",
    );
    expect(rows).toEqual([
      { action: "SCHOOL_ADMIN_BOOTSTRAPPED", metadata_json: {} },
    ]);
  });

  it("refuses to run when any admin exists, even a deactivated one", async () => {
    expect((await runCli(databaseUrl)).code).toBe(0);
    await pool.query("UPDATE memberships SET is_active = false");

    const second = await runCli(databaseUrl, {
      schoolCode: "SYN-LISE-02",
      username: "ikinci.yonetici",
    });

    expect(second.code).toBe(1);
    expect(second.output).toContain("zaten bir okul yöneticisi");
    expect(await counts()).toEqual({ schools: 1, users: 1, memberships: 1 });
  });

  it("creates only one admin when two runs race", async () => {
    const results = await Promise.all([
      runCli(databaseUrl),
      runCli(databaseUrl, {
        schoolCode: "SYN-LISE-02",
        username: "ikinci.yonetici",
      }),
    ]);

    expect(results.map((r) => r.code).sort()).toEqual([0, 1]);
    expect(await counts()).toEqual({ schools: 1, users: 1, memberships: 1 });
  });

  it.each([
    ["a weak password", { password: "zayif", passwordAgain: "zayif" }],
    ["mismatched passwords", { passwordAgain: "Baska-Parola-2026!" }],
    ["an invalid school code", { schoolCode: "okul kodu" }],
  ])("writes nothing for %s", async (_label, overrides) => {
    const result = await runCli(databaseUrl, overrides);

    expect(result.code).toBe(1);
    expect(result.output).toContain("HATA:");
    expect(await counts()).toEqual({ schools: 0, users: 0, memberships: 0 });
  });
});
