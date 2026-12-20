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

test.describe("FARABİ v1.2.0 Design System & Shell Layout Regression E2E", () => {
  test("login landing renders interactive 4-page welcome book with zero overflow at 1366x768 and 375x812 in Light & Dark", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto("/");

    const book = page.getByTestId("welcome-book");
    const indicator = page.getByTestId("welcome-book-page-indicator");
    const nextBtn = page.getByTestId("welcome-book-next");
    const prevBtn = page.getByTestId("welcome-book-prev");

    await expect(book).toBeVisible();
    await expect(page.getByTestId("login-username")).toBeVisible();
    await expect(indicator).toContainText("1 / 4");
    await expect(prevBtn).toBeDisabled();
    await assertNoHorizontalOverflow(page, "Landing Login (Light 1366x768)");

    await nextBtn.click();
    await expect(indicator).toContainText("2 / 4");
    await nextBtn.click();
    await expect(indicator).toContainText("3 / 4");
    await nextBtn.click();
    await expect(indicator).toContainText("4 / 4");
    await expect(nextBtn).toBeDisabled();

    await prevBtn.click();
    await expect(indicator).toContainText("3 / 4");
    await page.getByTestId("welcome-book-tab-1").click();
    await expect(indicator).toContainText("1 / 4");

    // Toggle Dark theme on landing page
    await page.getByTestId("theme-toggle").click();
    await expect(page.getByTestId("theme-toggle")).toContainText("Açık Tema");
    await assertNoHorizontalOverflow(page, "Landing Login (Dark 1366x768)");

    // Mobile stacked viewport: login card above the fold, welcome book below, zero overflow
    await page.setViewportSize({ width: 375, height: 812 });
    await assertNoHorizontalOverflow(page, "Landing Login (Dark 375x812)");
    await page.getByTestId("theme-toggle").click();
    await assertNoHorizontalOverflow(page, "Landing Login (Light 375x812)");

    const loginBox = await page.getByTestId("login-submit").boundingBox();
    const bookBox = await book.boundingBox();
    expect(loginBox).not.toBeNull();
    expect(bookBox).not.toBeNull();
    expect(loginBox!.y).toBeLessThan(bookBox!.y);
  });

  test("librarian desktop 1366x768 shows grouped sidebar, single top-bar lookup, theme switching, and zero overflow in Light & Dark", async ({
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

    // Toggle to Dark Mode (Reading Room Anthracite) and re-check all core librarian screens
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
    await page.getByTestId("nav-reports").click();
    await expect(page.getByTestId("reports-page")).toBeVisible();
    await assertNoHorizontalOverflow(page, "Raporlar (Dark 1366x768)");
    await page.getByTestId("nav-students").click();
    await assertNoHorizontalOverflow(page, "Öğrenciler (Dark 1366x768)");
    await page.getByTestId("nav-catalog").click();
    await assertNoHorizontalOverflow(page, "Katalog (Dark 1366x768)");
    await page.getByTestId("nav-circulation").click();
    await assertNoHorizontalOverflow(page, "Dolaşım Masası (Dark 1366x768)");
  });

  test("student desktop 1366x768 renders editorial discovery, loans, and physical-ratio card with zero overflow in Light & Dark", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await login(page, SYNTHETIC_STUDENT_USERNAME);

    await expect(page.getByTestId("nav-student-mode")).toBeVisible();
    await expect(page.getByTestId("student-reading-home")).toBeVisible();
    await assertNoHorizontalOverflow(
      page,
      "Student Reading Home (Light 1366x768)",
    );

    await page.getByTestId("nav-my-library").click();
    await expect(page.getByTestId("student-library-page")).toBeVisible();
    await assertNoHorizontalOverflow(page, "Student Library (Light 1366x768)");

    await page.getByTestId("nav-browse").click();
    await expect(page.getByTestId("student-summary-strip")).toBeVisible();
    await expect(page.getByTestId("catalog-type-pills")).toBeVisible();
    await expect(page.getByTestId("catalog-table")).toBeVisible();
    await expect(page.getByTestId("book-cover").first()).toBeVisible();
    await assertNoHorizontalOverflow(page, "Student Catalog (Light 1366x768)");

    await page.getByTestId("material-detail-button").first().click();
    await expect(page.getByTestId("material-detail-title")).toBeVisible();
    await expect(page.getByTestId("book-cover").first()).toHaveAttribute(
      "data-cover-size",
      "lg",
    );
    await assertNoHorizontalOverflow(page, "Student Material Detail (Light 1366x768)");
    await page.getByTestId("back-to-catalog").click();
    await expect(page.getByTestId("catalog-table")).toBeVisible();

    await page.getByTestId("nav-my-loans").click();
    await expect(
      page.getByRole("heading", { name: "Ödünçlerim ve Rezervasyonlarım" }),
    ).toBeVisible();
    await assertNoHorizontalOverflow(page, "Student Loans (Light 1366x768)");

    await page.getByTestId("nav-my-card").click();
    const quietZone = page.getByTestId("digital-card-quiet-zone");
    await expect(quietZone).toBeVisible();
    expect(
      await quietZone.evaluate((el) => getComputedStyle(el).backgroundColor),
    ).toBe("rgb(255, 255, 255)");
    await assertNoHorizontalOverflow(page, "Student Card (Light 1366x768)");

    // Switch to Dark Mode and verify all student desktop screens + barcode quiet zone
    const themeToggle = page.getByTestId("theme-toggle");
    await themeToggle.click();
    await expect(themeToggle).toContainText("Açık Tema");
    expect(
      await quietZone.evaluate((el) => getComputedStyle(el).backgroundColor),
    ).toBe("rgb(255, 255, 255)");
    await assertNoHorizontalOverflow(page, "Student Card (Dark 1366x768)");

    await page.getByTestId("nav-my-loans").click();
    await assertNoHorizontalOverflow(page, "Student Loans (Dark 1366x768)");

    await page.getByTestId("nav-browse").click();
    await assertNoHorizontalOverflow(page, "Student Catalog (Dark 1366x768)");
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
