import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "@playwright/test";

/**
 * Reproducible README screenshot & GitHub social-preview generator for FARABİ.
 *
 * - Runs exclusively against synthetic demo data (`database/seeds/seed.ts` +
 *   idempotent API enrichment with public-domain books and `SYN-*` students).
 * - Never touches production data or modifies application source files.
 * - Produces 6 UI screenshots + 1280x640 offline GitHub Social Preview in `docs/assets/`.
 *
 * Usage:
 *   pnpm db:up
 *   pnpm run screenshots:readme
 *
 * Optional environment overrides:
 *   DATABASE_URL                          PostgreSQL 16 connection string
 *   PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH   Custom Chromium/Chrome binary path
 *   SCREENSHOT_SKIP_DB_PREPARE=1          Skip auto-migrate + db:seed
 *   SCREENSHOT_SKIP_WEBSERVER=1           Reuse already-running API (:3000) & Web (:4173)
 */

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..");
const ASSETS_DIR = path.join(REPO_ROOT, "docs", "assets");

const API_BASE_URL =
  process.env.SCREENSHOT_API_URL ?? "http://127.0.0.1:3000";
const WEB_BASE_URL =
  process.env.SCREENSHOT_WEB_URL ?? "http://127.0.0.1:4173";
const DATABASE_URL =
  process.env.DATABASE_URL ??
  "postgresql://farabi:change_me_local_dev@127.0.0.1:5432/farabi";

const SCHOOL_CODE = "DZC-FARABI-AL";
const SYNTHETIC_LIBRARIAN_USERNAME = "synthetic.librarian";
const SYNTHETIC_STUDENT_USERNAME = "synthetic.student";
const SYNTHETIC_DEV_PASSWORD =
  process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";

const DESKTOP_VIEWPORT = { width: 1366, height: 768 } as const;
const MOBILE_VIEWPORT = { width: 390, height: 844 } as const;

interface ShowcaseBookSpec {
  readonly isbnPrefix12: string;
  readonly title: string;
  readonly author: string;
  readonly publisher: string;
  readonly publicationYear: number;
  readonly deweyCode: string;
  readonly pageCount: number;
  readonly copies: ReadonlyArray<{
    readonly assetNumber: string;
    readonly shelfCode: string;
    readonly notes: string;
  }>;
}

const SHOWCASE_BOOKS: ReadonlyArray<ShowcaseBookSpec> = [
  {
    isbnPrefix12: "978975080004",
    title: "Safahat",
    author: "Mehmet Âkif Ersoy",
    publisher: "Kamu Malı Klasikler Dizisi",
    publicationYear: 2021,
    deweyCode: "811",
    pageCount: 480,
    copies: [
      {
        assetNumber: "FRB-000005",
        shelfCode: "A1",
        notes: "Sentetik demo nüshası",
      },
    ],
  },
  {
    isbnPrefix12: "978975080005",
    title: "Araba Sevdası",
    author: "Recaizâde Mahmut Ekrem",
    publisher: "Kamu Malı Klasikler Dizisi",
    publicationYear: 2022,
    deweyCode: "813",
    pageCount: 264,
    copies: [
      {
        assetNumber: "FRB-000006",
        shelfCode: "A1",
        notes: "Sentetik demo nüshası",
      },
    ],
  },
  {
    isbnPrefix12: "978975080006",
    title: "Mai ve Siyah",
    author: "Halit Ziya Uşaklıgil",
    publisher: "Kamu Malı Klasikler Dizisi",
    publicationYear: 2020,
    deweyCode: "813",
    pageCount: 312,
    copies: [
      {
        assetNumber: "FRB-000007",
        shelfCode: "A1",
        notes: "Sentetik demo nüshası",
      },
    ],
  },
  {
    isbnPrefix12: "978975080007",
    title: "Nutuk (Gençler İçin)",
    author: "Mustafa Kemal Atatürk",
    publisher: "Kamu Malı Tarih Dizisi",
    publicationYear: 2023,
    deweyCode: "956",
    pageCount: 320,
    copies: [
      {
        assetNumber: "FRB-000008",
        shelfCode: "B1",
        notes: "Sentetik demo nüshası",
      },
      {
        assetNumber: "FRB-000009",
        shelfCode: "B1",
        notes: "Sentetik demo nüshası",
      },
    ],
  },
  {
    isbnPrefix12: "978975080008",
    title: "Sefiller",
    author: "Victor Hugo",
    publisher: "Kamu Malı Dünya Klasikleri",
    publicationYear: 2021,
    deweyCode: "843",
    pageCount: 416,
    copies: [
      {
        assetNumber: "FRB-000010",
        shelfCode: "A2",
        notes: "Sentetik demo nüshası",
      },
    ],
  },
  {
    isbnPrefix12: "978975080009",
    title: "Suç ve Ceza",
    author: "Fyodor Dostoyevski",
    publisher: "Kamu Malı Dünya Klasikleri",
    publicationYear: 2022,
    deweyCode: "891",
    pageCount: 540,
    copies: [
      {
        assetNumber: "FRB-000011",
        shelfCode: "A2",
        notes: "Sentetik demo nüshası",
      },
    ],
  },
  {
    isbnPrefix12: "978975080010",
    title: "Bilim Tarihi Seçkisi",
    author: "Fârâbî & İbn-i Sînâ Seçmeleri",
    publisher: "Kamu Malı Bilim Dizisi",
    publicationYear: 2023,
    deweyCode: "509",
    pageCount: 224,
    copies: [
      {
        assetNumber: "FRB-000012",
        shelfCode: "B2",
        notes: "Sentetik demo nüshası",
      },
    ],
  },
];

