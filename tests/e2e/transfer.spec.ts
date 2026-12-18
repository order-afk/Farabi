import { createRequire } from "node:module";
import path from "node:path";
import { expect, test } from "@playwright/test";

const SYNTHETIC_LIBRARIAN_USERNAME = "synthetic.librarian";
const SYNTHETIC_STUDENT_USERNAME = "synthetic.student";
const SYNTHETIC_ASSISTANT_USERNAME = "synthetic.student.assistant";
const SYNTHETIC_DEV_PASSWORD =
  process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";
const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

interface WriteXlsxCell {
  value: string | number;
  type: StringConstructor | NumberConstructor;
}

type WriteXlsxFn = (
  rows: WriteXlsxCell[][],
  options: { sheet: string },
) => { toBuffer: () => Promise<Buffer> };

async function buildSampleMebXlsx(runId: string): Promise<Buffer> {
  const apiRequire = createRequire(
    path.resolve(process.cwd(), "apps/farabi-api/package.json"),
  );
  const mod = apiRequire("write-excel-file/node") as
    | WriteXlsxFn
    | { default: WriteXlsxFn };
  const writeXlsxFile = typeof mod === "function" ? mod : mod.default;

  const title = `E2E Çalışkan Öğretmen ${runId}`;
  const author = "Ömer Şimşek";

  const rows: WriteXlsxCell[][] = [
    [
      { value: "Demirbaş No", type: String },
      { value: "ISBN", type: String },
      { value: "Eser Adı", type: String },
      { value: "Yazar", type: String },
      { value: "Yayınevi", type: String },
      { value: "Yayın Yılı", type: String },
    ],
    [
      { value: `E2E-TRF-${runId}-1`, type: String },
      { value: "9780306406157", type: String },
      { value: title, type: String },
      { value: author, type: String },
      { value: "İnkılap", type: String },
      { value: 2024, type: Number },
    ],
    [
      { value: "", type: String },
      { value: "9780306406157", type: String },
      { value: title, type: String },
      { value: author, type: String },
      { value: "İnkılap", type: String },
      { value: 2024, type: Number },
    ],
  ];

  return writeXlsxFile(rows, { sheet: "MEB Envanter" }).toBuffer();
}

test.describe("FARABİ MEB 6-Column Excel & Offline Label PDF E2E", () => {
  test("librarian previews & commits MEB Excel, exports .xlsx and downloads .pdf; student & assistant cannot see tab", async ({
    page,
  }) => {
    const runId = String(Date.now()).slice(-6);
    const xlsxBuffer = await buildSampleMebXlsx(runId);

    // 1. Login as synthetic librarian
    await page.goto("/");
    await page.getByTestId("login-username").fill(SYNTHETIC_LIBRARIAN_USERNAME);
    await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
    await page.getByTestId("login-submit").click();

    await expect(page.getByTestId("nav-librarian-mode")).toBeVisible();
    await expect(page.getByTestId("nav-transfer")).toBeVisible();

    // 2. Open Veri & Etiket tab
    await page.getByTestId("nav-transfer").click();
    await expect(page.getByTestId("meb-preview-btn")).toBeVisible();

    // 3. Upload dynamically generated 6-column .xlsx and preview
    await page.getByTestId("meb-file-input").setInputFiles({
      name: `meb-e2e-${runId}.xlsx`,
      mimeType: XLSX_MIME,
      buffer: xlsxBuffer,
    });
    await page.getByTestId("meb-preview-btn").click();

    await expect(page.getByTestId("meb-preview-summary")).toBeVisible();
    await expect(page.getByTestId("meb-valid-count")).toContainText(
      "Geçerli: 2",
    );
    await expect(page.getByTestId("meb-preview-table")).toContainText(
      `E2E Çalışkan Öğretmen ${runId}`,
    );

    // 4. Commit valid rows and verify Turkish success banner
    await page.getByTestId("meb-commit-btn").click();
    await expect(page.getByTestId("meb-commit-success")).toContainText(
      "2 nüsha eklendi",
    );
    await expect(page.getByTestId("meb-commit-success")).toContainText(
      "1 yeni eser",
    );

    // 5. Export MEB Excel (.xlsx) download check
    const xlsxDownloadPromise = page.waitForEvent("download");
    await page.getByTestId("meb-export-btn").click();
    const xlsxDownload = await xlsxDownloadPromise;
    expect(xlsxDownload.suggestedFilename()).toMatch(/\.xlsx$/i);

    // 6. Generate & download barcode/spine label PDF (.pdf)
    const pdfDownloadPromise = page.waitForEvent("download");
    await page.getByTestId("labels-pdf-btn").click();
    const pdfDownload = await pdfDownloadPromise;
    expect(pdfDownload.suggestedFilename()).toMatch(/\.pdf$/i);

    // 7. Student assistant must NOT see Veri & Etiket nav tab
    await page.getByTestId("logout-button").click();
    await expect(page.getByTestId("login-username")).toBeVisible();

    await page.getByTestId("login-username").fill(SYNTHETIC_ASSISTANT_USERNAME);
    await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
    await page.getByTestId("login-submit").click();
    await expect(page.getByTestId("nav-librarian-mode")).toBeVisible();
    await expect(page.getByTestId("nav-transfer")).toHaveCount(0);

    // 8. Student must NOT see Veri & Etiket nav tab
    await page.getByTestId("logout-button").click();
    await expect(page.getByTestId("login-username")).toBeVisible();

    await page.getByTestId("login-username").fill(SYNTHETIC_STUDENT_USERNAME);
    await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
    await page.getByTestId("login-submit").click();
    await expect(page.getByTestId("nav-student-mode")).toBeVisible();
    await expect(page.getByTestId("nav-transfer")).toHaveCount(0);
  });
});
