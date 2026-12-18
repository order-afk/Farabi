import { expect, test } from "@playwright/test";

const SYNTHETIC_LIBRARIAN_USERNAME = "synthetic.librarian";
const SYNTHETIC_DEV_PASSWORD =
  process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";

test.describe("FARABİ Authentication & Session Lifecycle Smoke Test", () => {
  test("rejects invalid password in Turkish, logs in librarian, persists session across reload, and logs out cleanly", async ({
    page,
  }) => {
    // 1. Visit / and submit an invalid password -> assert Turkish error alert appears
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "FARABİ — Bilgiyle Geleceğe" }),
    ).toBeVisible();

    await page
      .getByTestId("login-username")
      .fill(SYNTHETIC_LIBRARIAN_USERNAME);
    await page.getByTestId("login-password").fill("YanlisSifre999!");
    await page.getByTestId("login-submit").click();

    const errorAlert = page.getByTestId("login-error");
    await expect(errorAlert).toBeVisible();
    await expect(errorAlert).toHaveAttribute("role", "alert");
    await expect(errorAlert).toContainText("hatalı");

    // 2. Log in with seeded synthetic librarian account -> assert school name and role badge
    await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
    await page.getByTestId("login-submit").click();

    await expect(page.getByTestId("shell-school-name")).toContainText(
      "Farabi Anadolu Lisesi",
    );
    await expect(page.getByTestId("shell-role-badge")).toHaveText(
      "Kütüphaneci",
    );
    await expect(page.getByTestId("nav-librarian-mode")).toBeVisible();

    // Confirm zero tokens were persisted in localStorage
    const localStorageKeys = await page.evaluate(() =>
      Object.keys(window.localStorage),
    );
    expect(localStorageKeys).not.toContain("accessToken");
    expect(localStorageKeys).not.toContain("refreshToken");

    // 3. Reload the page -> assert session persists via HttpOnly refresh cookie
    await page.reload();
    await expect(page.getByTestId("shell-school-name")).toContainText(
      "Farabi Anadolu Lisesi",
    );
    await expect(page.getByTestId("shell-role-badge")).toHaveText(
      "Kütüphaneci",
    );

    // 4. Click Çıkış Yap -> assert redirect back to login form and reload does not re-authenticate
    await page.getByTestId("logout-button").click();
    await expect(page.getByTestId("login-username")).toBeVisible();

    await page.reload();
    await expect(page.getByTestId("login-username")).toBeVisible();
    await expect(page.getByTestId("shell-role-badge")).toHaveCount(0);
  });
});
