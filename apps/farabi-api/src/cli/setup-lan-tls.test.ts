import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = fileURLToPath(
  new URL("../../../../scripts/ops/setup-lan-tls.sh", import.meta.url),
);

describe("setup-lan-tls.sh", { timeout: 30_000 }, () => {
  let dir: string;
  const envFile = () => path.join(dir, ".env.lan");
  const env = () => readFileSync(envFile(), "utf8");

  function run() {
    const result = spawnSync("bash", [SCRIPT, "--ip", "192.168.1.20"], {
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        ENV_FILE: envFile(),
        TLS_DIR: path.join(dir, "tls"),
      },
    });
    expect(result.status, result.stderr).toBe(0);
    return result;
  }

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "farabi-tls-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("switches COOKIE_SECURE on and leaves the other settings alone", () => {
    writeFileSync(
      envFile(),
      [
        "POSTGRES_PASSWORD=gizli=deger&\\1",
        "CORS_ORIGINS=http://localhost:8080",
        "# Keep COOKIE_SECURE=false ONLY on plain HTTP.",
        "COOKIE_SECURE=false",
        "BACKUP_RETENTION_DAYS=14",
        "",
      ].join("\n"),
    );
    run();
    expect(env()).toBe(
      [
        "POSTGRES_PASSWORD=gizli=deger&\\1",
        "CORS_ORIGINS=http://localhost:8080,https://192.168.1.20:8443,https://localhost:8443",
        "# Keep COOKIE_SECURE=false ONLY on plain HTTP.",
        "COOKIE_SECURE=true",
        "BACKUP_RETENTION_DAYS=14",
        "",
      ].join("\n"),
    );
    expect(statSync(envFile()).mode & 0o777).toBe(0o600);
  });

  it("changes nothing when it is run again", () => {
    writeFileSync(envFile(), "COOKIE_SECURE=false\nFARABI_PORT=8080\n");
    run();
    const first = env();
    const { mtimeMs } = statSync(envFile());
    run();
    expect(env()).toBe(first);
    expect(statSync(envFile()).mtimeMs).toBe(mtimeMs);
  });

  it.each([
    ["missing", "FARABI_PORT=8080"],
    ["empty", "COOKIE_SECURE=\n"],
    ["repeated, where the last one wins", "COOKIE_SECURE=true\nCOOKIE_SECURE=false\n"],
    ["exported", "export COOKIE_SECURE=false\n"],
  ])("ends with exactly one COOKIE_SECURE=true when it was %s", (_case, before) => {
    writeFileSync(envFile(), before);
    run();
    expect(env().match(/^.*COOKIE_SECURE.*$/gm)).toEqual(["COOKIE_SECURE=true"]);
  });

  it("says so when there is no .env.lan to change", () => {
    const { stderr } = run();
    expect(stderr).toContain("COOKIE_SECURE=true ayarlanamadı");
    expect(existsSync(envFile())).toBe(false);
  });
});
