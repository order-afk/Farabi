import { expect, test, type Page } from "@playwright/test";

const SYNTHETIC_STUDENT_USERNAME = "synthetic.student";
const SYNTHETIC_DEV_PASSWORD =
  process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";

async function loginAsStudent(page: Page) {
  await page.goto("/");
  await page.getByTestId("login-username").fill(SYNTHETIC_STUDENT_USERNAME);
  await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
  await page.getByTestId("login-submit").click();
  await expect(page.getByTestId("student-reading-home")).toBeVisible();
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

test.describe("FARABİ v2.0-b Student Reading Hub, Private Journal & Goals E2E", () => {
  test("student sets annual goal, adds personal book, logs progress & private quote, completes book with 5 stars, and verifies zero overflow", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await loginAsStudent(page);

    // 1. Set 2026 annual reading goal = 25 books
    await page.getByTestId("edit-reading-goal-btn").click();
    await page.getByTestId("reading-goal-input").fill("25");
    await page.getByTestId("reading-goal-save-btn").click();
    await expect(page.getByTestId("reading-annual-goal-card")).toContainText(
      "25 kitap",
    );

    // Capture baseline stats so retries never fail on cumulative totals
    const monthlyStatsText =
      (await page.getByTestId("reading-monthly-stats").textContent()) ?? "";
    const baselinePagesMatch = monthlyStatsText.match(/(\d+)\s*sayfa/);
    const baselinePages = baselinePagesMatch ? Number(baselinePagesMatch[1]) : 0;

    const goalCardText =
      (await page.getByTestId("reading-annual-goal-card").textContent()) ?? "";
    const baselineBooksMatch = goalCardText.match(/(\d+)\s*\/\s*25\s*kitap/);
    const baselineBooks = baselineBooksMatch ? Number(baselineBooksMatch[1]) : 0;

    const bookTitle = `Muhteşem Gatsby ${Date.now().toString().slice(-4)}`;

    // 2. Add a personal (off-catalog) book — first verify invalid ISBN is rejected
    await page.getByTestId("reading-add-custom-book-btn").click();
    await expect(page.getByTestId("add-custom-book-modal")).toBeVisible();
    await page.getByTestId("custom-book-title-input").fill(bookTitle);
    await page
      .getByTestId("custom-book-author-input")
      .fill("F. Scott Fitzgerald");
    await page.getByTestId("custom-book-isbn-input").fill("1234567890");
    await page.getByTestId("custom-book-pages-input").fill("232");
    await page.getByTestId("custom-book-save-btn").click();
    await expect(page.getByTestId("add-custom-book-modal")).toContainText(
      "Geçersiz ISBN",
    );

    // Fix ISBN to valid ISBN-13 and save
    await page.getByTestId("custom-book-isbn-input").fill("9780743273565");
    await page.getByTestId("custom-book-save-btn").click();

    await expect(page.getByTestId("student-reading-home")).toContainText(
      bookTitle,
    );

    // 3. Update progress to page 190 -> %82
    await page.getByTestId("update-progress-btn").first().click();
    await expect(page.getByTestId("progress-update-modal")).toBeVisible();
    await page.getByTestId("progress-current-page-input").fill("190");
    await page.getByTestId("progress-save-btn").click();

    await expect(page.getByTestId("student-reading-home")).toContainText(
      "Sayfa 190 / 232 · %82",
    );

    // 4. Add a private journal quote on page 190
    await page.getByTestId("add-journal-note-btn").first().click();
    await expect(page.getByTestId("journal-note-modal")).toBeVisible();
    await page.getByTestId("journal-type-select").selectOption("quote");
    await page.getByTestId("journal-page-input").fill("190");
    await page
      .getByTestId("journal-content-input")
      .fill("Yeşil ışık, her zaman ulaşmak istediğimiz yarını temsil ediyor.");
    await page.getByTestId("journal-save-btn").click();

    await expect(page.getByTestId("reading-monthly-stats")).toContainText(
      `${baselinePages + 190} sayfa`,
    );

    // 5. Mark the book as read with 5 stars
    await page.getByTestId("update-progress-btn").first().click();
    await page.getByTestId("progress-mark-read-checkbox").check();
    await page.getByTestId("progress-star-5").click();
    await page.getByTestId("progress-save-btn").click();

    await expect(page.getByTestId("reading-annual-goal-card")).toContainText(
      `${baselineBooks + 1} / 25 kitap`,
    );

    // 6. Verify Kitaplığım shelves, edit personal book, & journal entry in Light & Dark
    await page.getByTestId("nav-my-library").click();
    await expect(page.getByTestId("student-library-page")).toBeVisible();
    await page.getByTestId("shelf-tab-read").click();
    await expect(page.getByTestId("student-library-page")).toContainText(
      bookTitle,
    );
    await assertNoHorizontalOverflow(page, "Kitaplığım (Light 1366x768)");

    // Open Edit modal and update total pages cleanly
    await page.getByTestId("edit-reading-entry-btn").first().click();
    await expect(page.getByTestId("edit-personal-book-modal")).toBeVisible();
    await page.getByTestId("edit-book-pages-input").fill("240");
    await page.getByTestId("edit-book-save-btn").click();
    await expect(page.getByTestId("student-library-page")).toContainText(
      "/ 240",
    );

    // Open private journal viewer and verify saved quote
    await page.getByTestId("open-journals-btn").first().click();
    await expect(page.getByTestId("library-journals-modal")).toContainText(
      "Yeşil ışık",
    );
    await page.getByRole("button", { name: "Kapat" }).click();

    // Switch to Dark theme & check overflow on both 1366x768 and 375x812
    await page.getByTestId("theme-toggle").click();
    await page.getByTestId("surface-night").click();
    await page.keyboard.press("Escape");
    await assertNoHorizontalOverflow(page, "Kitaplığım (Dark 1366x768)");
    await page.getByTestId("nav-reading-home").click();
    await assertNoHorizontalOverflow(page, "Okuma Alanım (Dark 1366x768)");

    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.getByTestId("student-bottom-nav")).toBeVisible();
    await assertNoHorizontalOverflow(page, "Okuma Alanım (Dark 375x812)");
    await page.getByTestId("bottom-nav-my-library").click();
    await expect(page.getByTestId("student-library-page")).toBeVisible();
    await assertNoHorizontalOverflow(page, "Kitaplığım (Dark 375x812)");
  });
});
