import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./fixtures";

const PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";
const SURFACES = ["paper", "night", "amoled"];
const ACCENTS = [
  "terracotta",
  "blue",
  "green",
  "red",
  "brown",
  "petrol",
  "plum",
  "graphite",
];

/** Text below WCAG AA contrast on the current screen, or in one part, in the given themes. */
async function lowContrastText(
  page: Page,
  accents: string[],
  part = "body",
): Promise<string[]> {
  const found: string[] = [];
  for (const surface of SURFACES) {
    for (const accent of accents) {
      await page.evaluate(
        ([surface, accent]) => {
          const root = document.documentElement;
          root.dataset.surface = surface;
          root.dataset.accent = accent;
          root.dataset.theme = surface === "paper" ? "light" : "dark";
          root.classList.toggle("dark", surface !== "paper");
        },
        [surface, accent],
      );
      const { violations, incomplete } = await new AxeBuilder({ page })
        .include(part)
        .withRules(["color-contrast"])
        .analyze();
      // axe leaves single characters, such as a step number, undecided but measures them.
      const undecided = incomplete
        .flatMap((v) => v.nodes)
        .filter(({ any: [check] }) => {
          return (
            check?.data?.messageKey === "shortTextContent" &&
            check.data.contrastRatio < 4.5
          );
        });
      for (const node of [...violations.flatMap((v) => v.nodes), ...undecided]) {
        const { contrastRatio } = node.any[0]?.data ?? {};
        found.push(`${surface}/${accent}: ${contrastRatio}:1 ${node.html}`);
      }
    }
  }
  return found;
}

