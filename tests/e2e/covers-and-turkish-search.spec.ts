import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";
const SCHOOL_CODE = "DZC-FARABI-AL";
const TITLE_COUNT = 14;

interface Title {
  readonly id: string;
  readonly name: string;
}

test.describe("Book covers and Turkish search", () => {
  let api: APIRequestContext;
  let headers: Record<string, string> = {};
  let tag = "";
  let titles: Title[] = [];

  test.beforeEach(async ({ playwright, baseURL }) => {
    api = await playwright.request.newContext({ baseURL });
    const login = await api.post("/api/v1/auth/login", {
      data: { username: "synthetic.school.admin", password: PASSWORD },
    });
    const { accessToken } = (await login.json()) as { accessToken: string };
    headers = { authorization: `Bearer ${accessToken}` };
    tag = `K${Date.now().toString().slice(-7)}`;
    titles = [];
    for (let i = 0; i < TITLE_COUNT; i += 1) {
      const name = `IŞIĞIN ÇOCUKLARI ${i} ${tag}`;
      const created = await api.post("/api/v1/materials", {
        headers,
        data: { title: name, author: "Sentetik Yazar", materialType: "book" },
      });
      expect(created.status()).toBe(201);
      const { schoolMaterialId } = (await created.json()) as {
        schoolMaterialId: string;
      };
      titles.push({ id: schoolMaterialId, name });
    }
  });

  test.afterEach(async () => {
    for (const { id } of titles) {
      await api.delete(`/api/v1/materials/${id}`, { headers });
    }
    await api.dispose();
  });

  /** A plain picture whose width tells the covers apart. */
  async function putCover(page: Page, title: Title, width: number) {
    const dataUrl = await page.evaluate((w) => {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = 60;
      canvas.getContext("2d")!.fillRect(0, 0, w, 60);
      return canvas.toDataURL("image/png");
    }, width);
    const res = await api.put(`/api/v1/inventory/materials/${title.id}/cover`, {
      headers,
      data: { dataUrl },
    });
    expect(res.status()).toBe(200);
  }

  async function openStudentCatalog(page: Page) {
    await page.goto("/");
    await page.getByTestId("login-username").fill("synthetic.student");
    await page.getByTestId("login-password").fill(PASSWORD);
    await page.getByTestId("login-submit").click();
    await page.getByTestId("nav-browse").click();
  }

  async function searchCatalog(page: Page, query: string) {
    await page.getByTestId("catalog-search").fill(query);
    await page.getByTestId("catalog-search-submit").click();
    await expect(page.getByTestId("discovery-book-card")).toHaveCount(TITLE_COUNT);
  }

  const card = (page: Page, testId: string, title: Title) =>
    page.getByTestId(testId).filter({ hasText: title.name });
  const imageWidth = (page: Page, testId: string, title: Title) =>
    card(page, testId, title)
      .getByTestId("book-cover-image")
      .evaluate((img: HTMLImageElement) => img.naturalWidth);

  /** The titles whose cover this page took from the server, and those it took from the browser's cache. */
  async function coverLoads(page: Page) {
    const loads = await page.evaluate(() =>
      (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
        .filter((entry) => entry.name.includes("/cover?v="))
        .map((entry) => ({ url: entry.name, cached: entry.transferSize === 0 })),
    );
    const titlesWhere = (cached: boolean) =>
      titles.filter((title) =>
        loads.some((load) => load.cached === cached && load.url.includes(title.id)),
      );
    return { fromServer: titlesWhere(false), fromCache: titlesWhere(true) };
  }

  test("student catalog loads covers as they come into view, caches them and follows changes", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 500 });
    await openStudentCatalog(page);
    const [withoutCover, ...withCover] = titles;
    for (const title of withCover) await putCover(page, title, 40);

    // Typed in lower case, stored in capitals.
    await searchCatalog(page, "ışığın çocukları");
    const newest = withCover.at(-1)!;
    const oldest = withCover[0]!;
    await expect.poll(() => imageWidth(page, "discovery-book-card", newest)).toBe(40);
    const firstScreen = (await coverLoads(page)).fromServer;
    expect(firstScreen).toContain(newest);
    expect(firstScreen).not.toContain(oldest);

    await card(page, "discovery-book-card", oldest).scrollIntoViewIfNeeded();
    await expect.poll(() => imageWidth(page, "discovery-book-card", oldest)).toBe(40);
    await expect(
      card(page, "discovery-book-card", withoutCover!).getByTestId("book-cover"),
    ).toHaveAttribute("data-has-image", "false");
    const firstVisit = (await coverLoads(page)).fromServer;
    expect(firstVisit).not.toContain(withoutCover);

    // The next visit downloads the replaced cover, and nothing again that it already has.
    const removed = withCover.at(-2)!;
    await putCover(page, newest, 55);
    await api.delete(`/api/v1/inventory/materials/${removed.id}/cover`, { headers });
    await page.reload();
    await page.getByTestId("nav-browse").click();
    await searchCatalog(page, "ışığın çocukları");
    await expect.poll(() => imageWidth(page, "discovery-book-card", newest)).toBe(55);
    await expect(
      card(page, "discovery-book-card", removed).getByTestId("book-cover"),
    ).toHaveAttribute("data-has-image", "false");
    const unchanged = withCover.at(-3)!;
    await card(page, "discovery-book-card", unchanged).scrollIntoViewIfNeeded();
    await expect
      .poll(() => imageWidth(page, "discovery-book-card", unchanged))
      .toBe(40);
    const nextVisit = await coverLoads(page);
    expect(nextVisit.fromServer.filter((t) => firstVisit.includes(t))).toEqual([newest]);
    expect(nextVisit.fromCache).toContain(unchanged);
    expect(nextVisit.fromCache).not.toContain(removed);
  });

  test("kiosk shows covers without a login and finds capitals by small letters", async ({
    page,
  }) => {
    await page.goto(`/?kiosk=${SCHOOL_CODE}`);
    await expect(page.getByTestId("kiosk-page")).toBeVisible();
    const title = titles.at(-1)!;
    await putCover(page, title, 40);

    const search = async () => {
      await page
        .getByTestId("kiosk-search-input")
        .fill(title.name.toLocaleLowerCase("tr-TR"));
      await page.getByTestId("kiosk-search-submit").click();
      await expect(page.getByTestId("kiosk-result-card")).toHaveCount(1);
      await expect.poll(() => imageWidth(page, "kiosk-result-card", title)).toBe(40);
    };
    await search();
    expect(await coverLoads(page)).toEqual({ fromServer: [title], fromCache: [] });

    await page.reload();
    await search();
    expect(await coverLoads(page)).toEqual({ fromServer: [], fromCache: [title] });
  });
});
