import { expect, test, type Page } from "./fixtures";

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
    await expect(page.getByTestId("custom-book-isbn-input")).toBeFocused();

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

  const isbnInput = (page: Page) => page.getByTestId("custom-book-isbn-input");
  const field = (page: Page, name: string) =>
    page.getByTestId(`custom-book-${name}-input`);

  /** What the server answers for a book that it found online. */
  const onlineBook = (isbn: string) => ({
    isbn,
    found: true,
    source: "google_books",
    title: "Sentetik Çevrimiçi Kitap",
    author: "Çevrimiçi Yazar",
    publisher: "Sentetik Yayınevi",
    publishedYear: 2015,
    pageCount: 210,
    coverAvailable: true,
    offlineOrNotFound: false,
    matchedMaterial: null,
  });

  test("a valid ISBN fills in the book, and the browser asks only our server", async ({
    page,
    baseURL,
  }) => {
    const hosts = new Set<string>();
    page.on("request", (request) => hosts.add(new URL(request.url()).host));
    await loginAsStudent(page);
    await page.getByTestId("reading-add-custom-book-btn").click();

    // From the school's catalog, without pressing anything.
    await isbnInput(page).fill("978-975-08-0001-6");
    await expect(page.getByTestId("isbn-found-notice")).toContainText("okul kataloğundan");
    await expect(page.getByTestId("isbn-match-card")).toBeVisible();
    const catalogTitle = await field(page, "title").inputValue();
    expect(catalogTitle).not.toBe("");
    await expect(field(page, "author")).not.toHaveValue("");

    // Another ISBN takes the first book's details away at once; what was typed stays.
    await page.route("**/reading/isbn-lookup", (route) =>
      route.fulfill({ json: onlineBook("9780306406157") }),
    );
    await field(page, "author").fill("Elle Yazılan");
    await isbnInput(page).fill("0-306-4061");
    await expect(field(page, "title")).toHaveValue("");
    await isbnInput(page).fill("0-306-40615-2");
    await expect(field(page, "title")).toHaveValue("Sentetik Çevrimiçi Kitap");
    await expect(field(page, "author")).toHaveValue("Elle Yazılan");
    await expect(field(page, "publisher")).toHaveValue("Sentetik Yayınevi");
    await expect(field(page, "year")).toHaveValue("2015");
    await expect(field(page, "pages")).toHaveValue("210");
    await expect(page.getByTestId("isbn-found-notice")).toContainText("Google Books");
    await expect(page.getByTestId("isbn-match-card")).toHaveCount(0);

    expect([...hosts].filter((host) => !baseURL!.includes(host))).toEqual([]);
  });

  test("an empty or invalid ISBN is refused with an explanation", async ({ page }) => {
    let posts = 0;
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().endsWith("/reading/entries")) {
        posts += 1;
      }
    });
    await loginAsStudent(page);
    await page.getByTestId("reading-add-custom-book-btn").click();
    await field(page, "title").fill("ISBN'siz Kitap");
    await field(page, "author").fill("Sentetik Yazar");
    await field(page, "pages").fill("100");
    const feedback = page.getByTestId("custom-book-isbn-feedback");
    await expect(feedback).toHaveCount(0);

    await page.getByTestId("custom-book-save-btn").click();
    await expect(feedback).toContainText("ISBN zorunludur");
    await expect(isbnInput(page)).toBeFocused();
    await expect(isbnInput(page)).toHaveAttribute("aria-invalid", "true");

    // A wrong check digit, a number that is too short, and the barcode of a grocery.
    for (const isbn of ["9780743273560", "97807", "8690504000006"]) {
      await isbnInput(page).fill(isbn);
      await page.getByTestId("custom-book-save-btn").click();
      await expect(feedback).toContainText("Geçersiz ISBN");
    }
    await expect(page.getByTestId("add-custom-book-modal")).toBeVisible();
    expect(posts).toBe(0);
  });

  test("a book that nobody knows can be typed in and is marked", async ({ page }) => {
    const title = `Bulunamayan Kitap ${Date.now().toString().slice(-6)}`;
    await loginAsStudent(page);
    await page.getByTestId("nav-my-library").click();
    await page.getByTestId("library-add-custom-book-btn").click();

    // A barcode reader types the number and presses Enter, which only searches.
    await isbnInput(page).fill("9780804429573");
    await isbnInput(page).press("Enter");
    await expect(page.getByTestId("isbn-miss-notice")).toBeVisible();
    await expect(page.getByTestId("add-custom-book-modal")).not.toContainText("zorunludur");

    await field(page, "title").fill(title);
    await field(page, "author").fill("Sentetik Yazar");
    await field(page, "pages").fill("90");
    await page.getByTestId("custom-book-save-btn").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const card = page.getByRole("article").filter({ hasText: title });
    await expect(card).toContainText("ISBN doğrulanmadı");

    // Correcting the ISBN to a known one clears the mark and offers the right details.
    await card.getByTestId("edit-reading-entry-btn").click();
    const edit = page.getByTestId("edit-personal-book-modal");
    await expect(edit.getByTestId("edit-book-title-input")).toHaveValue(title);
    await edit.getByTestId("edit-book-isbn-input").fill("");
    await edit.getByTestId("edit-book-save-btn").click();
    await expect(edit).toContainText("ISBN zorunludur");
    await edit.getByTestId("edit-book-isbn-input").fill("9789750800016");
    await expect(edit.getByTestId("isbn-found-notice")).toBeVisible();
    await expect(edit.getByTestId("edit-book-title-input")).not.toHaveValue(title);
    await expect(edit.getByTestId("edit-book-pages-input")).toHaveValue("90");
    await edit.getByTestId("edit-book-title-input").fill(title);
    await edit.getByTestId("edit-book-save-btn").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(card).toBeVisible();
    await expect(card).not.toContainText("ISBN doğrulanmadı");
    await card.getByRole("button", { name: "Kaldır" }).click();
    await expect(card).toHaveCount(0);
  });

  test("a book from before the rule can be edited without an ISBN", async ({ page }) => {
    const entry = {
      id: "11111111-1111-4111-8111-111111111111",
      schoolMaterialId: null,
      title: "Eski Kitap",
      author: "Eski Yazar",
      isbn: null,
      isbnUnverified: false,
      publisher: null,
      publishedYear: null,
      deweyCode: null,
      materialType: null,
      hasCover: false,
      coverVersion: null,
      isCustom: true,
      shelf: "currently_reading",
      currentPage: 10,
      totalPages: 100,
      effectiveTotalPages: 100,
      progressPercent: 10,
      rating: null,
      journalCount: 0,
      startedAt: null,
      finishedAt: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    await page.route("**/reading/entries?*", (route) =>
      route.fulfill({
        json: {
          items: [entry],
          shelfCounts: { currentlyReading: 1, wantToRead: 0, read: 0, dnf: 0 },
        },
      }),
    );
    let sent: unknown;
    await page.route(`**/reading/entries/${entry.id}`, (route) => {
      sent = route.request().postDataJSON();
      return route.fulfill({ json: entry });
    });
    await loginAsStudent(page);
    await page.getByTestId("nav-my-library").click();
    await page.getByTestId("edit-reading-entry-btn").click();
    await expect(page.getByTestId("edit-book-isbn-prompt")).toBeVisible();
    await page.getByTestId("edit-book-author-input").fill("Yeni Yazar");
    await page.getByTestId("edit-book-save-btn").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(sent).toMatchObject({ customTitle: "Eski Kitap", customAuthor: "Yeni Yazar" });
    expect(sent).not.toHaveProperty("customIsbn");
  });
});
