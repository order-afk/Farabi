import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./fixtures";

const PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";
/** By full name: API tests leave accounts whose username starts like the demo teacher's. */
const DEMO_TEACHER = "Sentetik Öğretmen (Demo)";
const OWN_PASSWORD = "SentetikOgretmen2026!";

async function login(page: Page, username: string, password = PASSWORD) {
  await page.goto("/");
  await page.getByTestId("login-username").fill(username);
  await page.getByTestId("login-password").fill(password);
  await page.getByTestId("login-submit").click();
}

async function apiHeaders(page: Page, username: string) {
  const response = await page.request.post("/api/v1/auth/login", {
    data: { username, password: PASSWORD },
  });
  const { accessToken } = (await response.json()) as { accessToken: string };
  return { authorization: `Bearer ${accessToken}` };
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

/** Opens the account on the "Öğretmenler" page and returns the temporary password. */
async function createTeacher(page: Page, fullName: string, username: string) {
  await page.getByTestId("nav-teachers").click();
  await page.getByTestId("new-teacher-button").click();
  const dialog = page.getByRole("dialog", { name: "Yeni Öğretmen Hesabı" });
  await expect(dialog.getByLabel("Ad Soyad")).toBeFocused();
  await dialog.getByLabel("Ad Soyad").fill(fullName);
  await dialog.getByLabel("Kullanıcı Adı").fill(username);
  await dialog.getByRole("button", { name: "Hesap Oluştur" }).click();
  const issued = page.getByRole("dialog", { name: "Öğretmen Giriş Bilgileri" });
  await expect(issued.getByTestId("reset-username")).toHaveText(username);
  const password = await issued.getByTestId("reset-temp-password").innerText();

  // The password cannot be shown again, so a stray Escape must not lose it.
  await page.keyboard.press("Escape");
  await expect(issued).toBeVisible();
  await issued.getByRole("button", { name: "Tamam, Kapat" }).click();
  await expect(issued).toHaveCount(0);
  return password;
}

function teacherRow(page: Page, nameOrUsername: string) {
  return page
    .getByTestId("teachers-table")
    .getByRole("row")
    .filter({ hasText: nameOrUsername });
}

async function lend(page: Page, fullName: string, assetCode: string) {
  await page.getByTestId("nav-circulation").click();
  await page.getByTestId("desk-pick-teacher").click();
  const picker = page.getByRole("dialog", { name: "Öğretmen Seç" });
  await picker.getByTestId("teacher-picker-search").fill(fullName);
  await page.keyboard.press("Enter");
  await picker.getByRole("button", { name: fullName }).click();
  await expect(page.getByTestId("desk-copy-input")).toBeFocused();
  await page.keyboard.type(assetCode);
  await page.keyboard.press("Enter");
}

async function takeBack(page: Page, assetCode: string) {
  await page.getByTestId("nav-circulation").click();
  await page.getByTestId("desk-mode-return").click();
  await page.getByTestId("desk-copy-input").fill(assetCode);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("desk-feedback")).toContainText("İade alındı");
}

