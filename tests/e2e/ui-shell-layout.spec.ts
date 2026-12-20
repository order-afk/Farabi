import { expect, test, type Page } from "@playwright/test";

const SYNTHETIC_LIBRARIAN_USERNAME = "synthetic.librarian";
const SYNTHETIC_STUDENT_USERNAME = "synthetic.student";
const SYNTHETIC_DEV_PASSWORD =
  process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";

async function login(page: Page, username: string) {
  await page.goto("/");
  await page.getByTestId("login-username").fill(username);
  await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
  await page.getByTestId("login-submit").click();
}

async function assertNoHorizontalOverflow(page: Page, label: string) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    dims.scrollWidth,
    `Horizontal overflow detected on ${label}`,
  ).toBeLessThanOrEqual(dims.innerWidth);
}

test.describe("FARABİ v1.2.0-a Design System & Shell Layout Regression E2E", () => {
  test("librarian desktop 1366x768 shows grouped sidebar, single top-bar lookup, theme switching, and zero overflow", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await login(page, SYNTHETIC_LIBRARIAN_USERNAME);

    const sidebar = page.getByTestId("nav-librarian-mode");
    await expect(sidebar).toBeVisible();
    await expect(sidebar).toContainText("Günlük İşlem");
    await expect(sidebar).toContainText("Koleksiyon");
    await expect(sidebar).toContainText("Yönetim");

    // Default theme when localStorage is empty must be Light (Warm Ivory)
    const initialTheme = await page.evaluate(
      () => document.documentElement.dataset.theme,
    );
    expect(initialTheme).toBe("light");

    // Circulation Desk: top-bar barcode lookup is paused so USB HID 2-step flow is isolated
    await page.getByTestId("nav-circulation").click();
    await expect(page.getByTestId("barcode-input")).toHaveCount(0);
    await assertNoHorizontalOverflow(page, "Dolaşım Masası (Light 1366x768)");

    // Catalog: single global barcode lookup in header
    await page.getByTestId("nav-catalog").click();
    await expect(page.getByTestId("barcode-input")).toHaveCount(1);
    await expect(page.getByTestId("barcode-input")).toBeVisible();
    await assertNoHorizontalOverflow(page, "Katalog (Light 1366x768)");

    // Loans: single global barcode lookup in header
    await page.getByTestId("nav-loans").click();
    await expect(page.getByTestId("barcode-input")).toHaveCount(1);
    await assertNoHorizontalOverflow(page, "Ödünçler (Light 1366x768)");

    // Students: zero overflow in Light mode
    await page.getByTestId("nav-students").click();
    await assertNoHorizontalOverflow(page, "Öğrenciler (Light 1366x768)");

    // Reports & Clearance tab: zero overflow in Light mode
    await page.getByTestId("nav-reports").click();
    await expect(page.getByTestId("reports-page")).toBeVisible();
    await assertNoHorizontalOverflow(page, "Raporlar Genel (Light 1366x768)");
    await page.getByTestId("reports-tab-clearance").click();
    await expect(page.getByTestId("clearance-report-section")).toBeVisible();
    await assertNoHorizontalOverflow(
      page,
      "Raporlar İlişik Kesme (Light 1366x768)",
    );

    // Ops & Settings: zero overflow + Turkish audit labels (no raw AUTH_LOGIN)
    await page.getByTestId("nav-ops").click();
    await expect(page.getByTestId("ops-settings-page")).toBeVisible();
    await expect(page.getByTestId("audit-feed-table")).toBeVisible();
    await expect(page.getByTestId("audit-feed-table")).not.toContainText(
      "AUTH_LOGIN",
    );
    await assertNoHorizontalOverflow(page, "Ayarlar & Yedek (Light 1366x768)");

    // Toggle to Dark Mode (Reading Room Anthracite) and re-check layout
    const themeToggle = page.getByTestId("theme-toggle");
    await themeToggle.click();
    await expect(themeToggle).toContainText("Açık Tema");
    const darkState = await page.evaluate(() => ({
      dataTheme: document.documentElement.dataset.theme,
      hasDarkClass: document.documentElement.classList.contains("dark"),
    }));
    expect(darkState.dataTheme).toBe("dark");
    expect(darkState.hasDarkClass).toBe(true);

    await assertNoHorizontalOverflow(page, "Ayarlar & Yedek (Dark 1366x768)");
    await page.getByTestId("nav-students").click();
    await assertNoHorizontalOverflow(page, "Öğrenciler (Dark 1366x768)");
    await page.getByTestId("nav-catalog").click();
    await assertNoHorizontalOverflow(page, "Katalog (Dark 1366x768)");
    await page.getByTestId("nav-circulation").click();
    await assertNoHorizontalOverflow(page, "Dolaşım Masası (Dark 1366x768)");
  });

  test("student mobile 375x812 uses single-row header with Hesap menu and preserves white barcode quiet zone in both themes", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await login(page, SYNTHETIC_STUDENT_USERNAME);

    await expect(page.getByTestId("student-bottom-nav")).toBeVisible();
    await expect(page.getByTestId("account-menu-button")).toBeVisible();
    await expect(page.getByTestId("barcode-input")).toHaveCount(0);

    // Navigate to Digital Card in Light mode
    await page.getByTestId("bottom-nav-my-card").click();
    const quietZone = page.getByTestId("digital-card-quiet-zone");
    await expect(quietZone).toBeVisible();
    expect(
      await quietZone.evaluate((el) => getComputedStyle(el).backgroundColor),
    ).toBe("rgb(255, 255, 255)");
    await assertNoHorizontalOverflow(page, "Student Mobile Light 375x812");

    // Open Hesap menu popover and switch to Dark Mode
    await page.getByTestId("account-menu-button").click();
    await expect(page.getByTestId("account-menu-popover")).toBeVisible();
    const themeToggle = page.getByTestId("theme-toggle");
    await expect(themeToggle).toBeVisible();
    await themeToggle.click();
    await expect(themeToggle).toContainText("Açık Tema");

    // Dismiss popover via Escape and verify Dark mode quiet zone + zero overflow
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("account-menu-popover")).toHaveCount(0);
    expect(
      await quietZone.evaluate((el) => getComputedStyle(el).backgroundColor),
    ).toBe("rgb(255, 255, 255)");
    await assertNoHorizontalOverflow(page, "Student Mobile Dark 375x812");
  });
});
