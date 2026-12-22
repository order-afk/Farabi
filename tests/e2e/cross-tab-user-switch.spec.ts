import {
  expect,
  test,
  type BrowserContext,
  type Page,
} from "@playwright/test";

const SYNTHETIC_DEV_PASSWORD =
  process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";
const RETURN_URL = "**/api/v1/circulation/return";

async function login(page: Page, username: string, roleLabel: string) {
  await page.getByTestId("login-username").fill(username);
  await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
  await page.getByTestId("login-submit").click();
  await expect(page.getByTestId("shell-role-badge")).toHaveText(roleLabel);
}

/** Tab 1 shows the librarian's return desk with a book typed in; tab 2 still shows the login form. */
async function openBothTabs(context: BrowserContext, prepareTab1?: () => void) {
  const tab2 = await context.newPage();
  await tab2.goto("/");
  await expect(tab2.getByTestId("login-username")).toBeVisible();

  const tab1 = await context.newPage();
  if (prepareTab1) await tab1.addInitScript(prepareTab1);
  await tab1.goto("/");
  await login(tab1, "synthetic.librarian", "Kütüphaneci");
  await tab1.getByTestId("nav-circulation").click();
  await tab1.getByTestId("desk-mode-return").click();
  await tab1.getByTestId("desk-copy-input").fill("FRB-000001");

  const returnRequests: string[] = [];
  tab1.on("request", (req) => {
    if (req.url().endsWith("/circulation/return")) {
      returnRequests.push(req.headers()["authorization"] ?? "");
    }
  });
  return { tab1, tab2, returnRequests };
}

async function expectClosedByOtherUser(page: Page) {
  await expect(page.getByTestId("user-changed-notice")).toContainText(
    "başka bir kullanıcı giriş yaptı",
  );
  await expect(page.getByTestId("login-username")).toHaveValue("");
  await expect(page.getByTestId("shell-role-badge")).toHaveCount(0);
  await expect(page.getByTestId("desk-copy-input")).toHaveCount(0);
}

test.describe("FARABİ different user in another tab E2E", () => {
  test("signing in as someone else closes the first user's screen at once", async ({
    context,
  }) => {
    const { tab1, tab2, returnRequests } = await openBothTabs(context);
    await login(tab2, "synthetic.school.admin", "Okul Yöneticisi");

    await expectClosedByOtherUser(tab1);
    expect(returnRequests).toEqual([]);

    // The new user is not disturbed, and signing in on tab 1 closes tab 2 in turn.
    await tab2.reload();
    await expect(tab2.getByTestId("shell-role-badge")).toHaveText(
      "Okul Yöneticisi",
    );
    await login(tab1, "synthetic.librarian", "Kütüphaneci");
    await expect(tab1.getByTestId("user-changed-notice")).toHaveCount(0);
    await expectClosedByOtherUser(tab2);
  });

  test("a tab that missed the news checks before it sends anything", async ({
    context,
  }) => {
    const { tab1, tab2, returnRequests } = await openBothTabs(context, () => {
      const add = window.addEventListener.bind(window);
      window.addEventListener = ((type: string, ...rest: [never]) => {
        if (type !== "storage") add(type, ...rest);
      }) as typeof window.addEventListener;
    });
    await login(tab2, "synthetic.school.admin", "Okul Yöneticisi");
    await expect(tab1.getByTestId("shell-role-badge")).toHaveText("Kütüphaneci");

    await tab1.getByTestId("desk-copy-input").press("Enter");
    await expectClosedByOtherUser(tab1);
    expect(returnRequests).toEqual([]);
  });

  test("without shared storage, an action is never repeated as the other user", async ({
    context,
  }) => {
    const { tab1, tab2, returnRequests } = await openBothTabs(context, () => {
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new DOMException("blocked", "SecurityError");
        },
      });
    });
    await login(tab2, "synthetic.school.admin", "Okul Yöneticisi");

    // The librarian's access token has run out; the refresh cookie now belongs to the administrator.
    await tab1.route(
      RETURN_URL,
      (route) =>
        route.fulfill({
          status: 401,
          json: { error: { code: "UNAUTHORIZED", message: "Süre doldu." } },
        }),
      { times: 1 },
    );
    await tab1.getByTestId("desk-copy-input").press("Enter");
    await expectClosedByOtherUser(tab1);
    expect(returnRequests).toHaveLength(1);

    await tab2.reload();
    await expect(tab2.getByTestId("shell-role-badge")).toHaveText(
      "Okul Yöneticisi",
    );
  });

  test("the same user signing in twice keeps both screens", async ({
    context,
  }) => {
    const { tab1, tab2 } = await openBothTabs(context);
    await login(tab2, "synthetic.librarian", "Kütüphaneci");
    await tab1.getByTestId("nav-loans").click();
    await expect(tab1.getByTestId("loans-table")).toBeVisible();
    await expect(tab1.getByTestId("user-changed-notice")).toHaveCount(0);
  });
});
