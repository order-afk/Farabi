import { expect, test, type Page } from "@playwright/test";

const SYNTHETIC_DEV_PASSWORD =
  process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";
const REFRESH_URL = "**/api/v1/auth/refresh";

async function login(page: Page) {
  await page.getByTestId("login-username").fill("synthetic.librarian");
  await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
  await page.getByTestId("login-submit").click();
  await expect(page.getByTestId("nav-librarian-mode")).toBeVisible();
}

/** Answers like the API does once the 15-minute access token has run out. */
async function expireAccessToken(page: Page, url: string) {
  await page.route(url, (route) =>
    route.fulfill({
      status: 401,
      json: {
        error: {
          code: "UNAUTHORIZED",
          message: "Oturum anahtarı geçersiz veya süresi dolmuş.",
        },
      },
    }),
  );
}

/** Ends the session on the server only; the page does not know yet. */
async function revokeSession(page: Page) {
  const res = await page.request.post("/api/v1/auth/logout");
  expect(res.status()).toBe(204);
}

async function expectExpiredLogin(page: Page) {
  await expect(page.getByTestId("login-username")).toBeVisible();
  await expect(page.getByTestId("session-expired-notice")).toContainText(
    "süresi doldu",
  );
  await expect(page.getByTestId("shell-role-badge")).toHaveCount(0);
}

test.describe("FARABİ expired session E2E", () => {
  test("an expired session returns the user to a login form that says why", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByTestId("login-username")).toBeVisible();
    // A first visit has nothing to explain.
    await expect(page.getByTestId("session-expired-notice")).toHaveCount(0);
    await login(page);
    await page.getByTestId("nav-circulation").click();
    await page.getByTestId("desk-mode-return").click();

    await revokeSession(page);
    await expireAccessToken(page, "**/api/v1/circulation/return");
    await page.getByTestId("desk-copy-input").fill("FRB-000001");
    await page.keyboard.press("Enter");
    await expectExpiredLogin(page);
    // It is not a failed logout.
    await expect(page.getByTestId("logout-warning")).toHaveCount(0);

    await page.reload();
    await expect(page.getByTestId("login-username")).toBeVisible();
    await expect(page.getByTestId("shell-role-badge")).toHaveCount(0);

    await login(page);
    await page.getByTestId("logout-button").click();
    await expect(page.getByTestId("login-username")).toBeVisible();
    await expect(page.getByTestId("session-expired-notice")).toHaveCount(0);
  });

  test("changing the password in an expired session also ends at the login form", async ({
    page,
  }) => {
    await page.goto("/");
    await login(page);
    await page.getByTestId("change-password-button").first().click();
    await page.getByTestId("change-password-current").fill("SentetikEski1!");
    await page.getByTestId("change-password-new").fill("SentetikYeni1!");
    await page.getByTestId("change-password-confirm").fill("SentetikYeni1!");

    await revokeSession(page);
    await expireAccessToken(page, "**/api/v1/auth/change-password");
    await page.getByTestId("change-password-submit").click();
    await expectExpiredLogin(page);
  });

  test("a server hiccup during refresh does not sign anyone out", async ({
    page,
  }) => {
    await page.goto("/");
    await login(page);
    await page.getByTestId("nav-circulation").click();
    await page.getByTestId("desk-mode-return").click();

    const returnUrl = "**/api/v1/circulation/return";
    await expireAccessToken(page, returnUrl);
    await page.route(REFRESH_URL, (route) =>
      route.fulfill({ status: 503, json: {} }),
    );
    await page.getByTestId("desk-copy-input").fill("FRB-000001");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("desk-feedback")).toHaveAttribute(
      "role",
      "alert",
    );
    await expect(page.getByTestId("shell-role-badge")).toBeVisible();

    // Server is back: the next action refreshes the session by itself.
    await page.unroute(REFRESH_URL);
    await page.unroute(returnUrl);
    await page.getByTestId("nav-loans").click();
    await expect(page.getByTestId("loans-table")).toBeVisible();
  });

  test("a refresh whose answer got lost does not sign the user out on reload", async ({
    page,
    context,
    baseURL,
  }) => {
    await page.goto("/");
    await login(page);

    // The server renews the session, but the browser never sees the new cookie.
    const cookie = (await context.cookies(`${baseURL}/api/v1/auth`)).find(
      (c) => c.name === "farabi_refresh_token",
    )!;
    const lost = await fetch(`${baseURL}/api/v1/auth/refresh`, {
      method: "POST",
      headers: { cookie: `${cookie.name}=${cookie.value}` },
    });
    expect(lost.status).toBe(200);

    await page.reload();
    await expect(page.getByTestId("nav-librarian-mode")).toBeVisible();
    // And the renewed session carries on from there.
    await page.reload();
    await expect(page.getByTestId("nav-librarian-mode")).toBeVisible();
  });
});
