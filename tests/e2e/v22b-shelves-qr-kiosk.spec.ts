import { expect, test, type Page } from "@playwright/test";

const SYNTHETIC_ADMIN_USERNAME = "synthetic.school.admin";
const SYNTHETIC_DEV_PASSWORD =
  process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";
const SCHOOL_CODE = "DZC-FARABI-AL";

async function loginAsAdmin(page: Page) {
  await page.context().clearCookies();
  await page.goto("/");
  await page.getByTestId("login-username").fill(SYNTHETIC_ADMIN_USERNAME);
  await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
  await page.getByTestId("login-submit").click();
  await expect(page.getByTestId("nav-librarian-mode")).toBeVisible();
}

test.describe("FARABİ v2.2-b: Physical Shelves, QR Sticker PDF & Break-Time Kiosk E2E", () => {
  test("batch grid A1..B2, assign copy to B2, download A4 QR PDF, login-free kiosk, kill-switch & zero overflow", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await loginAsAdmin(page);

    // 1. Units -> Generate batch shelves A1..B2 -> Download A4 QR Sticker PDF
    await page.getByTestId("nav-units").click();
    await expect(page.getByTestId("shelves-section")).toBeVisible();
    await page.getByTestId("shelf-start-row-select").selectOption("A");
    await page.getByTestId("shelf-end-row-select").selectOption("B");
    await page.getByTestId("shelf-start-col-input").fill("1");
    await page.getByTestId("shelf-end-col-input").fill("2");
    await page.getByTestId("shelf-batch-submit").click();
    await expect(page.getByTestId("shelves-table")).toContainText("B2");

    const pdfDownloadPromise = page.waitForEvent("download");
    await page.getByTestId("shelf-stickers-pdf-btn").click();
    const pdfDownload = await pdfDownloadPromise;
    expect(pdfDownload.suggestedFilename()).toMatch(
      /^raf-qr-etiketleri-\d{4}-\d{2}-\d{2}\.pdf$/,
    );

    // 2. Open first catalog material -> add copy assigned to shelf B2
    await page.getByTestId("nav-catalog").click();
    const firstDetailBtn = page.getByTestId("material-detail-button").first();
    await expect(firstDetailBtn).toBeVisible();
    await firstDetailBtn.click();
    await expect(page.getByTestId("material-detail-title")).toBeVisible();
    const materialTitle = (
      await page.getByTestId("material-detail-title").innerText()
    ).trim();

    const shelfSelect = page.getByTestId("copy-shelf-select");
    await expect(shelfSelect).toBeVisible();
    const b2Value = await shelfSelect
      .locator("option", { hasText: "B2" })
      .first()
      .getAttribute("value");
    expect(b2Value).toBeTruthy();
    await shelfSelect.selectOption(b2Value!);

    const assetCode = `SHF-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 1000)}`;
    await page.getByTestId("copy-asset-input").fill(assetCode);
    await page.getByTestId("add-copy-submit").click();
    await expect(
      page.getByTestId("copy-shelf-badge").filter({ hasText: "B2" }).first(),
    ).toBeVisible();

    // 3. Verify Login-Free Kiosk directly via ?kiosk=SCHOOL_CODE&shelf=B2
    await page.goto(`/?kiosk=${SCHOOL_CODE}&shelf=B2`);
    await expect(page.getByTestId("kiosk-page")).toBeVisible();
    await expect(page.getByTestId("kiosk-result-card").first()).toBeVisible();
    await expect(page.getByTestId("kiosk-page")).toContainText(materialTitle);
    await expect(
      page.getByTestId("kiosk-shelf-badge").filter({ hasText: "B2" }).first(),
    ).toBeVisible();

    // Zero horizontal overflow checks at 1366x768 & 375x812 in paper & amoled
    try {
      for (const theme of ["paper", "amoled"] as const) {
        await page.evaluate((t) => {
          document.documentElement.dataset.theme = t;
        }, theme);
        for (const vp of [
          { width: 1366, height: 768 },
          { width: 375, height: 812 },
        ]) {
          await page.setViewportSize(vp);
          await expect(page.getByTestId("kiosk-page")).toBeVisible();
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth > window.innerWidth,
          );
          expect(overflow, `kiosk overflow (${theme} ${vp.width}x${vp.height})`).toBe(
            false,
          );
        }
      }
    } finally {
      await page.evaluate(() => {
        document.documentElement.dataset.theme = "paper";
      });
    }

    // 4. Test admin kiosk kill-switch (restore ON inside try...finally)
    await page.setViewportSize({ width: 1366, height: 768 });
    // Opening the kiosk ended the admin session.
    await loginAsAdmin(page);
    await page.getByTestId("nav-ops").click();
    const kioskCheckbox = page.getByTestId("policy-kiosk-enabled-checkbox");
    await expect(kioskCheckbox).toBeVisible();
    try {
      await kioskCheckbox.uncheck();
      await page.getByTestId("policy-save-btn").click();
      await expect(page.getByTestId("ops-settings-page")).toContainText(
        "Kütüphane dolaşım politikası güncellendi.",
      );

      await page.goto(`/?kiosk=${SCHOOL_CODE}`);
      await expect(page.getByTestId("kiosk-disabled-notice")).toBeVisible();
    } finally {
      await page.evaluate(() => {
        document.documentElement.dataset.theme = "paper";
      });
      await page.setViewportSize({ width: 1366, height: 768 });
      // Opening the kiosk ended the admin session.
      await loginAsAdmin(page);
      await page.getByTestId("nav-ops").click();
      const cb = page.getByTestId("policy-kiosk-enabled-checkbox");
      await expect(cb).toBeVisible();
      if (!(await cb.isChecked())) {
        await cb.check();
        await page.getByTestId("policy-save-btn").click();
        await expect(page.getByTestId("ops-settings-page")).toContainText(
          "Kütüphane dolaşım politikası güncellendi.",
        );
      }
    }
  });
});