test("a librarian opens, closes and reopens a teacher's account", async ({
  page,
  browser,
}) => {
  const runId = String(Date.now()).slice(-6);
  const fullName = `E2E Işık ${runId}`;
  const username = `e2e.isik.${runId}`;
  const assetCode = `HSP-${runId}`;
  await login(page, "synthetic.librarian");
  await createCopy(page, `E2E Hesap ${runId}`, assetCode);
  const temporaryPassword = await createTeacher(page, fullName, username);
  await expect(page.getByTestId("teachers-status")).toContainText(fullName);

  // The teacher signs in on another computer and has to choose a password first.
  const teacherContext = await browser.newContext();
  const teacherPage = await teacherContext.newPage();
  await login(teacherPage, username, temporaryPassword);
  await expect(teacherPage.getByTestId("temporary-password-page")).toBeVisible();
  await teacherPage.getByTestId("change-password-current").fill(temporaryPassword);
  await teacherPage.getByTestId("change-password-new").fill(OWN_PASSWORD);
  await teacherPage.getByTestId("change-password-confirm").fill(OWN_PASSWORD);
  await teacherPage.getByTestId("change-password-submit").click();
  await expect(teacherPage.getByTestId("shell-role-badge")).toHaveText("Öğretmen");
  await expect(teacherPage.getByTestId("nav-teachers")).toHaveCount(0);

  await lend(page, fullName, assetCode);
  await expect(page.getByTestId("desk-feedback")).toContainText("Ödünç verildi");

  // While the book is out, the account stays open and the reason is shown.
  await page.getByTestId("nav-teachers").click();
  await page.getByTestId("teachers-search").fill(`ışık ${runId}`);
  await page.keyboard.press("Enter");
  const row = teacherRow(page, username);
  await expect(row).toContainText("Aktif");
  await row.getByRole("button", { name: `Pasife Al: ${fullName}` }).click();
  const dialog = page.getByRole("dialog", { name: "Öğretmen Hesabını Pasife Al" });
  await expect(dialog).toContainText(fullName);
  await dialog.getByRole("button", { name: "Pasife Al" }).click();
  await expect(dialog.getByRole("alert")).toContainText(
    "Aktif ödünç kitabı bulunan öğretmen pasife alınamaz.",
  );
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await takeBack(page, assetCode);
  await page.getByTestId("nav-teachers").click();
  await page.getByTestId("teachers-search").fill(username);
  await page.keyboard.press("Enter");
  await row.getByRole("button", { name: `Pasife Al: ${fullName}` }).click();
  const axe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(axe.violations).toEqual([]);
  await dialog.getByRole("button", { name: "Pasife Al" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row).toContainText("Pasif");

  // The open session ends, a new login is refused and the desk no longer offers the teacher.
  await teacherPage.reload();
  await expect(teacherPage.getByTestId("login-username")).toBeVisible();
  await login(teacherPage, username, OWN_PASSWORD);
  await expect(teacherPage.getByText("Kullanıcı adı veya şifre hatalı.")).toBeVisible();
  await page.getByTestId("nav-circulation").click();
  await page.getByTestId("desk-pick-teacher").click();
  await page.getByTestId("teacher-picker-search").fill(fullName);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("teacher-picker")).toContainText("Öğretmen bulunamadı.");
  await page.keyboard.press("Escape");

  await page.getByTestId("nav-teachers").click();
  await page.getByTestId("teachers-status-filter").selectOption("false");
  await page.getByTestId("teachers-search").fill(username);
  await page.keyboard.press("Enter");
  await row.getByRole("button", { name: `Yeniden Etkinleştir: ${fullName}` }).click();
  await expect(page.getByTestId("teachers-status")).toContainText("yeniden etkin");
  await login(teacherPage, username, OWN_PASSWORD);
  await expect(teacherPage.getByTestId("shell-role-badge")).toHaveText("Öğretmen");
  await teacherContext.close();
});

test("a librarian resets a forgotten password, which ends the open session", async ({
  page,
  browser,
}) => {
  const runId = String(Date.now()).slice(-6);
  const fullName = `E2E Unutkan ${runId}`;
  const username = `e2e.unutkan.${runId}`;
  await login(page, "synthetic.librarian");
  const firstPassword = await createTeacher(page, fullName, username);

  const teacherContext = await browser.newContext();
  const teacherPage = await teacherContext.newPage();
  const choosePassword = async (current: string, next: string) => {
    await teacherPage.getByTestId("change-password-current").fill(current);
    await teacherPage.getByTestId("change-password-new").fill(next);
    await teacherPage.getByTestId("change-password-confirm").fill(next);
    await teacherPage.getByTestId("change-password-submit").click();
    await expect(teacherPage.getByTestId("shell-role-badge")).toHaveText("Öğretmen");
  };
  await login(teacherPage, username, firstPassword);
  await choosePassword(firstPassword, OWN_PASSWORD);

  await page.getByTestId("teachers-search").fill(username);
  await page.keyboard.press("Enter");
  const row = teacherRow(page, username);
  const open = row.getByRole("button", { name: `Parola Sıfırla: ${fullName}` });
  await open.click();
  const dialog = page.getByRole("dialog", { name: "Öğretmen Parolasını Sıfırla" });
  await expect(dialog).toContainText(fullName);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();

  await open.click();
  await dialog.getByRole("button", { name: "Onayla ve Sıfırla" }).click();
  const issued = page.getByRole("dialog", { name: "Öğretmen Giriş Bilgileri" });
  await expect(issued.getByTestId("reset-username")).toHaveText(username);
  const temporaryPassword = await issued.getByTestId("reset-temp-password").innerText();
  expect(temporaryPassword).not.toBe(firstPassword);
  const axe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(axe.violations).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(issued).toBeVisible();
  await issued.getByRole("button", { name: "Tamam, Kapat" }).click();
  await expect(page.getByText(temporaryPassword)).toHaveCount(0);

  await teacherPage.reload();
  await expect(teacherPage.getByTestId("login-username")).toBeVisible();
  await login(teacherPage, username, OWN_PASSWORD);
  await expect(teacherPage.getByText("Kullanıcı adı veya şifre hatalı.")).toBeVisible();
  await login(teacherPage, username, temporaryPassword);
  await expect(teacherPage.getByTestId("temporary-password-page")).toBeVisible();
  await choosePassword(temporaryPassword, "SentetikYeniden2026!");
  await teacherContext.close();

  // An inactive account has to be opened first.
  await row.getByRole("button", { name: `Pasife Al: ${fullName}` }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Pasife Al" }).click();
  await expect(row).toContainText("Pasif");
  await expect(open).toHaveCount(0);
});

test("an administrator changes how many books a teacher may have", async ({
  page,
  browser,
}) => {
  const runId = String(Date.now()).slice(-6);
  const fullName = `E2E Limit ${runId}`;
  const codes = [`LMT-${runId}-1`, `LMT-${runId}-2`];
  await login(page, "synthetic.school.admin");
  for (const code of codes) {
    await createCopy(page, `E2E Limit ${code}`, code);
    await page.getByTestId("nav-circulation").click();
  }
  await createTeacher(page, fullName, `e2e.limit.${runId}`);

  const limit = page.getByLabel("Öğretmen Ödünç Limiti (1–100)");
  const save = async (value: string) => {
    await page.getByTestId("nav-ops").click();
    await expect(limit).toBeEnabled();
    await limit.fill(value);
    await page.getByTestId("policy-save-btn").click();
    await expect(
      page.getByText("Kütüphane dolaşım politikası güncellendi."),
    ).toBeVisible();
  };
  await page.getByTestId("nav-ops").click();
  await expect(limit).toBeEnabled();
  const original = await limit.inputValue();
  await limit.fill("101");
  await page.getByTestId("policy-save-btn").click();
  expect(await limit.evaluate((el: HTMLInputElement) => el.validity.rangeOverflow)).toBe(
    true,
  );
  try {
    await save("1");
    await lend(page, fullName, codes[0]!);
    await expect(page.getByTestId("desk-feedback")).toContainText("Ödünç verildi");
    await page.getByTestId("desk-copy-input").fill(codes[1]!);
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("desk-feedback")).toContainText(
      "Öğretmen aynı anda en fazla 1 kitap ödünç alabilir.",
    );

    const librarianContext = await browser.newContext();
    const librarianPage = await librarianContext.newPage();
    await login(librarianPage, "synthetic.librarian");
    await librarianPage.getByTestId("nav-ops").click();
    const shown = librarianPage.getByLabel("Öğretmen Ödünç Limiti (1–100)");
    await expect(shown).toHaveValue("1");
    await expect(shown).toBeDisabled();
    await librarianContext.close();
  } finally {
    await save(original);
  }
  await takeBack(page, codes[0]!);
});

