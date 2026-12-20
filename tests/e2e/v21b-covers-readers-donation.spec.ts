import { expect, test } from "@playwright/test";

const SYNTHETIC_ADMIN_USERNAME = "synthetic.school.admin";
const SYNTHETIC_DEV_PASSWORD =
  process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";

// Minimal valid 1x1 PNG buffer
const TINY_PNG_BUFFER = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

test.describe("FARABİ v2.1-b: Book Covers, Monthly Readers PDF & Copy Donation E2E", () => {
  test("admin uploads/removes cover, adds donated copy, opens Ayın Okurları tab, downloads A4 PDF, no overflow", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto("/");
    await page.getByTestId("login-username").fill(SYNTHETIC_ADMIN_USERNAME);
    await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
    await page.getByTestId("login-submit").click();
    await expect(page.getByTestId("nav-librarian-mode")).toBeVisible();

    // 1. Open catalog -> first material detail
    await page.getByTestId("nav-catalog").click();
    const firstDetailBtn = page.getByTestId("material-detail-button").first();
    await expect(firstDetailBtn).toBeVisible();
    await firstDetailBtn.click();
    await expect(page.getByTestId("material-detail-title")).toBeVisible();

    // Check overflow on desktop MaterialDetailPage
    const desktopDetailOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(desktopDetailOverflow).toBe(false);

    // Check overflow on mobile MaterialDetailPage
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.getByTestId("mobile-menu-button")).toBeVisible();
    const mobileDetailOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(mobileDetailOverflow).toBe(false);
    await page.setViewportSize({ width: 1366, height: 768 });
    await expect(page.getByTestId("nav-catalog")).toBeVisible();

    try {
      // Upload valid tiny PNG cover
      await page.getByTestId("material-cover-upload-input").setInputFiles({
        name: "cover.png",
        mimeType: "image/png",
        buffer: TINY_PNG_BUFFER,
      });
      await expect(page.getByTestId("book-cover-image")).toBeVisible();

      // Add a manual copy with donorNote (retry-safe unique barcode)
      const assetCode = `DON-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 1000)}`;
      await page.getByTestId("copy-asset-input").fill(assetCode);
      await page
        .getByTestId("copy-donor-note-input")
        .fill("10-B sınıfından anonim bağış");
      await page.getByTestId("add-copy-submit").click();
      await expect(page.getByTestId("material-donor-badge")).toBeVisible();
    } finally {
      const removeBtn = page.getByTestId("material-cover-remove-button");
      if (await removeBtn.isVisible().catch(() => false)) {
        await removeBtn.click();
        await expect(removeBtn).toBeHidden();
      }
    }

    // 2. Open Reports -> Ayın Okurları tab -> verify layout & PDF download
    await page.getByTestId("nav-reports").click();
    await expect(page.getByTestId("reports-tab-monthly-readers")).toBeVisible();
    await page.getByTestId("reports-tab-monthly-readers").click();
    await expect(page.getByTestId("monthly-readers-panel")).toBeVisible();

    const readersOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(readersOverflow).toBe(false);

    const pdfDownloadPromise = page.waitForEvent("download");
    await page.getByTestId("monthly-readers-pdf-btn").click();
    const pdfDownload = await pdfDownloadPromise;
    expect(pdfDownload.suggestedFilename()).toMatch(
      /^farabi-ayin-okurlari-\d{4}-\d{2}\.pdf$/,
    );
  });
});