test.describe("Text contrast in all themes (WCAG AA)", () => {
  test("login screen, with the booklet closed and open", async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto("/");
    await page.getByTestId("login-username").fill("synthetic.librarian");
    await page.getByTestId("login-password").fill("YanlisSifre999!");
    await page.getByTestId("login-submit").click();
    await expect(page.getByRole("alert")).toBeVisible();
    expect(await lowContrastText(page, ACCENTS)).toEqual([]);

    await page.getByTestId("welcome-book-open-btn").click();
    await expect(page.getByTestId("welcome-book-cover")).toBeHidden();
    // The pages fade in; measured half-way, every colour is too pale.
    await expect(page.locator(".farabi-book-spread-wrap")).toHaveCSS("opacity", "1");
    expect(await lowContrastText(page, ["terracotta"])).toEqual([]);
  });

  test("circulation desk, in every step of a checkout and a return", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.goto("/");
    await page.getByTestId("login-username").fill("synthetic.librarian");
    await page.getByTestId("login-password").fill(PASSWORD);
    await page.getByTestId("login-submit").click();
    await page.getByTestId("nav-circulation").click();
    await expect(page.getByTestId("desk-student-input")).toBeVisible();
    expect(await lowContrastText(page, ACCENTS)).toEqual([]);

    await page.getByTestId("desk-student-input").fill("SYN-0901");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("desk-selected-student")).toBeVisible();
    await page.getByTestId("desk-copy-input").fill("FRB-999999");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("desk-feedback")).toBeVisible();
    expect(await lowContrastText(page, ["terracotta", "graphite"])).toEqual([]);

    await page.getByTestId("desk-mode-return").click();
    await expect(page.getByTestId("desk-return-camera-button")).toBeVisible();
    expect(await lowContrastText(page, ["terracotta", "graphite"])).toEqual([]);
  });

  test("kiosk shelf, with books on the shelf, lent out and in an empty group", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const book = {
      materialId: "11111111-1111-4111-8111-111111111111",
      title: "Sentetik Kitap",
      author: "Sentetik Yazar",
      hasCover: false,
      coverVersion: null,
      shelfCode: "B2",
    };
    const lent = { ...book, dueDate: "2027-01-20" };
    const none = { items: [], total: 0 };
    let groups: object = { available: { items: [book], total: 60 }, onLoan: none };
    await page.route(/\/kiosk\/[^/]+\/search/, (route) =>
      route.fulfill({
        json: { schoolCode: "DZC-FARABI-AL", shelfCode: "B2", ...groups },
      }),
    );
    await page.goto("/?kiosk=DZC-FARABI-AL&shelf=B2");
    await expect(page.getByTestId("kiosk-shelf-empty")).toHaveCount(1);
    await expect(page.getByTestId("kiosk-shelf-available")).toContainText(
      "İlk 1 kitap gösteriliyor",
    );
    expect(await lowContrastText(page, ACCENTS)).toEqual([]);

    groups = { available: none, onLoan: { items: [lent], total: 1 } };
    await page.reload();
    await expect(page.getByTestId("kiosk-shelf-on-loan")).toContainText(
      "Tahmini dönüş: 20.01.2027",
    );
    expect(await lowContrastText(page, ACCENTS)).toEqual([]);
  });

  test("shelf management, with active and inactive shelves and a selection", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const shelf = {
      id: "11111111-1111-4111-8111-111111111111",
      libraryUnitId: "22222222-2222-4222-8222-222222222222",
      libraryUnitName: "Ana Kütüphane",
      code: "A1",
      label: "Edebiyat",
      sortOrder: 1,
      isActive: true,
      copyCount: 2,
    };
    const inactive = {
      ...shelf,
      id: "33333333-3333-4333-8333-333333333333",
      code: "A2",
      isActive: false,
    };
    await page.route("**/inventory/shelves?*", (route) =>
      route.fulfill({ json: { items: [shelf, inactive] } }),
    );
    await page.goto("/");
    await page.getByTestId("login-username").fill("synthetic.librarian");
    await page.getByTestId("login-password").fill(PASSWORD);
    await page.getByTestId("login-submit").click();
    await page.getByTestId("nav-units").click();
    await page.getByRole("checkbox", { name: "A1 rafını seç" }).check();
    await expect(page.getByTestId("shelf-bulk-bar")).toBeVisible();
    expect(await lowContrastText(page, ACCENTS)).toEqual([]);
    await page.getByTestId("shelf-bulk-delete").click();
    await expect(page.getByTestId("shelf-blocked-list")).toBeVisible();
    expect(await lowContrastText(page, ["terracotta", "graphite"])).toEqual([]);
  });

  test("search for missing covers, running, paused and refused", async ({ page }) => {
    test.setTimeout(60_000);
    const job = {
      status: "running",
      pauseReason: null as string | null,
      total: 1400,
      processed: 350,
      matched: 200,
      skipped: 145,
      failed: 5,
      startedAt: "2027-01-20T09:00:00.000Z",
      finishedAt: null,
    };
    await page.route("**/inventory/cover-backfill", (route) =>
      route.request().method() === "PATCH"
        ? route.fulfill({
            status: 409,
            json: { error: { code: "COVER_BACKFILL_STATE_CHANGED", message: "Durum değişmiş." } },
          })
        : route.fulfill({ json: { online: true, missingCovers: 1200, eligible: 1050, job } }),
    );
    await page.goto("/");
    await page.getByTestId("login-username").fill("synthetic.school.admin");
    await page.getByTestId("login-password").fill(PASSWORD);
    await page.getByTestId("login-submit").click();
    await page.getByTestId("nav-ops").click();
    const panel = '[data-testid="cover-backfill-panel"]';
    await expect(page.locator(panel)).toContainText("%25");
    expect(await lowContrastText(page, ACCENTS, panel)).toEqual([]);

    Object.assign(job, { status: "paused", pauseReason: "offline" });
    await page.getByTestId("cover-backfill-pause").click();
    await expect(page.locator(panel).getByRole("alert")).toBeVisible();
    await expect(page.getByTestId("cover-backfill-resume")).toBeVisible();
    expect(await lowContrastText(page, ACCENTS, panel)).toEqual([]);
  });

  test("adding a book by ISBN: found, not found and refused", async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto("/");
    await page.getByTestId("login-username").fill("synthetic.student");
    await page.getByTestId("login-password").fill(PASSWORD);
    await page.getByTestId("login-submit").click();
    await page.getByTestId("reading-add-custom-book-btn").click();
    const isbn = page.getByTestId("custom-book-isbn-input");
    for (const [value, shown] of [
      ["9789750800016", "isbn-found-notice"],
      ["9780804429573", "isbn-miss-notice"],
      ["9780804429570", "custom-book-isbn-feedback"],
    ] as const) {
      await isbn.fill(value);
      await expect(page.getByTestId(shown)).toBeVisible();
      expect(
        await lowContrastText(page, ["terracotta", "graphite"], "[role=dialog]"),
      ).toEqual([]);
    }
  });
});
