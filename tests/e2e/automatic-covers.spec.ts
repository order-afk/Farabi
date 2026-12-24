import { expect, test, type APIRequestContext, type Page } from "./fixtures";

// The API of these tests runs with a stand-in for Open Library (apps/farabi-api/src/e2e-server.ts),
// which knows every book whose title starts with "Kapaklı Klasik". Its covers are 60 pixels wide.

const PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";
const BACKFILL = "/api/v1/inventory/cover-backfill";
const KNOWN_COUNT = 5;

async function login(page: Page, username: string) {
  await page.goto("/");
  await page.getByTestId("login-username").fill(username);
  await page.getByTestId("login-password").fill(PASSWORD);
  await page.getByTestId("login-submit").click();
}

test.describe("Covers that the server finds online", () => {
  let api: APIRequestContext;
  let headers: Record<string, string> = {};
  let tag = "";
  let ids: string[] = [];

  async function addTitle(title: string, isbn?: string): Promise<string> {
    const res = await api.post("/api/v1/materials", {
      headers,
      data: { title, author: "Sentetik Yazarhan", materialType: "book", isbn },
    });
    expect(res.status()).toBe(201);
    const { schoolMaterialId } = (await res.json()) as { schoolMaterialId: string };
    ids.push(schoolMaterialId);
    return schoolMaterialId;
  }

  test.beforeEach(async ({ playwright, baseURL }) => {
    api = await playwright.request.newContext({ baseURL });
    const res = await api.post("/api/v1/auth/login", {
      data: { username: "synthetic.school.admin", password: PASSWORD },
    });
    const { accessToken } = (await res.json()) as { accessToken: string };
    headers = { authorization: `Bearer ${accessToken}` };
    tag = `T${Date.now().toString().slice(-7)}`;
    ids = [];
    // From a test that was stopped half-way; refused if there is none.
    await api.patch(BACKFILL, { headers, data: { action: "cancel" } });
  });

  test.afterEach(async () => {
    await api.patch(BACKFILL, { headers, data: { action: "cancel" } });
    for (const id of ids) await api.delete(`/api/v1/materials/${id}`, { headers });
    await api.dispose();
  });

  const coverWidth = (page: Page, testId: string, title: string) =>
    page
      .getByTestId(testId)
      .filter({ hasText: title })
      .getByTestId("book-cover-image")
      .first()
      .evaluate((img: HTMLImageElement) => img.naturalWidth);

  test("an administrator fills in the missing covers, and they show in the catalog and in Keşfet", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const typo = `Kapkalı Klasik ${tag}`;
    await addTitle(typo);
    for (let i = 0; i < KNOWN_COUNT; i += 1) await addTitle(`Kapaklı Klasik ${i} ${tag}`);
    const newest = `Kapaklı Klasik ${KNOWN_COUNT - 1} ${tag}`;

    const outside: string[] = [];
    page.on("request", (request) => {
      const { protocol, hostname } = new URL(request.url());
      if (protocol.startsWith("http") && hostname !== "127.0.0.1") outside.push(request.url());
    });

    await login(page, "synthetic.school.admin");
    await page.getByTestId("nav-ops").click();
    const panel = page.getByTestId("cover-backfill-panel");
    await panel.getByTestId("cover-backfill-start").click();
    await expect(panel).toHaveAttribute("data-status", "running");
    await expect(panel.getByRole("progressbar")).toBeVisible();
    await panel.getByTestId("cover-backfill-pause").click();
    await expect(panel.getByTestId("cover-backfill-status")).toContainText("duraklatıldı");
    // The book in progress may still be counted.
    await page.waitForTimeout(500);
    await page.reload();
    await page.getByTestId("nav-ops").click();
    const paused = await panel.getByTestId("cover-backfill-processed").innerText();
    await page.waitForTimeout(1000);
    await page.reload();
    await page.getByTestId("nav-ops").click();
    await expect(panel.getByTestId("cover-backfill-processed")).toHaveText(paused);

    await panel.getByTestId("cover-backfill-resume").click();
    await expect(panel).toHaveAttribute("data-status", "running");
    await expect(panel.getByTestId("cover-backfill-processed")).not.toHaveText(paused);
    await expect(panel).toHaveAttribute("data-status", "completed", { timeout: 45_000 });
    await expect(panel.getByTestId("cover-backfill-failed")).toHaveText("0");
    const matched = Number(await panel.getByTestId("cover-backfill-matched").innerText());
    const skipped = Number(await panel.getByTestId("cover-backfill-skipped").innerText());
    expect(matched).toBeGreaterThanOrEqual(KNOWN_COUNT);
    expect(skipped).toBeGreaterThanOrEqual(1);
    await expect(panel.getByTestId("cover-backfill-processed")).toHaveText(
      `${matched + skipped} / ${matched + skipped}`,
    );

    await page.getByTestId("logout-button").first().click();
    await login(page, "synthetic.student");
    await page.getByTestId("nav-browse").click();
    const discover = page.getByTestId("student-discover-section");
    await discover.getByTestId("discover-tab-recent").click();
    const discovered = discover.getByRole("button", { name: newest }).first();
    await discovered.scrollIntoViewIfNeeded();
    await expect
      .poll(() =>
        discovered
          .getByTestId("book-cover-image")
          .evaluate((img: HTMLImageElement) => img.naturalWidth),
      )
      .toBe(60);

    await page.getByTestId("catalog-search").fill(tag);
    await page.getByTestId("catalog-search-submit").click();
    await expect(page.getByTestId("discovery-book-card")).toHaveCount(KNOWN_COUNT + 1);
    await expect.poll(() => coverWidth(page, "discovery-book-card", newest)).toBe(60);
    await expect(
      page
        .getByTestId("discovery-book-card")
        .filter({ hasText: typo })
        .getByTestId("book-cover"),
    ).toHaveAttribute("data-has-image", "false");
    expect(outside).toEqual([]);
  });

  test("staff remove or replace an automatic cover, and it stays that way", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const title = `Kapaklı Klasik ${tag}`;
    const id = await addTitle(title);
    const backfillStatus = async () => {
      const res = await api.get(BACKFILL, { headers });
      const { job } = (await res.json()) as { job: { status: string } | null };
      return job?.status;
    };
    expect((await api.post(BACKFILL, { headers })).status()).toBe(201);
    await expect.poll(backfillStatus, { timeout: 30_000 }).toBe("completed");

    await login(page, "synthetic.librarian");
    await page.getByTestId("nav-catalog").click();
    await page.getByTestId("catalog-search").fill(tag);
    await page.getByTestId("catalog-search-submit").click();
    await expect(page.getByTestId("material-detail-button")).toHaveCount(1);
    await page.getByTestId("material-detail-button").click();
    const origin = page.getByTestId("material-cover-origin");
    await expect(origin).toContainText("internetten eklendi");

    await page.getByTestId("material-cover-remove-button").click();
    await expect(origin).toHaveCount(0);
    await expect(page.getByTestId("book-cover-image")).toHaveCount(0);

    // Nothing is left to look for, or only titles of other tests; this one keeps no cover.
    const again = await api.post(BACKFILL, { headers });
    if (again.status() === 201) {
      await expect.poll(backfillStatus, { timeout: 30_000 }).toBe("completed");
    }
    const detail = await api.get(`/api/v1/materials/${id}`, { headers });
    expect(await detail.json()).toMatchObject({
      hasCover: false,
      coverOrigin: { status: "manual" },
    });

    const picture = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 40;
      canvas.height = 60;
      return canvas.toDataURL("image/png").split(",")[1]!;
    });
    await page.getByTestId("material-cover-upload-input").setInputFiles({
      name: "kapak.png",
      mimeType: "image/png",
      buffer: Buffer.from(picture, "base64"),
    });
    await expect(page.getByTestId("book-cover-image")).toHaveCount(1);
    await expect(origin).toHaveCount(0);
  });

  test("a librarian sees the progress, but cannot start the search", async ({ page }) => {
    await login(page, "synthetic.librarian");
    await page.getByTestId("nav-ops").click();
    const panel = page.getByTestId("cover-backfill-panel");
    await expect(panel.getByTestId("cover-backfill-missing")).toBeVisible();
    await expect(panel.getByRole("button")).toHaveCount(0);
  });
});
