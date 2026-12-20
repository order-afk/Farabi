import { expect, test, type Page } from "@playwright/test";

const SYNTHETIC_STUDENT_USERNAME = "synthetic.student";
const SYNTHETIC_DEV_PASSWORD =
  process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";

test.use({
  viewport: { width: 375, height: 812 },
  hasTouch: true,
});

async function loginAsStudent(page: Page) {
  await page.goto("/");
  await page.getByTestId("login-username").fill(SYNTHETIC_STUDENT_USERNAME);
  await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
  await page.getByTestId("login-submit").click();
  await expect(page.getByTestId("student-bottom-nav")).toBeVisible();
}

async function assertNoHorizontalOverflow(page: Page, screenLabel: string) {
  const dimensions = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    dimensions.scrollWidth,
    `Horizontal overflow detected on ${screenLabel}`,
  ).toBeLessThanOrEqual(dimensions.innerWidth);
}

async function assertBarcodeQuietZoneWhite(page: Page, testId: string, label: string) {
  const bg = await page
    .getByTestId(testId)
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(bg, `Barcode quiet zone must stay #ffffff on ${label}`).toBe(
    "rgb(255, 255, 255)",
  );
}

async function setMobileTheme(page: Page, target: "light" | "dark") {
  await page.getByTestId("account-menu-button").click();
  await expect(page.getByTestId("account-menu-popover")).toBeVisible();
  const themeToggle = page.getByTestId("theme-toggle");
  await expect(themeToggle).toBeVisible();
  const currentTheme = await page.evaluate(
    () => document.documentElement.dataset.theme,
  );
  if (currentTheme !== target) {
    await themeToggle.click();
    await page
      .getByTestId(target === "dark" ? "surface-night" : "surface-paper")
      .click();
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.dataset.theme),
      )
      .toBe(target);
  }
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("account-menu-popover")).toHaveCount(0);
}

