import { expect, test, type Page } from "@playwright/test";

const SYNTHETIC_DEV_PASSWORD =
  process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";

async function login(page: Page, username: string) {
  await page.getByTestId("login-username").fill(username);
  await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
  await page.getByTestId("login-submit").click();
}

test.describe("FARABİ temporary password lock E2E", () => {
  test("a duty student changes the password first, then gets only the desk", async ({
    page,
  }) => {
    // The shared demo account keeps its password: only the flag and the change itself are played here.
    let session: { accessToken: string; user: Record<string, unknown> };
    await page.route("**/api/v1/auth/login", async (route) => {
      const res = await route.fetch();
      session = (await res.json()) as typeof session;
      await route.fulfill({
        response: res,
        json: {
          ...session,
          user: { ...session.user, mustChangePassword: true },
        },
      });
    });
    await page.route("**/api/v1/auth/change-password", (route) =>
      route.fulfill({ json: session }),
    );
    const refused: string[] = [];
    page.on("response", (res) => {
      if (res.status() === 403) refused.push(res.url());
    });

    await page.goto("/");
    await login(page, "synthetic.student.assistant");
    await expect(page.getByTestId("temporary-password-page")).toBeVisible();
    await expect(page.getByTestId("nav-circulation")).toHaveCount(0);

    await page.getByTestId("change-password-current").fill("SentetikGecici1!");
    await page.getByTestId("change-password-new").fill("SentetikYeni2026!");
    await page.getByTestId("change-password-confirm").fill("SentetikYeni2026!");
    await page.getByTestId("change-password-submit").click();

    await expect(page.getByTestId("shell-role-badge")).toHaveText(
      "Görevli Öğrenci",
    );
    await expect(page.getByTestId("nav-circulation")).toBeVisible();
    await expect(page.getByTestId("nav-loans")).toHaveCount(0);
    expect(refused).toEqual([]);
  });

  test("a reset during an open session locks it at the next request", async ({
    page,
  }) => {
    await page.goto("/");
    await login(page, "synthetic.student");
    await expect(page.getByTestId("student-reading-home")).toBeVisible();

    await page.route("**/api/v1/reading/discover*", (route) =>
      route.fulfill({
        status: 403,
        json: {
          error: {
            code: "PASSWORD_CHANGE_REQUIRED",
            message:
              "Devam etmek için önce geçici parolanızı değiştirmeniz gerekiyor.",
          },
        },
      }),
    );
    await page.getByTestId("nav-browse").click();
    await expect(page.getByTestId("temporary-password-page")).toBeVisible();
    await expect(page.getByTestId("nav-browse")).toHaveCount(0);

    await page.getByTestId("logout-button").click();
    await expect(page.getByTestId("login-username")).toBeVisible();
  });
});
