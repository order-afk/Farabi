import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./fixtures";

const PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";
const TEACHER = "Sentetik Öğretmen (Demo)";

async function login(page: Page, username: string) {
  await page.goto("/");
  await page.getByTestId("login-username").fill(username);
  await page.getByTestId("login-password").fill(PASSWORD);
  await page.getByTestId("login-submit").click();
  await expect(page.getByTestId("login-submit")).toHaveCount(0);
}

async function createCopy(page: Page, title: string, assetCode: string) {
  await page.getByTestId("nav-catalog").click();
  await page.getByTestId("new-material-button").click();
  await page.getByTestId("material-title-input").fill(title);
  await page.getByTestId("material-author-input").fill("Sentetik Yazar");
  await page.getByTestId("create-material-submit").click();
  await page.getByTestId("copy-asset-input").fill(assetCode);
  await page.getByTestId("add-copy-submit").click();
  await expect(page.getByTestId("copies-table")).toContainText(assetCode);
}

async function pickTeacher(page: Page) {
  await page.getByTestId("desk-pick-teacher").click();
  const picker = page.getByRole("dialog", { name: "Öğretmen Seç" });
  await expect(picker.getByTestId("teacher-picker-search")).toBeFocused();
  await page.keyboard.type("SENTETİK ÖĞRETMEN");
  await page.keyboard.press("Enter");
  await picker.getByRole("button", { name: TEACHER }).click();
  await expect(picker).toHaveCount(0);
  await expect(page.getByTestId("desk-selected-student")).toContainText(TEACHER);
}

test("librarian lends a book to a teacher, finds the loan and takes the book back", async ({
  page,
}) => {
  const runId = String(Date.now()).slice(-6);
  const title = `E2E Öğretmen ${runId}`;
  const assetCode = `OGRT-${runId}`;
  await login(page, "synthetic.librarian");
  await createCopy(page, title, assetCode);

  await page.getByTestId("nav-circulation").click();
  const selected = page.getByTestId("desk-selected-student");
  const feedback = page.getByTestId("desk-feedback");

  // Changing one's mind selects nobody and returns to the button.
  await page.getByTestId("desk-pick-teacher").click();
  const picker = page.getByRole("dialog", { name: "Öğretmen Seç" });
  await expect(picker.getByRole("button", { name: TEACHER })).toBeVisible();
  const axe = await new AxeBuilder({ page })
    .include('[role="dialog"]')
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(axe.violations).toEqual([]);
  await page.keyboard.type("Olmayan Biri");
  await page.keyboard.press("Enter");
  await expect(picker).toContainText("Öğretmen bulunamadı.");
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(page.getByTestId("desk-pick-teacher")).toBeFocused();
  await expect(selected).toHaveCount(0);

  // After the choice the next scan goes to the book field.
  await pickTeacher(page);
  await expect(selected).toContainText("Seçili Öğretmen");
  await expect(page.getByTestId("desk-copy-input")).toBeFocused();
  await page.keyboard.type(assetCode);
  await page.keyboard.press("Enter");
  await expect(feedback).toContainText(`Ödünç verildi: ${title}`);
  await expect(feedback).toContainText(TEACHER);
  await expect(selected).toContainText(/Aktif Ödünç: [1-9]/);

  // A student's number after that belongs to the student, not to the teacher.
  await page.getByTestId("desk-student-input").fill("SYN-0901");
  await page.keyboard.press("Enter");
  await expect(selected).toContainText("Seçili Öğrenci");
  await expect(selected).not.toContainText(TEACHER);

  await page.getByTestId("nav-loans").click();
  await page.getByTestId("loans-search").fill("sentetik öğretmen");
  await page.getByTestId("loans-search-submit").click();
  const row = page
    .getByTestId("loans-table")
    .getByRole("row")
    .filter({ hasText: assetCode });
  await expect(row).toContainText(TEACHER);
  await row.getByTestId("loan-lost-button").click();
  const lostDialog = page.getByTestId("lost-loan-dialog");
  await expect(lostDialog).toContainText(`${TEACHER} • Öğretmen`);
  await page.keyboard.press("Escape");
  await expect(lostDialog).toHaveCount(0);

  await page.getByTestId("nav-circulation").click();
  await page.getByTestId("desk-mode-return").click();
  await page.getByTestId("desk-copy-input").fill(assetCode);
  await page.keyboard.press("Enter");
  await expect(feedback).toContainText(`İade alındı: ${title}`);
});

test("the desk names the teacher's limit when it refuses another book", async ({
  page,
}) => {
  await page.route("**/api/v1/circulation/checkout", (route) =>
    route.fulfill({
      status: 409,
      json: {
        error: {
          code: "MAX_ACTIVE_LOANS_EXCEEDED",
          message: "Öğretmen aynı anda en fazla 5 kitap ödünç alabilir.",
        },
      },
    }),
  );
  await login(page, "synthetic.librarian");
  await page.getByTestId("nav-circulation").click();
  await pickTeacher(page);
  const request = page.waitForRequest("**/api/v1/circulation/checkout");
  await page.keyboard.type("FRB-000001");
  await page.keyboard.press("Enter");
  expect((await request).postDataJSON()).toEqual({
    teacherUserId: expect.any(String),
    assetNumber: "FRB-000001",
  });
  await expect(page.getByTestId("desk-feedback")).toContainText(
    "FRB-000001: Öğretmen aynı anda en fazla 5 kitap ödünç alabilir.",
  );
  await expect(page.getByTestId("desk-selected-student")).toContainText(TEACHER);
});

test("a duty student is not offered teachers, and the server refuses them", async ({
  page,
}) => {
  await login(page, "synthetic.student.assistant");
  await page.getByTestId("nav-circulation").click();
  await expect(page.getByTestId("desk-student-input")).toBeVisible();
  await expect(page.getByTestId("desk-pick-teacher")).toHaveCount(0);

  const response = await page.request.post("/api/v1/auth/login", {
    data: { username: "synthetic.student.assistant", password: PASSWORD },
  });
  const { accessToken } = (await response.json()) as { accessToken: string };
  const headers = { authorization: `Bearer ${accessToken}` };
  const list = await page.request.get("/api/v1/circulation/teachers", { headers });
  expect(list.status()).toBe(403);
  const lend = await page.request.post("/api/v1/circulation/checkout", {
    headers,
    data: {
      teacherUserId: "00000000-0000-4000-8000-000000000000",
      assetNumber: "FRB-000001",
    },
  });
  expect(lend.status()).toBe(403);
});
