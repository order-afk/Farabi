import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { BackupStatusResponse } from "@farabi/shared";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { buildApp } from "../app";
import { loadConfig } from "../config";
import { createDbClient, memberships, schools, users } from "../db/index";
import { hashPassword } from "../modules/auth/crypto";

const REPO_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const SHELF_ISOLATION = "0006_shelf_school_isolation.sql";

/**
 * Stands in for the Docker CLI only. Commands for the postgres container run for real, against the
 * test server; everything else is written to the log, so the order of the steps can be checked.
 */
const DOCKER_SHIM = `#!/bin/sh
echo "$*" >> "$DOCKER_LOG"
while [ $# -gt 0 ]; do
  case "$1" in
    exec) shift; break ;;
    version|build|up|stop|start|restart) exit 0 ;;
  esac
  shift
done
while [ "$1" = -T ] || [ "$1" = -e ]; do
  [ "$1" = -e ] && shift
  shift
done
[ "$1" = postgres ] || exit 0
shift
[ "$1" = "$FAILING_COMMAND" ] && { echo "sentetik hata" >&2; exit 1; }
exec "$@"
`;

describe("upgrade and restore drills (PostgreSQL 16)", { timeout: 60_000 }, () => {
  const serverUrl = new URL(process.env.DATABASE_URL ?? "postgresql://missing");
  let admin: pg.Client;
  let project: string;
  let database: string;

  const backupsDir = () => path.join(project, "backups");
  const migrationsDir = () => path.join(project, "database/migrations");
  const databaseUrl = () => {
    const url = new URL(serverUrl);
    url.pathname = `/${database}`;
    return url.toString();
  };

  function run(command: string, args: string[], extraEnv: NodeJS.ProcessEnv = {}) {
    const result = spawnSync(command, args, {
      cwd: project,
      encoding: "utf8",
      input: "",
      env: {
        PATH: `${project}/bin:${process.env.PATH}`,
        DOCKER_LOG: path.join(project, "docker.log"),
        PGHOST: serverUrl.hostname,
        PGPORT: serverUrl.port || "5432",
        PGUSER: decodeURIComponent(serverUrl.username),
        PGPASSWORD: decodeURIComponent(serverUrl.password),
        ...extraEnv,
      },
    });
    return { ...result, output: `${result.stdout}\n${result.stderr}` };
  }

  const setup = (env?: NodeJS.ProcessEnv) =>
    run("bash", ["scripts/ops/setup-pardus.sh"], env);
  const restore = (dump: string, args: string[] = [], env?: NodeJS.ProcessEnv) =>
    run("bash", ["scripts/ops/restore-db.sh", dump, "--yes", ...args], env);

  function backup(): string {
    const before = new Set(dumps());
    const result = run("bash", ["scripts/ops/backup-db.sh"]);
    expect(result.status, result.output).toBe(0);
    return path.join(backupsDir(), dumps().find((file) => !before.has(file))!);
  }

  function dumps(): string[] {
    return existsSync(backupsDir())
      ? readdirSync(backupsDir()).filter((file) => file.endsWith(".dump"))
      : [];
  }

  /** The Docker commands of the last script, without the options they all share. */
  function dockerSteps(): string[] {
    return readFileSync(path.join(project, "docker.log"), "utf8")
      .trim()
      .split("\n")
      .map((line) => line.replace(/^compose .*--env-file \S+ /, ""));
  }

  const resetDockerLog = () => writeFileSync(path.join(project, "docker.log"), "");

  /** What decides whether the database is untouched: every object and every row. */
  function databaseContents(): string {
    const result = run("pg_dump", ["-d", database]);
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.replace(/^\\(un)?restrict .*$/gm, "");
  }

  async function query<T extends pg.QueryResultRow>(sql: string): Promise<T[]> {
    const client = new pg.Client({ connectionString: databaseUrl() });
    await client.connect();
    try {
      return (await client.query<T>(sql)).rows;
    } finally {
      await client.end();
    }
  }

  const schoolCodes = async () =>
    (await query<{ code: string }>("SELECT code FROM schools ORDER BY code")).map(
      (row) => row.code,
    );
  const addSchool = (code: string) =>
    query(
      `INSERT INTO schools (code, name, city, district) VALUES ('${code}', 'Sentetik Okul', 'Düzce', 'Merkez')`,
    );
  const appliedMigrations = async () =>
    (
      await query<{ filename: string }>(
        "SELECT filename FROM schema_migrations ORDER BY filename",
      )
    ).map((row) => row.filename);
  const databasesOfThisTest = async () =>
    (
      await admin.query<{ datname: string }>(
        "SELECT datname FROM pg_database WHERE starts_with(datname, $1)",
        [database],
      )
    ).rows.map((row) => row.datname);

  const repoMigrations = readdirSync(path.join(REPO_ROOT, "database/migrations"))
    .filter((file) => file.endsWith(".sql"))
    .sort();

  function installMigrations(files: string[]) {
    rmSync(migrationsDir(), { recursive: true, force: true });
    mkdirSync(migrationsDir(), { recursive: true });
    for (const file of files) {
      cpSync(
        path.join(REPO_ROOT, "database/migrations", file),
        path.join(migrationsDir(), file),
      );
    }
  }

  /** A school that runs the release before the shelf constraints. */
  async function installOldRelease() {
    installMigrations(repoMigrations.filter((file) => file < SHELF_ISOLATION));
    const result = setup();
    expect(result.status, result.output).toBe(0);
    await addSchool("ESKI");
    resetDockerLog();
  }

  async function installCurrentRelease() {
    installMigrations(repoMigrations);
    const result = setup();
    expect(result.status, result.output).toBe(0);
    resetDockerLog();
  }

  beforeAll(async () => {
    const url = new URL(serverUrl);
    url.pathname = "/postgres";
    admin = new pg.Client({ connectionString: url.toString() });
    await admin.connect();
  });

  afterAll(async () => {
    await admin.end();
  });

  beforeEach(async () => {
    database = `farabi_ops_${randomBytes(5).toString("hex")}`;
    await admin.query(`CREATE DATABASE ${database}`);
    project = mkdtempSync(path.join(tmpdir(), "farabi-ops-"));
    cpSync(
      path.join(REPO_ROOT, "scripts/ops"),
      path.join(project, "scripts/ops"),
      { recursive: true },
    );
    writeFileSync(
      path.join(project, ".env.lan"),
      `POSTGRES_DB=${database}\nPOSTGRES_USER=${decodeURIComponent(serverUrl.username)}\n`,
    );
    mkdirSync(path.join(project, "bin"));
    writeFileSync(path.join(project, "bin/docker"), DOCKER_SHIM);
    chmodSync(path.join(project, "bin/docker"), 0o755);
  });

  afterEach(async () => {
    rmSync(project, { recursive: true, force: true });
    for (const name of await databasesOfThisTest()) {
      // Not WITH (FORCE), which would kill connections that pool.end() is still closing.
      await admin.query(`DROP DATABASE "${name}"`);
    }
  });

  describe("setup-pardus.sh", () => {
    it("turns on Secure cookies with --with-tls, and only then", () => {
    installMigrations(repoMigrations);
    rmSync(path.join(project, ".env.lan"));
    writeFileSync(
      path.join(project, ".env.lan.example"),
      readFileSync(path.join(REPO_ROOT, ".env.lan.example"), "utf8")
        .replace(/^POSTGRES_DB=.*$/m, `POSTGRES_DB=${database}`)
        .replace(
          /^POSTGRES_USER=.*$/m,
          `POSTGRES_USER=${decodeURIComponent(serverUrl.username)}`,
        ),
    );
    const env = () => readFileSync(path.join(project, ".env.lan"), "utf8");

    const plain = setup();
    expect(plain.status, plain.output).toBe(0);
    expect(env()).toMatch(/^COOKIE_SECURE=false$/m);
    expect(env()).not.toContain("https://");
    expect(plain.output).not.toContain("COOKIE_SECURE");
    expect(existsSync(path.join(project, "docker/tls"))).toBe(false);

    const envBefore = env();
    const withTls = run("bash", ["scripts/ops/setup-pardus.sh", "--with-tls"]);
    expect(withTls.status, withTls.output).toBe(0);
    expect(env()).toMatch(/^COOKIE_SECURE=true$/m);
    const unrelated = (text: string) =>
      text.split("\n").filter((line) => !/^(COOKIE_SECURE|CORS_ORIGINS)=/.test(line));
    expect(unrelated(env())).toEqual(unrelated(envBefore));

    // Forgetting --with-tls at the next upgrade would sign everybody out at each reload.
    const forgotten = setup();
    expect(forgotten.status, forgotten.output).toBe(0);
    expect(forgotten.stderr).toContain("setup-pardus.sh --with-tls");
    expect(env()).toMatch(/^COOKIE_SECURE=true$/m);
  });

  it("does not start the HTTPS profile without Secure cookies", () => {
    installMigrations(repoMigrations);
    writeFileSync(path.join(project, "scripts/ops/setup-lan-tls.sh"), "exit 0\n");
    const result = run("bash", ["scripts/ops/setup-pardus.sh", "--with-tls"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("COOKIE_SECURE=true");
    expect(dockerSteps().join("\n")).not.toMatch(/build|up -d/);
  });

  it("creates the schema before it starts the API on a new server", async () => {
      installMigrations(repoMigrations);
      const result = setup();
      expect(result.status, result.output).toBe(0);

      expect(await appliedMigrations()).toEqual(repoMigrations);
      const steps = dockerSteps();
      expect(steps.filter((step) => step.startsWith("up "))).toEqual([
        "up -d postgres",
        "up -d",
      ]);
      const databaseSteps = steps.filter((step) => step.startsWith("exec -T postgres"));
      expect(steps.indexOf("up -d")).toBeGreaterThan(
        steps.lastIndexOf(databaseSteps.at(-1)!),
      );
      // There is nothing to back up yet.
      expect(dumps()).toEqual([]);
    });

    it("stops the old API and backs up before it migrates, then starts the new one", async () => {
      await installOldRelease();
      installMigrations(repoMigrations);
      const result = setup();
      expect(result.status, result.output).toBe(0);

      expect(await appliedMigrations()).toEqual(repoMigrations);
      expect(await schoolCodes()).toEqual(["ESKI"]);
      expect(dumps()).toHaveLength(1);
      const steps = dockerSteps();
      const stop = steps.indexOf("stop farabi-api");
      const dump = steps.findIndex((step) => step.includes("pg_dump"));
      expect(stop).toBeGreaterThan(steps.indexOf("up -d postgres"));
      expect(dump).toBeGreaterThan(stop);
      expect(steps.indexOf("up -d")).toBeGreaterThan(dump);

      // Running it again changes nothing and needs no backup.
      resetDockerLog();
      expect(setup().status).toBe(0);
      expect(dumps()).toHaveLength(1);
      expect(dockerSteps()).not.toContain("stop farabi-api");
    });

    it("undoes every pending migration when one of them fails, and restarts the old API", async () => {
      await installOldRelease();
      const before = databaseContents();
      installMigrations(repoMigrations);
      writeFileSync(
        path.join(migrationsDir(), "9998_works.sql"),
        "CREATE TABLE sentetik_yeni (id int);\nUPDATE schools SET name = 'Değişti';",
      );
      writeFileSync(
        path.join(migrationsDir(), "9999_broken.sql"),
        "CREATE TABLE sentetik_yarim (id int);\nALTER TABLE olmayan_tablo ADD COLUMN x int;",
      );

      const result = setup();
      expect(result.status).not.toBe(0);
      expect(result.output).toContain("9999_broken.sql");
      expect(result.output).not.toContain("kurulumu tamamlandı");
      expect(databaseContents()).toBe(before);
      expect(dumps()).toHaveLength(1);
      expect(dockerSteps()).not.toContain("up -d");
      expect(dockerSteps().at(-1)).toBe("start farabi-api");
    });

    it("does not migrate when the backup fails", async () => {
      await installOldRelease();
      const before = databaseContents();
      installMigrations(repoMigrations);

      const result = setup({ FAILING_COMMAND: "pg_dump" });
      expect(result.status).not.toBe(0);
      expect(databaseContents()).toBe(before);
      expect(readdirSync(backupsDir())).toEqual([]);
      expect(dockerSteps()).not.toContain("up -d");
      expect(dockerSteps().at(-1)).toBe("start farabi-api");
    });

    it("refuses a migration that would end the shared transaction", async () => {
      await installOldRelease();
      const before = databaseContents();
      writeFileSync(
        path.join(migrationsDir(), "9999_commits.sql"),
        "CREATE TABLE sentetik_yarim (id int);\nCOMMIT;\n",
      );
      const result = setup();
      expect(result.status).not.toBe(0);
      expect(result.output).toContain("9999_commits.sql");
      expect(databaseContents()).toBe(before);
    });

    it("stops the shelf migration when a shelf link crosses schools", async () => {
      await installOldRelease();
      await query(`
        WITH a AS (SELECT id FROM schools WHERE code = 'ESKI'),
        b AS (INSERT INTO schools (code, name, city, district)
              VALUES ('DIGER', 'Sentetik Okul B', 'Düzce', 'Merkez') RETURNING id),
        unit AS (INSERT INTO library_units (school_id, name) SELECT id, 'Birim' FROM b RETURNING id)
        INSERT INTO shelf_locations (school_id, library_unit_id, code)
        SELECT a.id, unit.id, 'A1' FROM a, unit`);
      const before = databaseContents();
      installMigrations(repoMigrations);

      const result = setup();
      expect(result.status).not.toBe(0);
      expect(result.output).toContain("0 nüsha, 1 raf");
      expect(databaseContents()).toBe(before);
    });
  });

  describe("the API", () => {
    const apiEnv = () => ({
      NODE_ENV: "test",
      DATABASE_URL: databaseUrl(),
      JWT_ACCESS_SECRET: "test-jwt-access-secret-minimum-32-characters!!",
      JWT_REFRESH_SECRET: "test-jwt-refresh-secret-minimum-32-characters!!",
      CORS_ORIGINS: "http://localhost:5173",
      API_HOST: "127.0.0.1",
      API_PORT: "3999",
    });

    it("refuses to start on a schema older than itself", async () => {
      await installOldRelease();
      const result = spawnSync(
        process.execPath,
        ["--import", "tsx", "src/server.ts"],
        {
          cwd: path.join(REPO_ROOT, "apps/farabi-api"),
          encoding: "utf8",
          env: { PATH: process.env.PATH, ...apiEnv() },
          timeout: 30_000,
        },
      );
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(SHELF_ISOLATION);
    });

    it("shows administrators how old the last backup is", async () => {
      await installCurrentRelease();
      const { db, pool } = createDbClient(databaseUrl());
      const app = await buildApp({
        config: loadConfig(apiEnv()),
        db,
        pool,
        logger: false,
      });
      try {
        const [school] = await db
          .insert(schools)
          .values({
            code: "YEDEK",
            name: "Sentetik Okul",
            city: "Düzce",
            district: "Merkez",
          })
          .returning({ id: schools.id });
        const password = "FarabiYedek2026!";
        const passwordHash = await hashPassword(password);
        const statusReaderFor = async (role: "school_admin" | "librarian") => {
          const username = `yedek.${role}`;
          const [user] = await db
            .insert(users)
            .values({ username, passwordHash, fullName: "Sentetik" })
            .returning({ id: users.id });
          await db
            .insert(memberships)
            .values({ schoolId: school!.id, userId: user!.id, role });
          const login = await app.inject({
            method: "POST",
            url: "/api/v1/auth/login",
            payload: { username, password },
          });
          const { accessToken } = login.json<{ accessToken: string }>();
          return () =>
            app.inject({
              method: "GET",
              url: "/api/v1/ops/backup/status",
              headers: { authorization: `Bearer ${accessToken}` },
            });
        };
        const asLibrarian = await statusReaderFor("librarian");
        expect((await asLibrarian()).statusCode).toBe(403);

        const asAdmin = await statusReaderFor("school_admin");
        const status = async () => (await asAdmin()).json<BackupStatusResponse>();
        expect(await status()).toEqual({
          status: "missing",
          lastBackupAt: null,
          fileName: null,
          ageHours: null,
        });

        const dump = backup();
        expect(await status()).toMatchObject({
          status: "fresh",
          fileName: path.basename(dump),
          ageHours: 0,
        });

        // A failed backup does not count.
        const failed = run("bash", ["scripts/ops/backup-db.sh"], {
          FAILING_COMMAND: "pg_dump",
        });
        expect(failed.status).not.toBe(0);
        expect((await status()).fileName).toBe(path.basename(dump));

        for (const [age, expected] of [
          ["74 hours", "fresh"],
          ["76 hours", "stale"],
          ["-1 day", "stale"],
        ]) {
          await query(
            `UPDATE backup_runs SET completed_at = now() - interval '${age}'`,
          );
          expect((await status()).status, age).toBe(expected);
        }
      } finally {
        await app.close();
        await pool.end();
      }
    });
  });

  describe("restore-db.sh", () => {
    it("keeps a safety copy, restores the backup and removes what came later", async () => {
      await installCurrentRelease();
      await addSchool("YEDEKTE");
      const dump = backup();
      await query("DELETE FROM schools");
      await addSchool("SONRADAN");
      await query("CREATE TABLE sentetik_sonradan (id int)");
      resetDockerLog();

      const result = restore(dump);
      expect(result.status, result.output).toBe(0);
      expect(await schoolCodes()).toEqual(["YEDEKTE"]);
      expect(
        await query("SELECT to_regclass('sentetik_sonradan') AS found"),
      ).toEqual([{ found: null }]);
      expect(await databasesOfThisTest()).toEqual([database]);
      const steps = dockerSteps();
      expect(steps.findIndex((step) => step.includes("pg_dump"))).toBeGreaterThan(
        steps.indexOf("stop farabi-api"),
      );
      expect(steps.at(-1)).toBe("start farabi-api");

      // The safety copy brings back the state from before the restore.
      const safety = dumps().find((file) => !dump.endsWith(file))!;
      const undone = restore(path.join(backupsDir(), safety));
      expect(undone.status, undone.output).toBe(0);
      expect(await schoolCodes()).toEqual(["SONRADAN"]);
    });

    it("brings a backup of an older release up to the current schema", async () => {
      await installOldRelease();
      const dump = backup();
      installMigrations(repoMigrations);
      expect(setup().status).toBe(0);
      await addSchool("SONRADAN");

      const result = restore(dump);
      expect(result.status, result.output).toBe(0);
      expect(await schoolCodes()).toEqual(["ESKI"]);
      expect(await appliedMigrations()).toEqual(repoMigrations);
    });

    it("changes nothing when the safety copy fails", async () => {
      await installCurrentRelease();
      const dump = backup();
      await addSchool("MEVCUT");
      const before = databaseContents();
      resetDockerLog();

      const result = restore(dump, [], { FAILING_COMMAND: "pg_dump" });
      expect(result.status).not.toBe(0);
      expect(result.output).toContain("--guvenlik-yedegi-alma");
      expect(databaseContents()).toBe(before);
      expect(await databasesOfThisTest()).toEqual([database]);
      expect(dumps()).toHaveLength(1);
      expect(dockerSteps().at(-1)).toBe("start farabi-api");
    });

    it("keeps the old database aside when told to go on without a safety copy", async () => {
      await installCurrentRelease();
      const dump = backup();
      await addSchool("MEVCUT");

      const result = restore(dump, ["--guvenlik-yedegi-alma"], {
        FAILING_COMMAND: "pg_dump",
      });
      expect(result.status, result.output).toBe(0);
      expect(await schoolCodes()).toEqual([]);
      const kept = (await databasesOfThisTest()).filter((name) => name !== database);
      expect(kept).toHaveLength(1);
      expect(result.output).toContain(kept[0]);
    });

    it("changes nothing when the backup file is damaged", async () => {
      await installCurrentRelease();
      const dump = backup();
      await addSchool("MEVCUT");
      const before = databaseContents();
      const bytes = readFileSync(dump);
      const damaged = path.join(project, "bozuk.dump");
      writeFileSync(damaged, bytes.subarray(0, bytes.length / 2));

      const result = restore(damaged);
      expect(result.status).not.toBe(0);
      // The table of contents is intact, so only loading the file shows the damage.
      expect(result.output).toContain("ayrı bir veritabanına yükleniyor");
      expect(databaseContents()).toBe(before);
      expect(await databasesOfThisTest()).toEqual([database]);
    });

    it("can restore a backup that is past the retention period", async () => {
      await installCurrentRelease();
      await addSchool("YEDEKTE");
      const dump = backup();
      const old = new Date(Date.now() - 30 * 86_400_000);
      utimesSync(dump, old, old);
      await query("DELETE FROM schools");

      const result = restore(dump);
      expect(result.status, result.output).toBe(0);
      expect(await schoolCodes()).toEqual(["YEDEKTE"]);
      expect(existsSync(dump)).toBe(true);
    });
  });
});