const SHELF_LABELS: Readonly<Record<string, string>> = {
  A1: "Türk Edebiyatı",
  A2: "Dünya Edebiyatı",
  A3: "Şiir ve Deneme",
  A4: "Gençlik Seçkisi",
  B1: "Tarih ve Coğrafya",
  B2: "Fen ve Matematik",
  B3: "Felsefe ve Bilim",
  B4: "Başvuru ve Sözlük",
};

function computeIsbn13(prefix12: string): string {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    const digit = Number(prefix12[i]);
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  const check = (10 - (sum % 10)) % 10;
  return `${prefix12}${check}`;
}

function resolveChromiumExecutablePath(): string | undefined {
  const fromEnv = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim();
  if (fromEnv) {
    return fromEnv;
  }
  // Prefer Playwright's bundled Chromium when installed; otherwise fall back to system Chrome/Chromium.
  try {
    const bundled = chromium.executablePath();
    if (bundled && existsSync(bundled)) {
      return undefined;
    }
  } catch {
    // Fall through to system binary check
  }
  for (const candidate of [
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ]) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function runCommandSync(
  command: string,
  args: string[],
  envOverrides?: Record<string, string>,
): void {
  const result = spawnSync(command, args, {
    cwd: REPO_ROOT,
    stdio: "inherit",
    env: { ...process.env, ...envOverrides },
  });
  if (result.status !== 0) {
    throw new Error(
      `Command failed (${result.status ?? "signal"}): ${command} ${args.join(" ")}`,
    );
  }
}

function prepareDatabase(): void {
  if (process.env.SCREENSHOT_SKIP_DB_PREPARE === "1") {
    console.log("[screenshots] Skipping DB migrate/seed (SCREENSHOT_SKIP_DB_PREPARE=1).");
    return;
  }

  console.log("[screenshots] Checking PostgreSQL migrations and applying synthetic seed...");

  // Apply SQL migrations only when the database is empty, using @farabi/api's pg package
  // so this works identically with or without host `psql`.
  const migrateInline = `
    import fs from "node:fs/promises";
    import path from "node:path";
    import pg from "pg";
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    try {
      const check = await pool.query("SELECT to_regclass('public.schools') IS NOT NULL AS ready");
      if (!check.rows[0]?.ready) {
        const dir = path.resolve(process.cwd(), "../../database/migrations");
        const files = (await fs.readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
        for (const file of files) {
          const sqlText = await fs.readFile(path.join(dir, file), "utf8");
          await pool.query(sqlText);
        }
        console.log("[screenshots] Applied " + files.length + " SQL migrations.");
      } else {
        console.log("[screenshots] Database schema already initialized.");
      }
    } finally {
      await pool.end();
    }
  `;

  runCommandSync(
    "pnpm",
    ["--filter", "@farabi/api", "exec", "node", "--input-type=module", "-e", migrateInline],
    { DATABASE_URL },
  );

  runCommandSync("pnpm", ["--filter", "@farabi/api", "db:seed"], {
    DATABASE_URL,
    NODE_ENV: "development",
  });
}

function ensureWebBuilt(): void {
  const distIndex = path.join(REPO_ROOT, "apps", "farabi-web", "dist", "index.html");
  if (!existsSync(distIndex)) {
    console.log("[screenshots] Building @farabi/web production bundle...");
    runCommandSync("pnpm", ["--filter", "@farabi/web", "build"]);
  }
}

async function waitForHttp(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        return;
      }
    } catch {
      // Server not ready yet
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function isHttpReady(url: string): Promise<boolean> {
  try {
    const res = await fetch(url);
    return res.ok;
  } catch {
    return false;
  }
}

async function startLocalServers(): Promise<ChildProcess[]> {
  if (process.env.SCREENSHOT_SKIP_WEBSERVER === "1") {
    console.log("[screenshots] Reusing running servers (SCREENSHOT_SKIP_WEBSERVER=1).");
    return [];
  }

  const children: ChildProcess[] = [];

  if (!(await isHttpReady(`${API_BASE_URL}/health`))) {
    console.log("[screenshots] Starting local API server (e2e-server.ts)...");
    const apiChild = spawn(
      "pnpm",
      ["--filter", "@farabi/api", "exec", "tsx", "src/e2e-server.ts"],
      {
        cwd: REPO_ROOT,
        detached: process.platform !== "win32",
        stdio: ["ignore", "ignore", "pipe"],
        env: {
          ...process.env,
          NODE_ENV: "production",
          DATABASE_URL,
          JWT_ACCESS_SECRET:
            process.env.JWT_ACCESS_SECRET ?? randomBytes(32).toString("hex"),
          JWT_REFRESH_SECRET:
            process.env.JWT_REFRESH_SECRET ?? randomBytes(32).toString("hex"),
          CORS_ORIGINS:
            "http://127.0.0.1:4173,http://localhost:4173,http://127.0.0.1:5173,http://localhost:5173",
          API_PORT: "3000",
          API_HOST: "127.0.0.1",
          AUTH_RATE_LIMIT_MAX: "300",
          AUTH_RATE_LIMIT_WINDOW_MS: "60000",
        },
      },
    );
    apiChild.stderr?.on("data", (chunk: Buffer) => {
      const line = chunk.toString().trim();
      if (line) {
        console.error(`[api] ${line}`);
      }
    });
    apiChild.unref();
    children.push(apiChild);
    await waitForHttp(`${API_BASE_URL}/health`, 30_000);
  }

  if (!(await isHttpReady(WEB_BASE_URL))) {
    ensureWebBuilt();
    console.log("[screenshots] Starting @farabi/web preview server...");
    const webChild = spawn("pnpm", ["--filter", "@farabi/web", "preview"], {
      cwd: REPO_ROOT,
      detached: process.platform !== "win32",
      stdio: ["ignore", "ignore", "pipe"],
      env: { ...process.env },
    });
    webChild.stderr?.on("data", (chunk: Buffer) => {
      const line = chunk.toString().trim();
      if (line) {
        console.error(`[web] ${line}`);
      }
    });
    webChild.unref();
    children.push(webChild);
    await waitForHttp(WEB_BASE_URL, 30_000);
  }

  return children;
}

function stopLocalServers(children: ChildProcess[]): void {
  for (const child of children) {
    child.stderr?.destroy();
    child.stdout?.destroy();
    if (child.pid === undefined) {
      continue;
    }
    try {
      if (process.platform !== "win32") {
        process.kill(-child.pid, "SIGTERM");
      } else {
        child.kill("SIGTERM");
      }
    } catch {
      // Already exited
    }
  }
}

async function apiRequest<T>(
  method: string,
  endpoint: string,
  options: { token?: string; body?: unknown } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.token) {
    headers.authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
  }
  const response = await fetch(`${API_BASE_URL}${endpoint}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(
      `API ${method} ${endpoint} failed (${response.status}): ${text}`,
    );
  }
  return (text ? JSON.parse(text) : undefined) as T;
}

async function apiLogin(username: string): Promise<string> {
  const data = await apiRequest<{ accessToken: string }>(
    "POST",
    "/api/v1/auth/login",
    {
      body: {
        username,
        password: SYNTHETIC_DEV_PASSWORD,
      },
    },
  );
  return data.accessToken;
}

async function enrichSyntheticDemoState(): Promise<void> {
  console.log("[screenshots] Enriching synthetic demo data via live API...");

  const librarianToken = await apiLogin(SYNTHETIC_LIBRARIAN_USERNAME);

  // 1. Locate Ana Kütüphane unit
  const unitsResp = await apiRequest<{
    items: Array<{ id: string; name: string }>;
  }>("GET", "/api/v1/units", { token: librarianToken });

  const mainUnit = unitsResp.items.find((u) => u.name === "Ana Kütüphane");
  if (!mainUnit) {
    throw new Error("Seeded unit 'Ana Kütüphane' was not found.");
  }

  // 2. Idempotently generate A1-B4 shelf grid and assign institutional labels
  await apiRequest("POST", "/api/v1/inventory/shelves/batch-grid", {
    token: librarianToken,
    body: {
      libraryUnitId: mainUnit.id,
      startRow: "A",
      endRow: "B",
      startCol: 1,
      endCol: 4,
    },
  });

  const shelvesResp = await apiRequest<{
    items: Array<{ id: string; code: string; label: string | null; isActive: boolean }>;
  }>("GET", "/api/v1/inventory/shelves?includeInactive=true", {
    token: librarianToken,
  });

  const shelfIdByCode = new Map<string, string>();
  for (const shelf of shelvesResp.items) {
    shelfIdByCode.set(shelf.code, shelf.id);
    const desiredLabel = SHELF_LABELS[shelf.code];
    if (desiredLabel && (shelf.label !== desiredLabel || !shelf.isActive)) {
      await apiRequest("PATCH", `/api/v1/inventory/shelves/${shelf.id}`, {
        token: librarianToken,
        body: { label: desiredLabel, isActive: true },
      });
    }
  }

  // 3. Ensure synthetic public-domain catalog materials & copies exist
  const existingCatalog = await apiRequest<{
    items: Array<{ schoolMaterialId: string; title: string; isbn: string | null }>;
  }>("GET", "/api/v1/catalog?limit=100", { token: librarianToken });

  const materialIdByTitle = new Map<string, string>();
  for (const item of existingCatalog.items) {
    materialIdByTitle.set(item.title, item.schoolMaterialId);
  }

  const existingCopiesResp = await apiRequest<{
    items: Array<{
      id: string;
      assetNumber: string;
      loanStatus: string;
      unitId: string;
      shelfLocationId?: string | null;
    }>;
  }>("GET", "/api/v1/copies?limit=100", { token: librarianToken });

  const copyByAsset = new Map(
    existingCopiesResp.items.map((c) => [c.assetNumber, c]),
  );

  // Place seeded copies on shelves A1 / A2 / B1 for realistic shelf inventory
  const seededShelfAssignments: ReadonlyArray<[string, string]> = [
    ["FRB-000001", "A1"],
    ["FRB-000002", "A2"],
    ["FRB-000003", "A1"],
  ];

  for (const [assetNumber, shelfCode] of seededShelfAssignments) {
    const copy = copyByAsset.get(assetNumber);
    const targetShelfId = shelfIdByCode.get(shelfCode);
    if (copy && targetShelfId && copy.shelfLocationId !== targetShelfId) {
      await apiRequest("PATCH", `/api/v1/copies/${copy.id}`, {
        token: librarianToken,
        body: { unitId: mainUnit.id, shelfLocationId: targetShelfId },
      });
    }
  }

  for (const book of SHOWCASE_BOOKS) {
    let materialId = materialIdByTitle.get(book.title);
    if (!materialId) {
      const created = await apiRequest<{ schoolMaterialId: string }>(
        "POST",
        "/api/v1/materials",
        {
          token: librarianToken,
          body: {
            isbn: computeIsbn13(book.isbnPrefix12),
            title: book.title,
            author: book.author,
            publisher: book.publisher,
            publicationYear: book.publicationYear,
            editionNumber: 1,
            deweyCode: book.deweyCode,
            materialType: "book",
            language: "tr",
            isLoanable: true,
            pageCount: book.pageCount,
          },
        },
      );
      materialId = created.schoolMaterialId;
      materialIdByTitle.set(book.title, materialId);
    }

    for (const copySpec of book.copies) {
      const targetShelfId = shelfIdByCode.get(copySpec.shelfCode) ?? null;
      const existingCopy = copyByAsset.get(copySpec.assetNumber);
      if (!existingCopy) {
        const createdCopy = await apiRequest<{
          id: string;
          assetNumber: string;
          loanStatus: string;
          unitId: string;
          shelfLocationId?: string | null;
        }>("POST", "/api/v1/copies", {
          token: librarianToken,
          body: {
            schoolMaterialId: materialId,
            unitId: mainUnit.id,
            shelfLocationId: targetShelfId,
            assetNumber: copySpec.assetNumber,
            notes: copySpec.notes,
          },
        });
        copyByAsset.set(createdCopy.assetNumber, createdCopy);
      } else if (targetShelfId && existingCopy.shelfLocationId !== targetShelfId) {
        await apiRequest("PATCH", `/api/v1/copies/${existingCopy.id}`, {
          token: librarianToken,
          body: { unitId: mainUnit.id, shelfLocationId: targetShelfId },
        });
      }
    }
  }

  // 4. Keep FRB-000007 checked out to SYN-1002 via API, and ensure FRB-000006 is
  //    available so the Circulation Desk screenshot performs a real live UI checkout
  //    (populating "Bu Oturumdaki Son İşlemler" AND leaving 2 active loans on shelf A1).
  const copy6 = copyByAsset.get("FRB-000006");
  if (copy6 && copy6.loanStatus === "loaned") {
    await apiRequest("POST", "/api/v1/circulation/return", {
      token: librarianToken,
      body: { assetNumber: "FRB-000006", condition: "good" },
    });
  }

  const copy7 = copyByAsset.get("FRB-000007");
  if (copy7 && copy7.loanStatus === "available") {
    await apiRequest("POST", "/api/v1/circulation/checkout", {
      token: librarianToken,
      body: {
        schoolNumber: "SYN-1002",
        assetNumber: "FRB-000007",
      },
    });
  }

  // 5. Enrich synthetic student's personal reading hub (goal, currently reading, completed)
  const studentToken = await apiLogin(SYNTHETIC_STUDENT_USERNAME);
  const currentYear = new Date().getUTCFullYear();

  await apiRequest("PUT", `/api/v1/reading/goals/${currentYear}`, {
    token: studentToken,
    body: { targetBooks: 18 },
  });

  const readingEntries: ReadonlyArray<{
    title: string;
    shelf: "currently_reading" | "read";
    currentPage: number;
    totalPages: number;
    rating?: number;
  }> = [
    {
      title: "Araba Sevdası",
      shelf: "currently_reading",
      currentPage: 164,
      totalPages: 264,
    },
    {
      title: "Sefiller",
      shelf: "currently_reading",
      currentPage: 118,
      totalPages: 416,
    },
    {
      title: "Yunus Emre Divanı (Seçmeler)",
      shelf: "read",
      currentPage: 192,
      totalPages: 192,
      rating: 5,
    },
    {
      title: "Seçme Hikâyeler",
      shelf: "read",
      currentPage: 168,
      totalPages: 168,
      rating: 4,
    },
  ];

  for (const entry of readingEntries) {
    const materialId = materialIdByTitle.get(entry.title);
    if (!materialId) {
      continue;
    }
    await apiRequest("POST", "/api/v1/reading/entries", {
      token: studentToken,
      body: {
        schoolMaterialId: materialId,
        shelf: entry.shelf,
        currentPage: entry.currentPage,
        totalPages: entry.totalPages,
        ...(entry.rating !== undefined ? { rating: entry.rating } : {}),
      },
    });
  }
}

async function waitForPageSettled(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
}

async function setAppearance(
  page: Page,
  surface: "paper" | "night" | "amoled",
  accent: "terracotta" = "terracotta",
): Promise<void> {
  await page.evaluate(
    ({ nextSurface, nextAccent }) => {
      const resolved = nextSurface === "paper" ? "light" : "dark";
      window.localStorage.setItem("farabi-surface", nextSurface);
      window.localStorage.setItem("farabi-accent", nextAccent);
      window.localStorage.setItem("color-scheme", resolved);
      document.documentElement.dataset.surface = nextSurface;
      document.documentElement.dataset.accent = nextAccent;
      document.documentElement.dataset.theme = resolved;
      document.documentElement.classList.toggle("dark", resolved === "dark");
    },
    { nextSurface: surface, nextAccent: accent },
  );
  await page.waitForTimeout(150);
}

async function uiLogin(page: Page, username: string): Promise<void> {
  await page.goto(WEB_BASE_URL, { waitUntil: "networkidle" });
  await setAppearance(page, "paper", "terracotta");
  await page.getByTestId("login-username").waitFor({ state: "visible" });
  await page.getByTestId("login-username").fill(username);
  await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
  await page.getByTestId("login-submit").click();
  await page.getByTestId("shell-school-name").first().waitFor({ state: "visible" });
  await waitForPageSettled(page);
}

async function captureThemeComparison(
  browser: Browser,
  paperPng: Buffer,
  nightPng: Buffer,
  amoledPng: Buffer,
  outputPath: string,
): Promise<void> {
  const context = await browser.newContext({
    viewport: { width: 1366, height: 564 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();

  const paperB64 = paperPng.toString("base64");
  const nightB64 = nightPng.toString("base64");
  const amoledB64 = amoledPng.toString("base64");

  const html = `<!doctype html>
<html lang="tr">
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      width: 1366px;
      height: 564px;
      background: #f7f3eb;
      color: #1f1c18;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "DejaVu Sans", sans-serif;
      padding: 28px 32px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .header {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      border-bottom: 1px solid #ddd5c7;
      padding-bottom: 12px;
      margin-bottom: 18px;
    }
    .title {
      font-family: Georgia, "Palatino Linotype", "Book Antiqua", Cambria, "Times New Roman", serif;
      font-size: 22px;
      font-weight: 700;
      letter-spacing: -0.01em;
    }
    .subtitle {
      font-size: 13px;
      color: #5a544b;
      font-weight: 500;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 18px;
      flex: 1;
      min-height: 0;
    }
    .card {
      background: #fffdf8;
      border: 1px solid #c7bdae;
      border-radius: 6px;
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }
    .card-head {
      padding: 10px 14px;
      border-bottom: 1px solid #ddd5c7;
      display: flex;
      align-items: center;
      justify-content: space-between;
      background: #efeae0;
    }
    .swatch-wrap {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .swatch {
      width: 14px;
      height: 14px;
      border-radius: 3px;
      border: 1px solid #8d8272;
      flex-shrink: 0;
    }
    .card-name {
      font-size: 14px;
      font-weight: 700;
      color: #1f1c18;
    }
    .card-meta {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 12px;
      color: #5a544b;
    }
    .shot-frame {
      flex: 1;
      min-height: 0;
      overflow: hidden;
      background: #15171c;
    }
    .shot-frame img {
      width: 100%;
      height: auto;
      display: block;
    }
    .footer {
      margin-top: 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12px;
      color: #5a544b;
    }
    .accents {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .dot {
      width: 12px;
      height: 12px;
      border-radius: 999px;
      border: 1px solid rgba(31, 28, 24, 0.25);
    }
  </style>
</head>
<body>
  <header class="header">
    <h1 class="title">FARABİ Tema Motoru — 3 Yüzey × 8 WCAG AA Vurgu</h1>
    <span class="subtitle">Sıfır CDN · Sıfır backdrop-filter · 64 MB VRAM uyumlu</span>
  </header>

  <main class="grid">
    <article class="card">
      <div class="card-head">
        <div class="swatch-wrap">
          <span class="swatch" style="background:#f7f3eb"></span>
          <span class="card-name">Kağıt (Varsayılan)</span>
        </div>
        <span class="card-meta">#f7f3eb · Kiremit</span>
      </div>
      <div class="shot-frame" style="background:#f7f3eb">
        <img src="data:image/png;base64,${paperB64}" alt="Kağıt yüzeyi" />
      </div>
    </article>

    <article class="card">
      <div class="card-head">
        <div class="swatch-wrap">
          <span class="swatch" style="background:#15171c"></span>
          <span class="card-name">Gece</span>
        </div>
        <span class="card-meta">#15171c · Kiremit</span>
      </div>
      <div class="shot-frame" style="background:#15171c">
        <img src="data:image/png;base64,${nightB64}" alt="Gece yüzeyi" />
      </div>
    </article>

    <article class="card">
      <div class="card-head">
        <div class="swatch-wrap">
          <span class="swatch" style="background:#000000"></span>
          <span class="card-name">AMOLED</span>
        </div>
        <span class="card-meta">#000000 · Kiremit</span>
      </div>
      <div class="shot-frame" style="background:#000000">
        <img src="data:image/png;base64,${amoledB64}" alt="AMOLED yüzeyi" />
      </div>
    </article>
  </main>

  <footer class="footer">
    <span>24/24 yüzey-vurgu birleşiminde WCAG AA (≥ 4.5:1) kontrast ve barkod beyaz sessiz bölge koruması</span>
    <div class="accents" aria-label="8 vurgu rengi">
      <span class="dot" style="background:#a34323" title="Kiremit"></span>
      <span class="dot" style="background:#1d4e89" title="Mavi"></span>
      <span class="dot" style="background:#256144" title="Yeşil"></span>
      <span class="dot" style="background:#9b2226" title="Kırmızı"></span>
      <span class="dot" style="background:#6e472b" title="Kahverengi"></span>
      <span class="dot" style="background:#135a63" title="Petrol"></span>
      <span class="dot" style="background:#68356b" title="Mürdüm"></span>
      <span class="dot" style="background:#374151" title="Grafit"></span>
    </div>
  </footer>
</body>
</html>`;

  await page.setContent(html, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: outputPath, type: "png", animations: "disabled" });
  await context.close();
}

async function captureSocialPreview(
  browser: Browser,
  deskPngPath: string,
  outputPath: string,
): Promise<void> {
  const deskB64 = (await readFile(deskPngPath)).toString("base64");
  const context = await browser.newContext({
    viewport: { width: 1280, height: 640 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();

  const html = `<!doctype html>
<html lang="tr">
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      width: 1280px;
      height: 640px;
      background: #f7f3eb;
      color: #1f1c18;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "DejaVu Sans", sans-serif;
      display: grid;
      grid-template-columns: 504px 1fr;
      overflow: hidden;
      border-top: 6px solid #a34323;
    }
    .left {
      padding: 44px 36px 38px 46px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      border-right: 1px solid #ddd5c7;
      background: #fffdf8;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 14px;
    }
    .wordmark-title {
      font-family: Georgia, "Palatino Linotype", "Book Antiqua", Cambria, "Times New Roman", serif;
      font-size: 38px;
      font-weight: 700;
      letter-spacing: 0.02em;
      line-height: 1.05;
      color: #1f1c18;
    }
    .wordmark-sub {
      font-size: 13px;
      font-weight: 700;
      letter-spacing: 0.09em;
      text-transform: uppercase;
      color: #a34323;
      margin-top: 3px;
    }
    .lead {
      font-family: Georgia, "Palatino Linotype", "Book Antiqua", Cambria, "Times New Roman", serif;
      font-size: 24px;
      line-height: 1.35;
      color: #1f1c18;
      margin-top: 26px;
    }
    .desc {
      font-size: 14.5px;
      line-height: 1.55;
      color: #5a544b;
      margin-top: 12px;
    }
    .specs {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
      margin-top: 24px;
    }
    .spec-pill {
      background: #f7f3eb;
      border: 1px solid #ddd5c7;
      border-radius: 5px;
      padding: 10px 12px;
    }
    .spec-k {
      font-size: 10.5px;
      font-weight: 700;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      color: #5a544b;
    }
    .spec-v {
      font-size: 13px;
      font-weight: 700;
      color: #1f1c18;
      margin-top: 3px;
      white-space: nowrap;
    }
    .foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding-top: 16px;
      border-top: 1px solid #ddd5c7;
      font-size: 13px;
      color: #5a544b;
    }
    .version-badge {
      background: #f6e7e1;
      color: #7e3118;
      border: 1px solid #d9b5a7;
      border-radius: 4px;
      padding: 3px 9px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 12px;
      font-weight: 700;
    }
    .right {
      padding: 36px 36px 36px 34px;
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: 16px;
      background: #f7f3eb;
    }
    .frame {
      background: #fffdf8;
      border: 1px solid #c7bdae;
      border-radius: 6px;
      overflow: hidden;
    }
    .frame-bar {
      height: 30px;
      background: #efeae0;
      border-bottom: 1px solid #ddd5c7;
      padding: 0 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12px;
      font-weight: 600;
      color: #5a544b;
    }
    .frame-tag {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 11px;
      color: #7e3118;
      background: #f6e7e1;
      border-radius: 3px;
      padding: 1px 6px;
    }
    .frame-img {
      width: 100%;
      height: auto;
      display: block;
    }
    .caption-strip {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12.5px;
      color: #5a544b;
    }
    .kiosk-chip {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      background: #e6f2f0;
      color: #23524c;
      border: 1px solid #b8d9d4;
      border-radius: 4px;
      padding: 4px 10px;
      font-weight: 700;
      font-size: 12px;
    }
    .kiosk-code {
      background: #a34323;
      color: #ffffff;
      border-radius: 3px;
      padding: 1px 6px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 11px;
    }
  </style>
</head>
<body>
  <section class="left">
    <div>
      <div class="brand">
        <svg width="52" height="52" viewBox="0 0 52 52" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
          <rect x="1" y="1" width="50" height="50" rx="8" fill="#a34323" />
          <path d="M13 17.5C13 15.8431 14.3431 14.5 16 14.5H24.5V37.5H16C14.3431 37.5 13 36.1569 13 34.5V17.5Z" fill="#fffdf8" />
          <path d="M39 17.5C39 15.8431 37.6569 14.5 36 14.5H27.5V37.5H36C37.6569 37.5 39 36.1569 39 34.5V17.5Z" fill="#f7f3eb" />
          <rect x="24.5" y="14.5" width="3" height="23" fill="#7e3118" />
          <line x1="16.5" y1="21" x2="22" y2="21" stroke="#a34323" stroke-width="1.8" stroke-linecap="round" />
          <line x1="16.5" y1="25.5" x2="22" y2="25.5" stroke="#c7bdae" stroke-width="1.8" stroke-linecap="round" />
          <line x1="30" y1="21" x2="35.5" y2="21" stroke="#39776f" stroke-width="1.8" stroke-linecap="round" />
          <line x1="30" y1="25.5" x2="35.5" y2="25.5" stroke="#c7bdae" stroke-width="1.8" stroke-linecap="round" />
        </svg>
        <div>
          <div class="wordmark-title">FARABİ</div>
          <div class="wordmark-sub">Bilgiyle Geleceğe</div>
        </div>
      </div>

      <p class="lead">Okul kütüphanesi yönetimi ve öğrenci okuma platformu.</p>
      <p class="desc">
        Yerel okul ağı için çevrimdışı öncelikli, düşük donanım dostu ve KVKK ilkelerine göre tasarlanmış açık kaynaklı modüler monolit.
      </p>

      <div class="specs">
        <div class="spec-pill">
          <div class="spec-k">Donanım Bütçesi</div>
          <div class="spec-v">64 MB VRAM · Sıfır CDN</div>
        </div>
        <div class="spec-pill">
          <div class="spec-k">Gizlilik &amp; Kiosk</div>
          <div class="spec-v">KVKK · Sıfır T.C. Kimlik</div>
        </div>
        <div class="spec-pill">
          <div class="spec-k">Sunucu Altyapısı</div>
          <div class="spec-v">Pardus 23 · PostgreSQL 16</div>
        </div>
        <div class="spec-pill">
          <div class="spec-k">Barkod &amp; Etiket</div>
          <div class="spec-v">USB HID · QR · Code 128</div>
        </div>
      </div>
    </div>

    <div class="foot">
      <span>github.com/order-afk/Farabi</span>
      <span class="version-badge">v2.3.0 · GNU AGPL v3</span>
    </div>
  </section>

  <section class="right">
    <div class="frame">
      <div class="frame-bar">
        <span>Dolaşım Masası · Kağıt + Kiremit</span>
        <span class="frame-tag">WCAG AA · 1366×768</span>
      </div>
      <img class="frame-img" src="data:image/png;base64,${deskB64}" alt="FARABİ Dolaşım Masası" />
    </div>
    <div class="caption-strip">
      <span>Fastify · Drizzle ORM · PostgreSQL 16 · React</span>
      <span class="kiosk-chip"><span class="kiosk-code">A1</span> Teneffüs Raf Bulucu · Bu Rafta Mevcut</span>
    </div>
  </section>
</body>
</html>`;

  await page.setContent(html, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: outputPath, type: "png", animations: "disabled" });
  await context.close();
}

async function captureAllAssets(browser: Browser): Promise<string[]> {
  await mkdir(ASSETS_DIR, { recursive: true });
  const generated: string[] = [];

  // -------------------------------------------------------------------------
  // 1. Staff Circulation Desk (1366x768, Paper + Tile) + 4. Bulk Shelves & QR
  //    + 5. Theme Engine 3-surface captures
  // -------------------------------------------------------------------------
  const staffContext = await browser.newContext({
    viewport: DESKTOP_VIEWPORT,
    deviceScaleFactor: 1,
    locale: "tr-TR",
  });
  const staffPage = await staffContext.newPage();

  await uiLogin(staffPage, SYNTHETIC_LIBRARIAN_USERNAME);

  // 1. Circulation Desk: select synthetic student SYN-0901 and check out FRB-000006 live
  //    so the desk shows both active student state and a real completed checkout row.
  await staffPage.getByTestId("nav-circulation").click();
  await staffPage.getByTestId("desk-student-input").waitFor({ state: "visible" });
  await staffPage.getByTestId("desk-student-input").fill("SYN-0901");
  await staffPage.getByTestId("desk-select-student-submit").click();
  await staffPage.getByTestId("desk-selected-student").waitFor({ state: "visible" });
  await staffPage.getByTestId("desk-copy-input").fill("FRB-000006");
  await staffPage.getByTestId("desk-checkout-submit").click();
  await staffPage.getByTestId("desk-session-log").waitFor({ state: "visible" });
  await waitForPageSettled(staffPage);

  const circulationPath = path.join(ASSETS_DIR, "circulation-desk.png");
  await staffPage.screenshot({
    path: circulationPath,
    type: "png",
    animations: "disabled",
  });
  generated.push(circulationPath);

  // 4. Bulk Shelf Grid (A1-B4) & Offline QR Labels
  await staffPage.getByTestId("nav-units").click();
  await staffPage.getByTestId("shelves-section").waitFor({ state: "visible" });
  await staffPage.getByTestId("shelf-stickers-pdf-btn").waitFor({ state: "visible" });
  await waitForPageSettled(staffPage);

  await staffPage.evaluate(() => {
    const section = document.querySelector<HTMLElement>('[data-testid="shelves-section"]');
    if (section) {
      const rect = section.getBoundingClientRect();
      window.scrollTo({ top: Math.max(0, window.scrollY + rect.top - 72), behavior: "instant" });
    }
  });
  await staffPage.waitForTimeout(200);

  const shelvesPath = path.join(ASSETS_DIR, "shelves-and-qr.png");
  await staffPage.screenshot({
    path: shelvesPath,
    type: "png",
    animations: "disabled",
  });
  generated.push(shelvesPath);

  // 5. Theme Engine Comparison: navigate to Catalog first, then resize to 920x860
  //    so the full Catalog table (all columns, zero sidebar repetition) fits cleanly in 3-up cards.
  await staffPage.getByTestId("nav-catalog").click();
  await staffPage.waitForSelector('h1:has-text("Katalog")');
  await staffPage.setViewportSize({ width: 920, height: 815 });
  await waitForPageSettled(staffPage);
  await staffPage.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));

  await setAppearance(staffPage, "paper", "terracotta");
  const paperBuf = await staffPage.screenshot({ type: "png", animations: "disabled" });

  await setAppearance(staffPage, "night", "terracotta");
  const nightBuf = await staffPage.screenshot({ type: "png", animations: "disabled" });

  await setAppearance(staffPage, "amoled", "terracotta");
  const amoledBuf = await staffPage.screenshot({ type: "png", animations: "disabled" });

  await setAppearance(staffPage, "paper", "terracotta");
  await staffContext.close();

  const themePath = path.join(ASSETS_DIR, "theme-engine.png");
  await captureThemeComparison(browser, paperBuf, nightBuf, amoledBuf, themePath);
  generated.push(themePath);

  // -------------------------------------------------------------------------
  // 2. Break-Time Shelf Locator / Kiosk (1366x768, Paper + Tile)
  // -------------------------------------------------------------------------
  const kioskContext = await browser.newContext({
    viewport: DESKTOP_VIEWPORT,
    deviceScaleFactor: 1,
    locale: "tr-TR",
  });
  const kioskPage = await kioskContext.newPage();

  await kioskPage.goto(`${WEB_BASE_URL}/?kiosk=${SCHOOL_CODE}&shelf=A1`, {
    waitUntil: "networkidle",
  });
  await setAppearance(kioskPage, "paper", "terracotta");

  // Wait for both v2.3.0 KioskShelfView headings to render with items
  await kioskPage
    .getByTestId("kiosk-shelf-available")
    .getByRole("heading", { name: "Bu Rafta Mevcut" })
    .waitFor({ state: "visible" });
  await kioskPage
    .getByTestId("kiosk-shelf-on-loan")
    .getByRole("heading", { name: "Ödünçte" })
    .waitFor({ state: "visible" });
  await waitForPageSettled(kioskPage);

  const kioskPath = path.join(ASSETS_DIR, "kiosk-shelf-locator.png");
  await kioskPage.screenshot({
    path: kioskPath,
    type: "png",
    animations: "disabled",
  });
  generated.push(kioskPath);
  await kioskContext.close();

  // -------------------------------------------------------------------------
  // 3a. Student Reading Home (1366x768, Paper + Tile)
  // -------------------------------------------------------------------------
  const studentDesktopContext = await browser.newContext({
    viewport: DESKTOP_VIEWPORT,
    deviceScaleFactor: 1,
    locale: "tr-TR",
  });
  const studentDesktopPage = await studentDesktopContext.newPage();

  await uiLogin(studentDesktopPage, SYNTHETIC_STUDENT_USERNAME);
  await studentDesktopPage
    .getByTestId("student-reading-home")
    .waitFor({ state: "visible" });
  await studentDesktopPage
    .getByTestId("reading-annual-goal-card")
    .waitFor({ state: "visible" });
  await waitForPageSettled(studentDesktopPage);

  const studentHomePath = path.join(ASSETS_DIR, "student-reading-home.png");
  await studentDesktopPage.screenshot({
    path: studentHomePath,
    type: "png",
    animations: "disabled",
  });
  generated.push(studentHomePath);
  await studentDesktopContext.close();

  // -------------------------------------------------------------------------
  // 3b. Student Digital Library Card (Mobile 390x844, Paper + Tile)
  // -------------------------------------------------------------------------
  const studentMobileContext = await browser.newContext({
    viewport: MOBILE_VIEWPORT,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: "tr-TR",
  });
  const studentMobilePage = await studentMobileContext.newPage();

  await uiLogin(studentMobilePage, SYNTHETIC_STUDENT_USERNAME);
  await studentMobilePage.getByTestId("bottom-nav-my-card").click();
  await studentMobilePage
    .getByTestId("digital-card-active")
    .waitFor({ state: "visible" });
  await waitForPageSettled(studentMobilePage);

  const studentCardPath = path.join(ASSETS_DIR, "student-card-mobile.png");
  await studentMobilePage.screenshot({
    path: studentCardPath,
    type: "png",
    animations: "disabled",
  });
  generated.push(studentCardPath);
  await studentMobileContext.close();

  // -------------------------------------------------------------------------
  // 6. Offline 1280x640 GitHub Social Preview
  // -------------------------------------------------------------------------
  const socialPath = path.join(ASSETS_DIR, "social-preview.png");
  await captureSocialPreview(browser, circulationPath, socialPath);
  generated.push(socialPath);

  // Verify social-preview is under GitHub's 1 MB upload recommendation
  const socialStat = await stat(socialPath);
  if (socialStat.size >= 1024 * 1024) {
    throw new Error(
      `social-preview.png exceeds 1 MB (${socialStat.size} bytes). Optimize layout or image size.`,
    );
  }

  return generated;
}

async function main(): Promise<void> {
  prepareDatabase();
  const children = await startLocalServers();
  let browser: Browser | undefined;

  try {
    await enrichSyntheticDemoState();

    const executablePath = resolveChromiumExecutablePath();
    browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
    });

    const files = await captureAllAssets(browser);

    console.log("\n[screenshots] Generated assets:");
    let totalBytes = 0;
    for (const file of files) {
      const info = await stat(file);
      totalBytes += info.size;
      const rel = path.relative(REPO_ROOT, file);
      const kb = (info.size / 1024).toFixed(1);
      console.log(`  - ${rel} (${kb} KB)`);
    }
    console.log(`  Total: ${(totalBytes / 1024).toFixed(1)} KB\n`);
  } finally {
    if (browser) {
      await browser.close();
    }
    stopLocalServers(children);
  }
}

main().catch((err: unknown) => {
  console.error("[screenshots] Capture failed:", err);
  process.exitCode = 1;
});
