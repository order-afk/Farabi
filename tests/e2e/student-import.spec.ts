import { createRequire } from "node:module";
import path from "node:path";
import { expect, test } from "@playwright/test";

const SYNTHETIC_LIBRARIAN_USERNAME = "synthetic.librarian";
const SYNTHETIC_DEV_PASSWORD =
  process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";
const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

interface WriteXlsxCell {
  value: string;
  type: StringConstructor;
}

type WriteXlsxFn = (
  rows: WriteXlsxCell[][],
  options: { sheet: string },
) => { toBuffer: () => Promise<Buffer> };

async function buildStudentImportXlsx(
  headers: readonly string[],
  dataRows: readonly (readonly string[])[],
): Promise<Buffer> {
  const apiRequire = createRequire(
    path.resolve(process.cwd(), "apps/farabi-api/package.json"),
  );
  const mod = apiRequire("write-excel-file/node") as
    | WriteXlsxFn
    | { default: WriteXlsxFn };
  const writeXlsxFile = typeof mod === "function" ? mod : mod.default;

  const rows: WriteXlsxCell[][] = [
    headers.map((h) => ({ value: h, type: String })),
    ...dataRows.map((r) => r.map((cell) => ({ value: cell, type: String }))),
  ];

  return writeXlsxFile(rows, { sheet: "Öğrenci Listesi" }).toBuffer();
}

test.describe("FARABİ Bulk Student Excel Import & Class Card PDF E2E", () => {
  test("librarian downloads template, rejects extra-column file, imports students via preview→commit, and downloads class-filtered card PDF", async ({
    page,
  }) => {
    const runId = String(Date.now()).slice(-6);
    const schoolNo = `E2E-IMP-${runId}`;
    const classSection = `9/E${runId.slice(-2)}`;

    // 1. Login as synthetic librarian
    await page.goto("/");
    await page.getByTestId("login-username").fill(SYNTHETIC_LIBRARIAN_USERNAME);
    await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
    await page.getByTestId("login-submit").click();

    await expect(page.getByTestId("nav-students")).toBeVisible();
    await page.getByTestId("nav-students").click();
    await expect(page.getByTestId("students-table")).toBeVisible();

    // 2. Open bulk Excel import panel & download template
    await page.getByTestId("student-import-toggle").click();
    await expect(page.getByTestId("student-import-panel")).toBeVisible();

    const tplDownloadPromise = page.waitForEvent("download");
    await page.getByTestId("student-import-template-btn").click();
    const tplDownload = await tplDownloadPromise;
    expect(tplDownload.suggestedFilename()).toMatch(/\.xlsx$/i);

    // 3. Reject file with extra column under KVKK allowlist
    const badBuffer = await buildStudentImportXlsx(
      ["Okul No", "Ad", "Soyad", "Sınıf / Şube", "Fazladan Sutun"],
      [[`${schoolNo}-BAD`, "Test", "Ogrenci", classSection, "Yasak"]],
    );
    await page.getByTestId("student-import-file-input").setInputFiles({
      name: `students-bad-${runId}.xlsx`,
      mimeType: XLSX_MIME,
      buffer: badBuffer,
    });
    await page.getByTestId("student-import-preview-btn").click();
    await expect(page.getByTestId("student-import-error")).toContainText("KVKK");

    // 4. Upload valid 4-column .xlsx, preview, and commit with auto card issuance
    const validBuffer = await buildStudentImportXlsx(
      ["Okul No", "Ad", "Soyad", "Sınıf / Şube"],
      [[schoolNo, "Örnek", "Öğrenci", classSection]],
    );
    await page.getByTestId("student-import-file-input").setInputFiles({
      name: `students-ok-${runId}.xlsx`,
      mimeType: XLSX_MIME,
      buffer: validBuffer,
    });
    await page.getByTestId("student-import-preview-btn").click();

    await expect(page.getByTestId("student-import-preview")).toBeVisible();
    await expect(page.getByTestId("student-import-count-create")).toContainText(
      "Yeni: 1",
    );
    await page.getByTestId("student-import-commit-btn").click();

    await expect(page.getByTestId("students-status")).toContainText(
      "1 yeni eklendi",
    );
    await expect(page.getByTestId("students-status")).toContainText(
      "1 yeni kart oluşturuldu",
    );

    // 5. Select imported class/section and download bulk A4 2×4 card PDF
    const classSelect = page.getByTestId("students-cards-pdf-class-select");
    await expect(classSelect).toContainText(classSection);
    await classSelect.selectOption(classSection);

    const pdfDownloadPromise = page.waitForEvent("download");
    await page.getByTestId("students-cards-pdf-btn").click();
    const pdfDownload = await pdfDownloadPromise;
    expect(pdfDownload.suggestedFilename()).toMatch(/\.pdf$/i);
  });
});
