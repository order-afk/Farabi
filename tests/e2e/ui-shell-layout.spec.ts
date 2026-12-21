import { expect, test, type Page } from "@playwright/test";

const SYNTHETIC_LIBRARIAN_USERNAME = "synthetic.librarian";
const SYNTHETIC_ADMIN_USERNAME = "synthetic.school.admin";
const SYNTHETIC_STUDENT_USERNAME = "synthetic.student";
const SYNTHETIC_DEV_PASSWORD =
  process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";

// Minimal valid 1x1 PNG buffer (68 bytes)
const TINY_PNG_BUFFER = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=",
  "base64",
);

async function login(page: Page, username: string) {
  await page.goto("/");
  await page.getByTestId("login-username").fill(username);
  await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
  await page.getByTestId("login-submit").click();
}

async function selectAppearance(
  page: Page,
  options: {
    surface?: "paper" | "night" | "amoled";
    accent?:
      | "terracotta"
      | "blue"
      | "green"
      | "red"
      | "brown"
      | "petrol"
      | "plum"
      | "graphite";
  },
) {
  await page.getByTestId("theme-toggle").click();
  await expect(page.getByTestId("appearance-popover")).toBeVisible();
  if (options.surface) {
    await page.getByTestId(`surface-${options.surface}`).click();
  }
  if (options.accent) {
    await page.getByTestId(`accent-${options.accent}`).click();
  }
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("appearance-popover")).toHaveCount(0);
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