test("a taken username is explained without losing what was typed", async ({
  page,
}) => {
  await login(page, "synthetic.librarian");
  await page.getByTestId("nav-teachers").click();
  await page.getByTestId("new-teacher-button").click();
  const dialog = page.getByRole("dialog", { name: "Yeni Öğretmen Hesabı" });
  await dialog.getByLabel("Ad Soyad").fill("Sentetik Yeni");
  await dialog.getByLabel("Kullanıcı Adı").fill("synthetic.school.admin");
  await dialog.getByRole("button", { name: "Hesap Oluştur" }).click();
  await expect(dialog.getByRole("alert")).toContainText(
    "Bu kullanıcı adı kullanılıyor.",
  );
  await expect(dialog.getByLabel("Ad Soyad")).toHaveValue("Sentetik Yeni");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("new-teacher-button")).toBeFocused();
});

test("a slow earlier search does not replace the list of a later one", async ({
  page,
}) => {
  await login(page, "synthetic.librarian");
  await page.getByTestId("nav-teachers").click();
  await expect(teacherRow(page, DEMO_TEACHER)).toBeVisible();
  let answerFirst = () => {};
  const released = new Promise<void>((resolve) => (answerFirst = resolve));
  await page.route("**/api/v1/teachers?*q=yok-boyle-biri*", async (route) => {
    await released;
    await route.continue();
  });
  const search = page.getByTestId("teachers-search");
  await search.fill("yok-boyle-biri");
  await search.press("Enter");
  await search.fill(DEMO_TEACHER);
  await search.press("Enter");
  await expect(teacherRow(page, DEMO_TEACHER)).toBeVisible();
  const late = page.waitForResponse("**/api/v1/teachers?*q=yok-boyle-biri*");
  answerFirst();
  await (await late).finished();
  await expect(page.getByTestId("teachers-table")).toContainText(DEMO_TEACHER);
});

test("a duty student has no teachers page, and the server refuses them", async ({
  page,
}) => {
  await login(page, "synthetic.student.assistant");
  await expect(page.getByTestId("nav-circulation")).toBeVisible();
  await expect(page.getByTestId("nav-teachers")).toHaveCount(0);

  const headers = await apiHeaders(page, "synthetic.student.assistant");
  const target = "/api/v1/teachers/00000000-0000-4000-8000-000000000000";
  for (const response of [
    await page.request.get("/api/v1/teachers", { headers }),
    await page.request.post("/api/v1/teachers", {
      headers,
      data: { fullName: "Sentetik Öğretmen", username: "e2e.yasak" },
    }),
    await page.request.patch(target, { headers, data: { isActive: false } }),
    await page.request.post(`${target}/reset-password`, { headers }),
  ]) {
    expect(response.status()).toBe(403);
  }
});
