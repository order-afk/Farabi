#!/usr/bin/env node

import { cpSync, existsSync, readdirSync, readFileSync, rmSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "..");

const SOURCE_DIR = path.join(repoRoot, "skills");
const TARGET_DIRS = [
  path.join(repoRoot, ".github", "skills"),
  path.join(repoRoot, ".claude", "skills"),
  path.join(repoRoot, ".agent", "skills"),
];

const isCheckMode = process.argv.includes("--check");

function collectFiles(dir, baseDir = dir) {
  if (!existsSync(dir)) {
    return new Map();
  }

  const files = new Map();
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = collectFiles(fullPath, baseDir);
      for (const [relPath, content] of nested.entries()) {
        files.set(relPath, content);
      }
    } else if (entry.isFile()) {
      const relPath = path.relative(baseDir, fullPath).split(path.sep).join("/");
      files.set(relPath, readFileSync(fullPath));
    }
  }

  return files;
}

function checkTargets() {
  const sourceFiles = collectFiles(SOURCE_DIR);
  let hasDrift = false;

  for (const targetDir of TARGET_DIRS) {
    const relTarget = path.relative(repoRoot, targetDir);
    if (!existsSync(targetDir)) {
      console.error(`[skills:check] Missing target directory: ${relTarget}`);
      hasDrift = true;
      continue;
    }

    const targetFiles = collectFiles(targetDir);

    for (const [relPath, sourceBuf] of sourceFiles.entries()) {
      const targetBuf = targetFiles.get(relPath);
      if (!targetBuf) {
        console.error(`[skills:check] Missing file in ${relTarget}: ${relPath}`);
        hasDrift = true;
      } else if (!sourceBuf.equals(targetBuf)) {
        console.error(`[skills:check] Content drift in ${relTarget}: ${relPath}`);
        hasDrift = true;
      }
    }

    for (const relPath of targetFiles.keys()) {
      if (!sourceFiles.has(relPath)) {
        console.error(`[skills:check] Stale extra file in ${relTarget}: ${relPath}`);
        hasDrift = true;
      }
    }
  }

  if (hasDrift) {
    console.error("[skills:check] Drift detected. Run: pnpm run skills:sync");
    process.exit(1);
  }

  console.log(
    `[skills:check] OK — ${sourceFiles.size} skill file(s) match across ${TARGET_DIRS.length} target directories.`,
  );
}

function syncTargets() {
  if (!existsSync(SOURCE_DIR)) {
    console.error(`[skills:sync] Source directory not found: ${SOURCE_DIR}`);
    process.exit(1);
  }

  for (const targetDir of TARGET_DIRS) {
    rmSync(targetDir, { recursive: true, force: true });
    mkdirSync(path.dirname(targetDir), { recursive: true });
    cpSync(SOURCE_DIR, targetDir, { recursive: true });
    console.log(`[skills:sync] Synced skills/ -> ${path.relative(repoRoot, targetDir)}`);
  }
}

if (isCheckMode) {
  checkTargets();
} else {
  syncTargets();
}
