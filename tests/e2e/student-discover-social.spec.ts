import { expect, test, type Page } from "@playwright/test";

const SYNTHETIC_STUDENT_USERNAME = "synthetic.student";
const SYNTHETIC_ADMIN_USERNAME = "synthetic.school.admin";
const SYNTHETIC_DEV_PASSWORD =
  process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";
const SEEDED_CATALOG_ISBN = "9789750800016";

async function loginAs(page: Page, username: string) {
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

async function setTheme(page: Page, target: "light" | "dark") {
  const html = page.locator("html");
  const current = await html.getAttribute("data-theme");
  const isDark = current === "dark";
  if ((target === "dark" && !isDark) || (target === "light" && isDark)) {
    const toggle = page.getByTestId("theme-toggle").first();
    if (await toggle.isVisible()) {
      await toggle.click();
      await page
        .getByTestId(target === "dark" ? "surface-night" : "surface-paper")
        .click();
      await page.keyboard.press("Escape");
    }
  }
}

test.describe("FARABİ v2.0-c Offline Discover, ISBN Lookup & Opt-In Social E2E", () => {
  test("verifies offline discover shelves, home ISBN lookup match & miss, opt-in/opt-out social, admin kill-switch, and zero overflow", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await loginAs(page, SYNTHETIC_STUDENT_USERNAME);
    await expect(page.getByTestId("student-reading-home")).toBeVisible();

    // 1. Verify opt-in card appears by default on Okuma Alanım
    await expect(page.getByTestId("social-optin-card")).toBeVisible();
    await assertNoHorizontalOverflow(page, "home-desktop-light");

    // 2. Opt in -> see tabs -> opt back out cleanly
    await page.getByTestId("social-optin-btn").click();
    await expect(page.getByTestId("student-social-panel")).toBeVisible();
    await expect(page.getByTestId("social-tab-following")).toBeVisible();
    await expect(page.getByTestId("social-tab-class")).toBeVisible();
    await expect(page.getByTestId("social-tab-peers")).toBeVisible();

    await page.getByTestId("social-tab-peers").click();
    await expect(page.getByTestId("social-peer-search-input")).toBeVisible();

    // Check dark theme & mobile overflow on Okuma Alanım with social panel open
    await setTheme(page, "dark");
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.getByTestId("student-bottom-nav")).toBeVisible();
    await assertNoHorizontalOverflow(page, "home-mobile-dark-social");

    await setTheme(page, "light");
    await assertNoHorizontalOverflow(page, "home-mobile-light-social");

    await page.setViewportSize({ width: 1366, height: 768 });
    await page.getByTestId("social-optout-btn").click();
    await expect(page.getByTestId("social-optin-card")).toBeVisible();

    // 3. Home ISBN lookup inside + Evden Kitap Ekle modal (hit + miss)
    await page.getByTestId("reading-add-custom-book-btn").click();
    await expect(page.getByTestId("add-custom-book-modal")).toBeVisible();
    await expect(page.getByTestId("personal-book-isbn-scan-btn")).toBeVisible();

    await page.getByTestId("personal-book-isbn-input").fill(SEEDED_CATALOG_ISBN);
    await page.getByTestId("personal-book-isbn-lookup-btn").click();
    await expect(page.getByTestId("isbn-match-card")).toBeVisible();
    await expect(page.getByTestId("isbn-match-add-btn")).toBeVisible();

    // Unknown ISBN shows calm pre-fill notice
    await page.getByTestId("personal-book-isbn-input").fill("9780000000000");
    await page.getByTestId("personal-book-isbn-lookup-btn").click();
    await expect(page.getByTestId("isbn-miss-notice")).toBeVisible();
    await page.getByRole("button", { name: "Vazgeç" }).click();

    // 4. Offline Keşfet shelves on student CatalogPage
    await page.getByTestId("nav-browse").click();
    await expect(page.getByTestId("student-discover-section")).toBeVisible();
    await expect(
      page
        .getByTestId("student-discover-section")
        .getByTestId("book-cover")
        .first(),
    ).toBeVisible();
    await assertNoHorizontalOverflow(page, "discover-desktop-light");

    await setTheme(page, "dark");
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.getByTestId("student-bottom-nav")).toBeVisible();
    await assertNoHorizontalOverflow(page, "discover-mobile-dark");

    await setTheme(page, "light");
    await page.setViewportSize({ width: 1366, height: 768 });

    // Click first recommended card -> navigates to MaterialDetailPage
    await page
      .getByTestId("student-discover-section")
      .locator('[data-testid^="discover-card-"]')
      .first()
      .click();
    await expect(page.getByTestId("material-detail-title")).toBeVisible();

    // 5. School Admin kill-switch test (always restore in finally)
    await page.getByTestId("logout-button").first().click();
    await loginAs(page, SYNTHETIC_ADMIN_USERNAME);
    await page.getByTestId("nav-ops").click();
    await expect(page.getByTestId("ops-settings-page")).toBeVisible();

    const socialCheckbox = page.getByTestId("policy-social-feed-checkbox");
    await expect(socialCheckbox).toBeChecked();
    await socialCheckbox.uncheck();
    await page.getByTestId("policy-save-btn").click();
    await expect(page.getByTestId("ops-settings-page")).toContainText(
      "güncellendi",
    );

    try {
      // Log back in as student -> social card must be hidden
      await page.getByTestId("logout-button").first().click();
      await loginAs(page, SYNTHETIC_STUDENT_USERNAME);
      await expect(page.getByTestId("student-reading-home")).toBeVisible();
      await expect(page.getByTestId("social-optin-card")).toHaveCount(0);
      await expect(page.getByTestId("student-social-panel")).toHaveCount(0);
    } finally {
      // Restore admin policy back ON cleanly
      const logoutBtn = page.getByTestId("logout-button").first();
      if (await logoutBtn.isVisible()) {
        await logoutBtn.click();
      }
      await loginAs(page, SYNTHETIC_ADMIN_USERNAME);
      await page.getByTestId("nav-ops").click();
      await expect(page.getByTestId("ops-settings-page")).toBeVisible();
      const restoreCheckbox = page.getByTestId("policy-social-feed-checkbox");
      // The box starts ticked until the saved policy has loaded.
      await expect(restoreCheckbox).not.toBeChecked();
      await restoreCheckbox.check();
      await page.getByTestId("policy-save-btn").click();
      await expect(page.getByTestId("ops-settings-page")).toContainText(
        "güncellendi",
      );
    }
  });

  test("a student can withdraw consent while the school has the feed switched off", async ({
    page,
    request,
  }) => {
    const adminLogin = await request.post("/api/v1/auth/login", {
      data: {
        username: SYNTHETIC_ADMIN_USERNAME,
        password: SYNTHETIC_DEV_PASSWORD,
      },
    });
    const { accessToken } = (await adminLogin.json()) as {
      accessToken: string;
    };
    const setFeed = async (socialFeedEnabled: boolean) => {
      const res = await request.patch("/api/v1/ops/policy", {
        headers: { authorization: `Bearer ${accessToken}` },
        data: { socialFeedEnabled },
      });
      expect(res.status()).toBe(200);
    };

    await loginAs(page, SYNTHETIC_STUDENT_USERNAME);
    await page.getByTestId("social-optin-btn").click();
    await expect(page.getByTestId("student-social-panel")).toBeVisible();

    await setFeed(false);
    try {
      await page.reload();
      await expect(page.getByTestId("social-disabled-consent")).toBeVisible();
      await expect(page.getByTestId("student-social-panel")).toHaveCount(0);
      await page.getByTestId("social-optout-btn").click();
      await expect(page.getByTestId("social-disabled-consent")).toHaveCount(0);
    } finally {
      await setFeed(true);
    }

    // Switched on again: the student is asked afresh, not signed back up.
    await page.reload();
    await expect(page.getByTestId("social-optin-card")).toBeVisible();
    await expect(page.getByTestId("student-social-panel")).toHaveCount(0);
  });
});
