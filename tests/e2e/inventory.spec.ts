import { expect, test } from "@playwright/test";

const SYNTHETIC_LIBRARIAN_USERNAME = "synthetic.librarian";
const SYNTHETIC_STUDENT_USERNAME = "synthetic.student";
const SYNTHETIC_DEV_PASSWORD =
  process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";

test.describe("FARABİ Inventory, Copies & USB HID Barcode Lookup E2E", () => {
  test("librarian creates material, adds manual & auto copies, scans via USB HID burst; student sees read-only catalog", async ({
    page,
  }) => {
    const runId = String(Date.now()).slice(-6);
    const materialTitle = `E2E Algoritmalar ${runId}`;
    const manualAssetCode = `E2E-${runId}-A`;

    // 1. Login as synthetic librarian
    await page.goto("/");
    await page.getByTestId("login-username").fill(SYNTHETIC_LIBRARIAN_USERNAME);
    await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
    await page.getByTestId("login-submit").click();

    await expect(page.getByTestId("nav-librarian-mode")).toBeVisible();

    // 2. Open Katalog and create a new material
    await page.getByTestId("nav-catalog").click();
    await expect(page.getByTestId("barcode-input")).toBeVisible();
    await expect(page.getByTestId("catalog-table")).toBeVisible();

    await page.getByTestId("new-material-button").click();
    await page.getByTestId("material-title-input").fill(materialTitle);
    await page.getByTestId("material-author-input").fill("Sentetik Yazar");
    await page.getByTestId("create-material-submit").click();

    // 3. On Material Detail page, add 2 physical copies (1 manual, 1 blank auto-generated)
    await expect(page.getByTestId("material-detail-title")).toHaveText(
      materialTitle,
    );

    await page.getByTestId("copy-asset-input").fill(manualAssetCode);
    await page.getByTestId("add-copy-submit").click();
    await expect(page.getByTestId("copies-table")).toContainText(
      manualAssetCode,
    );

    // Leave Demirbaş blank for server-side auto-generation
    await page.getByTestId("copy-asset-input").fill("");
    await page.getByTestId("add-copy-submit").click();

    await expect(page.getByTestId("material-copy-count")).toHaveText("2 Nüsha");

    // 4. Move focus outside any input and trigger a rapid USB HID scan burst (< 50 ms/key + Enter)
    await page.getByTestId("material-detail-title").click();
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    });

    await page.keyboard.type(manualAssetCode, { delay: 15 });
    await page.keyboard.press("Enter");

    const barcodeResult = page.getByTestId("barcode-result");
    await expect(barcodeResult).toBeVisible();
    await expect(barcodeResult).toContainText(manualAssetCode);
    await expect(barcodeResult).toContainText(materialTitle);

    // 5. Logout and login as synthetic student
    await page.getByTestId("logout-button").click();
    await expect(page.getByTestId("login-username")).toBeVisible();

    await page.getByTestId("login-username").fill(SYNTHETIC_STUDENT_USERNAME);
    await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
    await page.getByTestId("login-submit").click();

    await expect(page.getByTestId("nav-student-mode")).toBeVisible();

    // Student must NOT see librarian mutation buttons or barcode-input in the DOM
    await expect(page.getByTestId("barcode-input")).toHaveCount(0);
    await expect(page.getByTestId("new-material-button")).toHaveCount(0);

    // Search the created material in Katalog and verify availability badge
    await page.getByTestId("nav-browse").click();
    await page.getByTestId("catalog-search").fill(materialTitle);
    await page.getByTestId("catalog-search-submit").click();

    const catalogTable = page.getByTestId("catalog-table");
    await expect(catalogTable).toContainText(materialTitle);
    await expect(catalogTable).toContainText("Müsait: 2/2");
  });
});
