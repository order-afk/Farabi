import { expect, test, type Page } from "./fixtures";

// That no other spec causes a violation is checked by the `test` fixture they all share.

const PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";

test.use({
  // A real camera stream, so the scanner runs without mocks under the policy.
  permissions: ["camera"],
  launchOptions: async ({ launchOptions }, use) => {
    await use({
      ...launchOptions,
      args: [
        ...(launchOptions.args ?? []),
        "--use-fake-device-for-media-stream",
        // The headless shell, Playwright's default browser, has no permission prompt without it.
        "--use-fake-ui-for-media-stream",
      ],
    });
  },
});

async function login(page: Page, username: string) {
  await page.goto("/");
  await page.getByTestId("login-username").fill(username);
  await page.getByTestId("login-password").fill(PASSWORD);
  await page.getByTestId("login-submit").click();
  await expect(page.getByTestId("login-submit")).toHaveCount(0);
}

test.describe("Content-Security-Policy", () => {
  test("is strict on pages and closed on API responses", async ({ request }) => {
    for (const path of ["/", "/theme-init.js", "/olmayan-sayfa"]) {
      const headers = (await request.get(path)).headers();
      const policy = headers["content-security-policy"] ?? "";
      expect(policy, path).toContain("default-src 'none'");
      expect(policy, path).toContain("script-src 'self';");
      expect(policy, path).toContain("img-src 'self' data: blob:;");
      expect(policy, path).toContain("frame-ancestors 'none'");
      expect(policy, path).not.toMatch(/unsafe-|\*|https?:/);
      expect(headers["x-content-type-options"], path).toBe("nosniff");
    }
    for (const path of ["/health", "/api/v1/catalog"]) {
      const headers = (await request.get(path)).headers();
      // nginx adds the policy of the pages to it; the browser then applies both.
      expect(headers["content-security-policy"], path).toContain(
        "default-src 'none';base-uri 'none';form-action 'none';frame-ancestors 'none'",
      );
    }
  });

  test("blocks injected scripts and eval, and the shared fixture notices both", async ({
    page,
    cspViolations,
  }) => {
    await page.goto("/");
    await page.evaluate(() => {
      const script = document.createElement("script");
      script.textContent = "document.title = 'enjekte'";
      document.head.append(script);
      // Later, because Playwright exempts the code of evaluate() itself from the eval ban.
      setTimeout(() => {
        try {
          new Function("document.title = 'enjekte'")();
        } catch {
          document.documentElement.dataset.evalRefused = "true";
        }
      });
    });
    await expect(page.locator("html[data-eval-refused]")).toBeAttached();
    await expect(page).not.toHaveTitle("enjekte");
    await expect
      .poll(() => cspViolations.join("\n"))
      .toMatch(/blocked inline[\s\S]*blocked eval/);
    cspViolations.length = 0;
  });

  for (const username of ["synthetic.school.admin", "synthetic.student"]) {
    test(`every page of ${username} loads without a violation`, async ({ page }) => {
      await login(page, username);
      const items = page.locator('button[data-testid^="nav-"]');
      await expect(items.first()).toBeVisible();
      const count = await items.count();
      expect(count).toBeGreaterThan(3);
      for (let i = 0; i < count; i += 1) {
        await items.nth(i).click();
        await page.waitForLoadState("networkidle");
      }
    });
  }

  test("lets the camera scanner show and read a real video stream", async ({
    page,
  }) => {
    await login(page, "synthetic.librarian");
    await page.getByTestId("nav-circulation").click();
    await page.getByTestId("desk-student-camera-button").click();
    await expect(page.getByTestId("camera-scanner-modal")).toContainText(
      "Tarama aktif",
    );
    await expect
      .poll(() =>
        page
          .getByTestId("camera-scanner-video")
          .evaluate((el) => (el as HTMLVideoElement).currentTime),
      )
      .toBeGreaterThan(0.5);
  });
});
