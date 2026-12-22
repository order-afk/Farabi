import { expect, test, type Page } from "@playwright/test";

const SYNTHETIC_DEV_PASSWORD =
  process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";
const SCHOOL_CODE = "DZC-FARABI-AL";
const LOGOUT_URL = "**/api/v1/auth/logout";

async function fillLogin(page: Page) {
  await page.getByTestId("login-username").fill("synthetic.librarian");
  await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
  await page.getByTestId("login-submit").click();
  await expect(page.getByTestId("nav-librarian-mode")).toBeVisible();
}

async function loginAsLibrarian(page: Page) {
  await page.goto("/");
  await fillLogin(page);
}

async function failLogout(page: Page) {
  await page.route(LOGOUT_URL, (route) =>
    route.fulfill({ status: 500, json: {} }),
  );
}

/** The login form is up and no trace of the staff session is on screen. */
async function expectLoggedOut(page: Page) {
  await expect(page.getByTestId("login-username")).toBeVisible();
  await expect(page.getByTestId("shell-role-badge")).toHaveCount(0);
  await expect(page.getByTestId("kiosk-page")).toHaveCount(0);
}

async function openKioskFromScannedShelf(page: Page) {
  await page.getByTestId("nav-catalog").click();
  await page
    .getByTestId("barcode-input")
    .fill(`http://farabi.local/?kiosk=${SCHOOL_CODE}&shelf=B2`);
  await page.getByTestId("barcode-submit").click();
  await page.getByTestId("barcode-open-kiosk").click();
}

test.describe("FARABİ failed logout E2E", () => {
  test("a refused logout warns, and a reload never signs the previous user back in", async ({
    page,
  }) => {
    await loginAsLibrarian(page);
    await failLogout(page);

    await page.getByTestId("logout-button").click();
    await expectLoggedOut(page);
    await expect(page.getByTestId("logout-warning")).toBeVisible();

    // Still failing: the reload stays on the login form and keeps warning.
    await page.reload();
    await expectLoggedOut(page);
    await expect(page.getByTestId("logout-warning")).toBeVisible();

    // Server is back: the reload finishes the pending logout, so the warning goes away for good.
    await page.unroute(LOGOUT_URL);
    await page.reload();
    await expectLoggedOut(page);
    await expect(page.getByTestId("logout-warning")).toHaveCount(0);
    const refresh = await page.request.post("/api/v1/auth/refresh");
    expect(refresh.status()).toBe(401);
  });

  test("an unreachable server also counts as a failed logout, and retrying finishes it", async ({
    page,
  }) => {
    await loginAsLibrarian(page);
    await page.route(LOGOUT_URL, (route) => route.abort());

    await page.getByTestId("logout-button").click();
    await expect(page.getByTestId("logout-warning")).toBeVisible();

    await page.unroute(LOGOUT_URL);
    await page.getByTestId("logout-retry").click();
    await expect(page.getByTestId("logout-warning")).toHaveCount(0);
    const refresh = await page.request.post("/api/v1/auth/refresh");
    expect(refresh.status()).toBe(401);
  });

  test("signing in again after a failed logout restores normal sessions", async ({
    page,
  }) => {
    await loginAsLibrarian(page);
    await failLogout(page);
    await page.getByTestId("logout-button").click();
    await expect(page.getByTestId("logout-warning")).toBeVisible();

    await fillLogin(page);
    await page.reload();
    await expect(page.getByTestId("nav-librarian-mode")).toBeVisible();
  });

  test("logging out in one tab closes the staff screen in the others", async ({
    page,
    context,
  }) => {
    await loginAsLibrarian(page);
    const otherTab = await context.newPage();
    await otherTab.goto("/");
    await expect(otherTab.getByTestId("nav-librarian-mode")).toBeVisible();

    await page.getByTestId("logout-button").click();
    await expectLoggedOut(page);
    await expectLoggedOut(otherTab);
  });
});

test.describe("FARABİ kiosk isolation from staff sessions E2E", () => {
  test("kiosk opened from a scanned shelf ends the staff session, also after a reload", async ({
    page,
  }) => {
    await loginAsLibrarian(page);
    await openKioskFromScannedShelf(page);
    await expect(page.getByTestId("kiosk-page")).toBeVisible();
    expect(new URL(page.url()).searchParams.get("shelf")).toBe("B2");

    // The session is gone on the server, not just hidden.
    const refresh = await page.request.post("/api/v1/auth/refresh");
    expect(refresh.status()).toBe(401);

    await page.getByTestId("kiosk-exit-btn").click();
    await expectLoggedOut(page);
    await page.reload();
    await expectLoggedOut(page);
  });

  test("kiosk opened by URL over a staff session never gives it back", async ({
    page,
  }) => {
    await loginAsLibrarian(page);
    await page.goto(`/?kiosk=${SCHOOL_CODE}`);
    await expect(page.getByTestId("kiosk-page")).toBeVisible();

    await page.getByTestId("kiosk-exit-btn").click();
    await expectLoggedOut(page);
    await page.reload();
    await expectLoggedOut(page);
  });

  test("a staff screen brought back by the Back button is loaded afresh", async ({
    page,
  }) => {
    await loginAsLibrarian(page);
    // Playwright turns the back/forward cache off, so the browser's session end and event are replayed.
    const logout = await page.request.post("/api/v1/auth/logout");
    expect(logout.status()).toBe(204);
    await page.evaluate(() => {
      window.dispatchEvent(
        new PageTransitionEvent("pageshow", { persisted: true }),
      );
    });
    await expectLoggedOut(page);
  });

  test("kiosk refuses to open while the staff session cannot be closed", async ({
    page,
  }) => {
    await loginAsLibrarian(page);
    await failLogout(page);

    await openKioskFromScannedShelf(page);
    await expectLoggedOut(page);
    await expect(page.getByTestId("logout-warning")).toContainText("kiosk");
    await page.reload();
    await expectLoggedOut(page);

    // Neither the URL nor the login page button gets around it.
    await page.goto(`/?kiosk=${SCHOOL_CODE}`);
    await expectLoggedOut(page);
    await expect(page.getByTestId("logout-warning")).toContainText("kiosk");
    const refused = page.waitForResponse(LOGOUT_URL);
    await page.getByTestId("open-kiosk-btn").click();
    expect((await refused).status()).toBe(500);
    await expectLoggedOut(page);

    // Once logout works, the retry carries on into the kiosk.
    await page.unroute(LOGOUT_URL);
    await page.getByTestId("logout-retry").click();
    await expect(page.getByTestId("kiosk-page")).toBeVisible();
    await page.getByTestId("kiosk-exit-btn").click();
    await expectLoggedOut(page);
  });
});