test.describe("FARABİ v2.1 Theme Engine, Closed-to-Open Book, Logo & Shell Layout E2E", () => {
  test("login landing renders closed cloth-bound book that opens into 4-page spread with zero overflow across Paper, Night, and AMOLED", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto("/");

    const book = page.getByTestId("welcome-book");
    const stage = page.getByTestId("welcome-book-stage");
    const cover = page.getByTestId("welcome-book-cover");
    const spread = page.getByTestId("welcome-book-spread");
    const openBtn = page.getByTestId("welcome-book-open-btn");

    await expect(book).toBeVisible();
    await expect(stage).toHaveAttribute("data-open", "false");
    await expect(cover).toBeVisible();
    await expect(spread).toBeHidden();
    await expect(page.getByTestId("login-username")).toBeVisible();
    await assertNoHorizontalOverflow(page, "Landing Login Closed Book (Paper 1366x768)");

    // Open book cover into 2-page spread
    await openBtn.click();
    await expect(stage).toHaveAttribute("data-open", "true");
    await expect(spread).toBeVisible();
    await expect(cover).toBeHidden();

    // Floating top tab bar removed; vector hardcover elements present
    await expect(page.getByTestId("welcome-book-tab-1")).toHaveCount(0);
    await expect(page.getByTestId("welcome-book-board")).toBeVisible();
    await expect(page.getByTestId("welcome-book-headband-top")).toBeVisible();
    await expect(page.getByTestId("welcome-book-headband-bottom")).toBeVisible();
    await expect(page.getByTestId("welcome-book-ribbon")).toBeVisible();
    await expect(page.getByTestId("welcome-book-gutter")).toBeVisible();

    const indicator = page.getByTestId("welcome-book-page-indicator");
    const nextBtn = page.getByTestId("welcome-book-next");
    const prevBtn = page.getByTestId("welcome-book-prev");
    const closeBtn = page.getByTestId("welcome-book-close-btn");
    const leftStack = page.getByTestId("welcome-book-stack-left");
    const rightStack = page.getByTestId("welcome-book-stack-right");

    await expect(indicator).toContainText("1 / 4");
    await expect(prevBtn).toBeEnabled();
    await expect(prevBtn).toContainText("Kapağı Kapat");
    await expect(leftStack).toHaveAttribute("data-stack-count", "1");
    await expect(rightStack).toHaveAttribute("data-stack-count", "4");
    await expect(page.getByTestId("welcome-book-roman-1")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await assertNoHorizontalOverflow(page, "Landing Login Open Book (Paper 1366x768)");

    const romanNav = page.getByRole("navigation", { name: "Kitap bölümleri" });
    const romanBoxPage1 = await romanNav.boundingBox();
    expect(romanBoxPage1).not.toBeNull();
    const romanCenterPage1 = romanBoxPage1!.x + romanBoxPage1!.width / 2;

    // Paginate forward via button + verify dynamic page stack & prev label switch
    await nextBtn.click();
    await expect(indicator).toContainText("2 / 4");
    await expect(prevBtn).toContainText("Önceki");
    await expect(leftStack).toHaveAttribute("data-stack-count", "2");
    await expect(rightStack).toHaveAttribute("data-stack-count", "3");

    const romanBoxPage2 = await romanNav.boundingBox();
    expect(romanBoxPage2).not.toBeNull();
    const romanCenterPage2 = romanBoxPage2!.x + romanBoxPage2!.width / 2;
    expect(Math.abs(romanCenterPage2 - romanCenterPage1)).toBeLessThanOrEqual(2);

    // Keyboard ArrowRight / ArrowLeft navigation
    await page.keyboard.press("ArrowRight");
    await expect(indicator).toContainText("3 / 4");
    await expect(leftStack).toHaveAttribute("data-stack-count", "3");
    await expect(rightStack).toHaveAttribute("data-stack-count", "2");

    await page.keyboard.press("ArrowRight");
    await expect(indicator).toContainText("4 / 4");
    await expect(nextBtn).toBeDisabled();
    await expect(leftStack).toHaveAttribute("data-stack-count", "4");
    await expect(rightStack).toHaveAttribute("data-stack-count", "1");

    await page.keyboard.press("ArrowLeft");
    await expect(indicator).toContainText("3 / 4");

    // Roman numeral jumps (IV -> I) with accessible aria-label/title & aria-current
    const roman4 = page.getByTestId("welcome-book-roman-4");
    await expect(roman4).toHaveAttribute("title", /.+/);
    await expect(roman4).toHaveAttribute("aria-label", /.+/);
    await roman4.click();
    await expect(indicator).toContainText("4 / 4");
    await expect(roman4).toHaveAttribute("aria-current", "page");

    const roman1 = page.getByTestId("welcome-book-roman-1");
    await roman1.click();
    await expect(indicator).toContainText("1 / 4");
    await expect(roman1).toHaveAttribute("aria-current", "page");

    // Close path 1: bottom-left "← Kapağı Kapat" on page 1
    await prevBtn.click();
    await expect(stage).toHaveAttribute("data-open", "false");
    await expect(cover).toBeVisible();
    await expect(spread).toBeHidden();

    // Close path 2: top-right "Kapat ×" button
    await openBtn.click();
    await expect(spread).toBeVisible();
    await closeBtn.click();
    await expect(stage).toHaveAttribute("data-open", "false");
    await expect(cover).toBeVisible();

    // Close path 3: Escape key when open
    await openBtn.click();
    await expect(spread).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(stage).toHaveAttribute("data-open", "false");
    await expect(cover).toBeVisible();

    // Switch to Night & AMOLED + verify accent switch ACTUALLY updates computed --farabi-primary
    await selectAppearance(page, { surface: "night", accent: "terracotta" });
    const nightTerracottaPrimary = await page.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--farabi-primary")
        .trim()
        .toLowerCase(),
    );
    await selectAppearance(page, { surface: "night", accent: "petrol" });
    const nightPetrolPrimary = await page.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--farabi-primary")
        .trim()
        .toLowerCase(),
    );
    expect(nightPetrolPrimary).toBe("#19727d");
    expect(nightPetrolPrimary).not.toBe(nightTerracottaPrimary);
    await openBtn.click();
    await expect(spread).toBeVisible();
    await assertNoHorizontalOverflow(page, "Landing Login Open Book (Night Petrol 1366x768)");
    await closeBtn.click();
    await expect(cover).toBeVisible();
    await assertNoHorizontalOverflow(page, "Landing Login (Night Petrol 1366x768)");

    await selectAppearance(page, { surface: "amoled", accent: "terracotta" });
    const amoledTerracottaPrimary = await page.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--farabi-primary")
        .trim()
        .toLowerCase(),
    );
    await selectAppearance(page, { surface: "amoled", accent: "petrol" });
    const amoledPetrolPrimary = await page.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--farabi-primary")
        .trim()
        .toLowerCase(),
    );
    expect(amoledPetrolPrimary).toBe("#19727d");
    expect(amoledPetrolPrimary).not.toBe(amoledTerracottaPrimary);
    await openBtn.click();
    await expect(spread).toBeVisible();
    await assertNoHorizontalOverflow(page, "Landing Login Open Book (AMOLED Petrol 1366x768)");
    await closeBtn.click();
    await expect(cover).toBeVisible();
    await assertNoHorizontalOverflow(page, "Landing Login (AMOLED Petrol 1366x768)");

    await page.reload();
    const persisted = await page.evaluate(() => ({
      surface: document.documentElement.dataset.surface,
      accent: document.documentElement.dataset.accent,
      theme: document.documentElement.dataset.theme,
      hasDark: document.documentElement.classList.contains("dark"),
    }));
    expect(persisted).toEqual({
      surface: "amoled",
      accent: "petrol",
      theme: "dark",
      hasDark: true,
    });

    // Mobile stacked viewport: login card above the fold, welcome book below, zero overflow (closed + open)
    await page.setViewportSize({ width: 375, height: 812 });
    await assertNoHorizontalOverflow(page, "Landing Login Closed (AMOLED 375x812)");
    await openBtn.click();
    await expect(spread).toBeVisible();
    await assertNoHorizontalOverflow(page, "Landing Login Open (AMOLED 375x812)");
    await closeBtn.click();
    await expect(cover).toBeVisible();

    await selectAppearance(page, { surface: "paper", accent: "terracotta" });
    await assertNoHorizontalOverflow(page, "Landing Login (Paper 375x812)");

    const loginBox = await page.getByTestId("login-submit").boundingBox();
    const bookBox = await book.boundingBox();
    expect(loginBox).not.toBeNull();
    expect(bookBox).not.toBeNull();
    expect(loginBox!.y).toBeLessThan(bookBox!.y);
  });

  test("librarian desktop 1366x768 shows grouped sidebar, monogram badge, single top-bar lookup, 3-surface switching, and zero overflow", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await login(page, SYNTHETIC_LIBRARIAN_USERNAME);

    const sidebar = page.getByTestId("nav-librarian-mode");
    await expect(sidebar).toBeVisible();
    await expect(sidebar).toContainText("Günlük İşlem");
    await expect(sidebar).toContainText("Koleksiyon");
    await expect(sidebar).toContainText("Yönetim");
    await expect(page.getByTestId("school-logo-monogram").first()).toBeVisible();

    // Default theme when localStorage is empty must be Paper (light) + Terracotta
    const initial = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      surface: document.documentElement.dataset.surface,
      accent: document.documentElement.dataset.accent,
    }));
    expect(initial.theme).toBe("light");
    expect(initial.surface).toBe("paper");
    expect(initial.accent).toBe("terracotta");

    // Circulation Desk: top-bar barcode lookup is paused so USB HID 2-step flow is isolated
    await page.getByTestId("nav-circulation").click();
    await expect(page.getByTestId("barcode-input")).toHaveCount(0);
    await assertNoHorizontalOverflow(page, "Dolaşım Masası (Paper 1366x768)");

    // Catalog: single global barcode lookup in header
    await page.getByTestId("nav-catalog").click();
    await expect(page.getByTestId("barcode-input")).toHaveCount(1);
    await expect(page.getByTestId("barcode-input")).toBeVisible();
    await assertNoHorizontalOverflow(page, "Katalog (Paper 1366x768)");

    // Loans: single global barcode lookup in header
    await page.getByTestId("nav-loans").click();
    await expect(page.getByTestId("barcode-input")).toHaveCount(1);
    await assertNoHorizontalOverflow(page, "Ödünçler (Paper 1366x768)");

    // Students: zero overflow in Paper mode
    await page.getByTestId("nav-students").click();
    await assertNoHorizontalOverflow(page, "Öğrenciler (Paper 1366x768)");

    // Reports & Clearance tab: zero overflow in Paper mode
    await page.getByTestId("nav-reports").click();
    await expect(page.getByTestId("reports-page")).toBeVisible();
    await assertNoHorizontalOverflow(page, "Raporlar Genel (Paper 1366x768)");
    await page.getByTestId("reports-tab-clearance").click();
    await expect(page.getByTestId("clearance-report-section")).toBeVisible();
    await assertNoHorizontalOverflow(
      page,
      "Raporlar İlişik Kesme (Paper 1366x768)",
    );

    // Ops & Settings: zero overflow + Turkish audit labels (no raw AUTH_LOGIN)
    await page.getByTestId("nav-ops").click();
    await expect(page.getByTestId("ops-settings-page")).toBeVisible();
    await expect(page.getByTestId("audit-feed-table")).toBeVisible();
    await expect(page.getByTestId("audit-feed-table")).not.toContainText(
      "AUTH_LOGIN",
    );
    await assertNoHorizontalOverflow(page, "Ayarlar & Yedek (Paper 1366x768)");

    // Switch to Night & AMOLED and re-check core librarian screens
    await selectAppearance(page, { surface: "night" });
    const nightState = await page.evaluate(() => ({
      dataTheme: document.documentElement.dataset.theme,
      dataSurface: document.documentElement.dataset.surface,
      hasDarkClass: document.documentElement.classList.contains("dark"),
    }));
    expect(nightState).toEqual({
      dataTheme: "dark",
      dataSurface: "night",
      hasDarkClass: true,
    });
    await assertNoHorizontalOverflow(page, "Ayarlar & Yedek (Night 1366x768)");

    await selectAppearance(page, { surface: "amoled" });
    await page.getByTestId("nav-reports").click();
    await expect(page.getByTestId("reports-page")).toBeVisible();
    await assertNoHorizontalOverflow(page, "Raporlar (AMOLED 1366x768)");
    await page.getByTestId("nav-students").click();
    await assertNoHorizontalOverflow(page, "Öğrenciler (AMOLED 1366x768)");
    await page.getByTestId("nav-catalog").click();
    await assertNoHorizontalOverflow(page, "Katalog (AMOLED 1366x768)");
    await page.getByTestId("nav-circulation").click();
    await assertNoHorizontalOverflow(page, "Dolaşım Masası (AMOLED 1366x768)");
  });

  test("school_admin can upload a valid PNG school logo, see it live in sidebar, and remove it cleanly", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await login(page, SYNTHETIC_ADMIN_USERNAME);

    await page.getByTestId("nav-ops").click();
    await expect(page.getByTestId("school-logo-card")).toBeVisible();

    try {
      await page.getByTestId("school-logo-input").setInputFiles({
        name: "okul-logosu.png",
        mimeType: "image/png",
        buffer: TINY_PNG_BUFFER,
      });
      await page.getByTestId("school-logo-save-btn").click();
      await expect(page.getByTestId("school-logo-img").first()).toBeVisible();
      await assertNoHorizontalOverflow(page, "Ops Settings With Logo (1366x768)");
    } finally {
      const removeBtn = page.getByTestId("school-logo-remove-btn");
      if (await removeBtn.isVisible().catch(() => false)) {
        await removeBtn.click();
        await expect(page.getByTestId("school-logo-monogram").first()).toBeVisible();
      }
    }
  });

  test("student desktop 1366x768 renders daily literary quote, discovery, loans, and white barcode quiet zone across Paper & AMOLED", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await login(page, SYNTHETIC_STUDENT_USERNAME);

    await expect(page.getByTestId("nav-student-mode")).toBeVisible();
    await expect(page.getByTestId("student-reading-home")).toBeVisible();
    await expect(page.getByTestId("daily-literary-quote")).toBeVisible();
    await assertNoHorizontalOverflow(
      page,
      "Student Reading Home (Paper 1366x768)",
    );

    await page.getByTestId("nav-my-library").click();
    await expect(page.getByTestId("student-library-page")).toBeVisible();
    await assertNoHorizontalOverflow(page, "Student Library (Paper 1366x768)");

    await page.getByTestId("nav-browse").click();
    await expect(page.getByTestId("student-summary-strip")).toBeVisible();
    await expect(page.getByTestId("catalog-type-pills")).toBeVisible();
    await expect(page.getByTestId("catalog-table")).toBeVisible();
    await expect(page.getByTestId("book-cover").first()).toBeVisible();
    await assertNoHorizontalOverflow(page, "Student Catalog (Paper 1366x768)");

    await page.getByTestId("material-detail-button").first().click();
    await expect(page.getByTestId("material-detail-title")).toBeVisible();
    await expect(page.getByTestId("book-cover").first()).toHaveAttribute(
      "data-cover-size",
      "lg",
    );
    await assertNoHorizontalOverflow(page, "Student Material Detail (Paper 1366x768)");
    await page.getByTestId("back-to-catalog").click();
    await expect(page.getByTestId("catalog-table")).toBeVisible();

    await page.getByTestId("nav-my-loans").click();
    await expect(
      page.getByRole("heading", { name: "Ödünçlerim ve Rezervasyonlarım" }),
    ).toBeVisible();
    await assertNoHorizontalOverflow(page, "Student Loans (Paper 1366x768)");

    await page.getByTestId("nav-my-card").click();
    const quietZone = page.getByTestId("digital-card-quiet-zone");
    await expect(quietZone).toBeVisible();
    expect(
      await quietZone.evaluate((el) => getComputedStyle(el).backgroundColor),
    ).toBe("rgb(255, 255, 255)");
    await assertNoHorizontalOverflow(page, "Student Card (Paper 1366x768)");

    // Switch to AMOLED Mode and verify .barcode-light-lock stays pure #FFFFFF
    await selectAppearance(page, { surface: "amoled", accent: "green" });
    expect(
      await quietZone.evaluate((el) => getComputedStyle(el).backgroundColor),
    ).toBe("rgb(255, 255, 255)");
    await assertNoHorizontalOverflow(page, "Student Card (AMOLED 1366x768)");

    await page.getByTestId("nav-my-loans").click();
    await assertNoHorizontalOverflow(page, "Student Loans (AMOLED 1366x768)");

    await page.getByTestId("nav-browse").click();
    await assertNoHorizontalOverflow(page, "Student Catalog (AMOLED 1366x768)");
  });

  test("student mobile 375x812 uses single-row header with Hesap menu and preserves white barcode quiet zone in AMOLED mode", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await login(page, SYNTHETIC_STUDENT_USERNAME);

    await expect(page.getByTestId("student-bottom-nav")).toBeVisible();
    await expect(page.getByTestId("account-menu-button")).toBeVisible();
    await expect(page.getByTestId("barcode-input")).toHaveCount(0);

    // Navigate to Digital Card in Paper mode
    await page.getByTestId("bottom-nav-my-card").click();
    const quietZone = page.getByTestId("digital-card-quiet-zone");
    await expect(quietZone).toBeVisible();
    expect(
      await quietZone.evaluate((el) => getComputedStyle(el).backgroundColor),
    ).toBe("rgb(255, 255, 255)");
    await assertNoHorizontalOverflow(page, "Student Mobile Paper 375x812");

    // Open Hesap menu popover and switch to AMOLED Mode
    await page.getByTestId("account-menu-button").click();
    await expect(page.getByTestId("account-menu-popover")).toBeVisible();
    await page.getByTestId("theme-toggle").click();
    await expect(page.getByTestId("appearance-popover")).toBeVisible();
    await page.getByTestId("surface-amoled").click();

    // Dismiss popovers via Escape and verify AMOLED mode quiet zone + zero overflow
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("account-menu-popover")).toHaveCount(0);
    expect(
      await quietZone.evaluate((el) => getComputedStyle(el).backgroundColor),
    ).toBe("rgb(255, 255, 255)");
    await assertNoHorizontalOverflow(page, "Student Mobile AMOLED 375x812");
  });
});
