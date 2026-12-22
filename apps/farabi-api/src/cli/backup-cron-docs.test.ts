import { spawnSync } from "node:child_process";
import {
  chmodSync,
  chownSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const REPO_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const UNPRIVILEGED_ID = 65534;

/** Reads the crontab entry administrators are told to paste. */
function readDocumentedCronCommand(): string {
  const docs = readFileSync(
    path.join(REPO_ROOT, "docs/lan-deployment.md"),
    "utf8",
  );
  const line = docs
    .split("\n")
    .find((l) => l.includes("backup-db.sh") && /^\d+ \d+ /.test(l));
  if (!line) {
    throw new Error("Backup cron line not found in docs/lan-deployment.md");
  }
  return line.split(" ").slice(5).join(" ");
}

describe("documented backup cron entry", () => {
  let project = "";

  beforeEach(() => {
    project = mkdtempSync(path.join(tmpdir(), "farabi-cron-"));
    mkdirSync(path.join(project, "scripts/ops"), { recursive: true });
    mkdirSync(path.join(project, "bin"));
    cpSync(
      path.join(REPO_ROOT, "scripts/ops/backup-db.sh"),
      path.join(project, "scripts/ops/backup-db.sh"),
    );
    writeFileSync(path.join(project, ".env.lan"), "POSTGRES_DB=sentetik\n");
    // Stands in for the Docker CLI only; the real backup script runs unchanged.
    const docker = path.join(project, "bin/docker");
    writeFileSync(
      docker,
      '#!/bin/sh\ncase "$*" in *pg_dump*) echo sentetik-yedek ;; *) cat >/dev/null ;; esac\n',
    );
    chmodSync(docker, 0o755);
    if (process.getuid?.() === 0) {
      chownSync(project, UNPRIVILEGED_ID, UNPRIVILEGED_ID);
    }
  });

  afterEach(() => {
    rmSync(project, { recursive: true, force: true });
  });

  it("runs as a non-root user on a fresh install without a backups folder, then again", () => {
    // /bin/sh opens the log before backup-db.sh starts, so the cron line itself
    // must create the folder.
    const backups = path.join(project, "backups");
    expect(existsSync(backups)).toBe(false);
    const command = readDocumentedCronCommand().replace(
      "/path/to/Farabi",
      project,
    );
    const isRoot = process.getuid?.() === 0;
    const run = () =>
      spawnSync("/bin/sh", ["-c", command], {
        encoding: "utf8",
        env: { PATH: `${project}/bin:/usr/bin:/bin` },
        ...(isRoot ? { uid: UNPRIVILEGED_ID, gid: UNPRIVILEGED_ID } : {}),
      });

    for (const result of [run(), run()]) {
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
    }

    expect(statSync(backups).mode & 0o777).toBe(0o700);
    const files = readdirSync(backups);
    expect(files.some((f) => f.endsWith(".dump"))).toBe(true);
    const log = readFileSync(path.join(backups, "farabi-backup.log"), "utf8");
    expect(log.match(/Yedekleme tamamlandı/g)).toHaveLength(2);
  });
});