test.describe("FARABİ Student Mobile-First UI & Digital Library Card E2E", () => {
  test("student 375x812 passes Light & Dark visual/layout QA, touch targets, discovery cards, and white barcode quiet zone in normal & Scan Mode", async ({
    page,
  }) => {
    await loginAsStudent(page);

    // 1. Staff tabs and librarian barcode input must NOT be in the DOM
    await expect(page.getByTestId("nav-students")).toHaveCount(0);
    await expect(page.getByTestId("nav-circulation")).toHaveCount(0);
    await expect(page.getByTestId("nav-transfer")).toHaveCount(0);
    await expect(page.getByTestId("barcode-input")).toHaveCount(0);

    // 2. Verify all 5 bottom nav touch targets are >= 44px tall
    for (const navTestId of [
      "bottom-nav-reading-home",
      "bottom-nav-my-library",
      "bottom-nav-browse",
      "bottom-nav-my-loans",
      "bottom-nav-my-card",
    ]) {
      const navBox = await page.getByTestId(navTestId).boundingBox();
      expect(navBox, `${navTestId} must render`).not.toBeNull();
      expect(
        navBox!.height,
        `${navTestId} touch target must be >= 44px`,
      ).toBeGreaterThanOrEqual(44);
    }

    // 3. Light Mode pass across all student screens
    await expect(page.getByTestId("student-reading-home")).toBeVisible();
    await assertNoHorizontalOverflow(page, "Okuma Alanım (Light 375x812)");

    await page.getByTestId("bottom-nav-my-library").click();
    await expect(page.getByTestId("student-library-page")).toBeVisible();
    await assertNoHorizontalOverflow(page, "Kitaplığım (Light 375x812)");

    await page.getByTestId("bottom-nav-browse").click();
    await expect(page.getByTestId("student-summary-strip")).toBeVisible();
    await expect(page.getByTestId("catalog-type-pills")).toBeVisible();
    await expect(page.getByTestId("catalog-table")).toBeVisible();
    await expect(page.getByTestId("book-cover").first()).toBeVisible();
    await assertNoHorizontalOverflow(page, "Katalog (Light 375x812)");

    await page.getByTestId("material-detail-button").first().click();
    await expect(page.getByTestId("material-detail-title")).toBeVisible();
    await expect(page.getByTestId("book-cover").first()).toBeVisible();
    await assertNoHorizontalOverflow(page, "Materyal Detay (Light 375x812)");
    await page.getByTestId("back-to-catalog").click();
    await expect(page.getByTestId("catalog-table")).toBeVisible();

    await page.getByTestId("bottom-nav-my-loans").click();
    await expect(
      page.getByRole("heading", { name: "Ödünçlerim ve Rezervasyonlarım" }),
    ).toBeVisible();
    await expect(page.getByTestId("student-summary-strip")).toBeVisible();
    await assertNoHorizontalOverflow(page, "Ödünçlerim (Light 375x812)");

    await page.getByTestId("bottom-nav-my-card").click();
    const barcodeSvg = page.getByTestId("digital-card-barcode-svg");
    await expect(barcodeSvg).toBeVisible();

    const box = await barcodeSvg.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(120);
    expect(box!.height).toBeGreaterThan(30);

    // Ensure Scan Mode button is accessible above the bottom navigation bar
    const scanToggle = page.getByTestId("card-scan-focus-toggle");
    await scanToggle.scrollIntoViewIfNeeded();
    const scanBox = await scanToggle.boundingBox();
    const bottomNavBox = await page.getByTestId("student-bottom-nav").boundingBox();
    expect(scanBox).not.toBeNull();
    expect(scanBox!.height).toBeGreaterThanOrEqual(44);
    expect(scanBox!.y + scanBox!.height).toBeLessThanOrEqual(bottomNavBox!.y + 1);

    await assertBarcodeQuietZoneWhite(
      page,
      "digital-card-quiet-zone",
      "Dijital Kartım (Light)",
    );
    await assertNoHorizontalOverflow(page, "Dijital Kartım (Light 375x812)");

    // Never persist card token in localStorage or sessionStorage
    const storedTokenLeak = await page.evaluate(() => {
      const checkStorage = (storage: Storage) => {
        for (let i = 0; i < storage.length; i += 1) {
          const key = storage.key(i);
          if (!key) continue;
          const val = storage.getItem(key) ?? "";
          if (val.includes("frb_card_")) return true;
        }
        return false;
      };
      return checkStorage(localStorage) || checkStorage(sessionStorage);
    });
    expect(storedTokenLeak).toBe(false);

    // 4. Open Okutma Modu in Light Mode
    await scanToggle.click();
    await expect(page.getByTestId("card-scan-focus-overlay")).toBeVisible();
    await expect(
      page.getByTestId("digital-card-barcode-overlay-svg"),
    ).toBeVisible();
    await assertBarcodeQuietZoneWhite(
      page,
      "digital-card-overlay-quiet-zone",
      "Okutma Modu (Light)",
    );
    await assertNoHorizontalOverflow(page, "Okutma Modu (Light 375x812)");
    await page.getByTestId("card-scan-focus-close").click();
    await expect(page.getByTestId("card-scan-focus-overlay")).toHaveCount(0);

    // 5. Switch to Dark Mode via Hesap menu and verify ALL student screens + Scan Mode
    await setMobileTheme(page, "dark");

    await assertBarcodeQuietZoneWhite(
      page,
      "digital-card-quiet-zone",
      "Dijital Kartım (Dark)",
    );
    await assertNoHorizontalOverflow(page, "Dijital Kartım (Dark 375x812)");

    await page.getByTestId("card-scan-focus-toggle").click();
    await expect(page.getByTestId("card-scan-focus-overlay")).toBeVisible();
    await assertBarcodeQuietZoneWhite(
      page,
      "card-scan-focus-overlay",
      "Okutma Modu Overlay (Dark)",
    );
    await assertBarcodeQuietZoneWhite(
      page,
      "digital-card-overlay-quiet-zone",
      "Okutma Modu Barcode (Dark)",
    );
    await assertNoHorizontalOverflow(page, "Okutma Modu (Dark 375x812)");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("card-scan-focus-overlay")).toHaveCount(0);

    await page.getByTestId("bottom-nav-browse").click();
    await expect(page.getByTestId("catalog-table")).toBeVisible();
    await expect(page.getByTestId("book-cover").first()).toBeVisible();
    await assertNoHorizontalOverflow(page, "Katalog (Dark 375x812)");

    await page.getByTestId("material-detail-button").first().click();
    await expect(page.getByTestId("material-detail-title")).toBeVisible();
    await expect(page.getByTestId("book-cover").first()).toHaveAttribute(
      "data-cover-size",
      "lg",
    );
    await assertNoHorizontalOverflow(page, "Materyal Detay (Dark 375x812)");
    await page.getByTestId("back-to-catalog").click();
    await expect(page.getByTestId("catalog-table")).toBeVisible();

    await page.getByTestId("bottom-nav-my-loans").click();
    await expect(
      page.getByRole("heading", { name: "Ödünçlerim ve Rezervasyonlarım" }),
    ).toBeVisible();
    await assertNoHorizontalOverflow(page, "Ödünçlerim (Dark 375x812)");
  });

  test("revoked card UI state hides barcode and shows Turkish guidance alert (network intercept)", async ({
    page,
  }) => {
    await page.route("**/api/v1/me/library-card", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          status: "revoked",
          student: {
            schoolName: "Farabi Anadolu Lisesi",
            schoolCode: "FARABI-DZC-001",
            fullName: "Sentetik Öğrenci",
            schoolNumber: "SYN-0901",
            grade: "9",
            section: "A",
          },
          revokedAt: "2026-12-10T09:00:00.000Z",
          message:
            "Kütüphane kartınız iptal edilmiştir. Yeni kart almak için okul kütüphanecisine başvurunuz.",
        }),
      });
    });

    await loginAsStudent(page);
    await page.getByTestId("bottom-nav-my-card").click();

    const alert = page.getByTestId("digital-card-inactive-alert");
    await expect(alert).toBeVisible();
    await expect(alert).toContainText("Kütüphane kartınız iptal edilmiştir");
    await expect(page.getByTestId("digital-card-barcode-svg")).toHaveCount(0);
    await assertNoHorizontalOverflow(page, "Dijital Kartım (İptal Edildi)");
  });
});
