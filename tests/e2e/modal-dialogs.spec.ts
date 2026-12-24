import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "./fixtures";

const PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";
const DESKTOP = { width: 1366, height: 768 };
const PHONE = { width: 375, height: 812 };

async function login(page: Page, username: string, viewport = DESKTOP) {
  await page.setViewportSize(viewport);
  await page.goto("/");
  await page.getByTestId("login-username").fill(username);
  await page.getByTestId("login-password").fill(PASSWORD);
  await page.getByTestId("login-submit").click();
  await expect(page.getByTestId("login-submit")).toHaveCount(0);
}

const focusIsInside = (dialog: Locator) =>
  dialog.evaluate((el) => el.contains(document.activeElement));

/** Identifies the focused element by its position, so equal-looking buttons differ. */
const focusPosition = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("*")].indexOf(document.activeElement!),
  );

/** Opens the dialog from the keyboard and checks everything that every dialog has to do. */
async function checkDialog(
  page: Page,
  options: { name: string; trigger: Locator; returnsTo?: Locator },
) {
  const { name, trigger, returnsTo = trigger } = options;
  const dialog = page.getByRole("dialog", { name, exact: true });

  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute("aria-modal", "true");
  await expect.poll(() => focusIsInside(dialog)).toBe(true);

  // The Enter at the end of a USB scan must not press a button of the dialog.
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();

  await page.keyboard.press("Tab");
  const first = await focusPosition(page);
  let stops = 0;
  do {
    expect(await focusIsInside(dialog), `Tab stop ${stops} is inside`).toBe(true);
    await page.keyboard.press("Tab");
    stops += 1;
  } while ((await focusPosition(page)) !== first && stops < 40);
  expect(stops, "Tab goes around inside the dialog").toBeLessThan(40);
  await page.keyboard.press("Shift+Tab");
  expect(await focusIsInside(dialog)).toBe(true);
  if (stops > 1) expect(await focusPosition(page)).not.toBe(first);
  await page.keyboard.press("Tab");
  expect(await focusPosition(page)).toBe(first);

  const { violations } = await new AxeBuilder({ page })
    .include('[role="dialog"][aria-modal="true"]')
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(
    violations.flatMap((v) => v.nodes.map((node) => `${v.id}: ${node.html}`)),
  ).toEqual([]);

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(returnsTo).toBeFocused();
}

test.describe("Every modal dialog takes, keeps and returns the keyboard focus", () => {
  test("camera scanner, opened from the desk and the catalog", async ({ page }) => {
    await login(page, "synthetic.librarian");
    await page.getByTestId("nav-circulation").click();
    await page.getByTestId("desk-student-input").fill("SYN-0901");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("desk-selected-student")).toBeVisible();
    await checkDialog(page, {
      name: "Ödünç Nüsha Barkodu Okut",
      trigger: page.getByTestId("desk-checkout-camera-button"),
    });
    // Escape belonged to the dialog alone: on the desk it would have cleared the student.
    await expect(page.getByTestId("desk-selected-student")).toBeVisible();

    await page.getByTestId("nav-catalog").click();
    await checkDialog(page, {
      name: "Hızlı Barkod / ISBN Okut",
      trigger: page.getByTestId("barcode-camera-button"),
    });
  });

  test("closing a loan as lost", async ({ page }) => {
    await login(page, "synthetic.librarian");
    // A loan of its own; the other specs may have none open at this moment.
    const assetCode = `DLG-${String(Date.now()).slice(-6)}`;
    await page.getByTestId("nav-catalog").click();
    await page.getByTestId("new-material-button").click();
    await page.getByTestId("material-title-input").fill("Sentetik Odak Ödüncü");
    await page.getByTestId("material-author-input").fill("Sentetik Yazar");
    await page.getByTestId("create-material-submit").click();
    await page.getByTestId("copy-asset-input").fill(assetCode);
    await page.getByTestId("add-copy-submit").click();
    await expect(page.getByTestId("copies-table")).toContainText(assetCode);
    await page.getByTestId("nav-circulation").click();
    await page.getByTestId("desk-student-input").fill("SYN-1002");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("desk-selected-student")).toBeVisible();
    await page.keyboard.type(assetCode);
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("desk-feedback")).toContainText("Ödünç verildi");

    await page.getByTestId("nav-loans").click();
    await page.getByTestId("loans-search").fill(assetCode);
    // The rows are replaced when the answer arrives; before that the button may still go away.
    const found = page.waitForResponse((res) => res.url().includes(`q=${assetCode}`));
    await page.getByTestId("loans-search-submit").click();
    await found;
    await expect(page.getByTestId("loan-lost-button")).toHaveCount(1);
    await checkDialog(page, {
      name: "Ödüncü Kayıp Olarak Kapat",
      trigger: page.getByTestId("loan-lost-button"),
    });
    await page.getByTestId("loan-return-button").click();
    await expect(page.getByTestId("loans-feedback")).toContainText("iade alındı");
  });

  test("bulk edit and delete of shelves", async ({ page }) => {
    await login(page, "synthetic.librarian");
    await page.getByTestId("nav-units").click();
    const code = `DLG${String(Date.now()).slice(-6)}`;
    await page.getByTestId("shelf-single-code-input").fill(code);
    await page.getByTestId("shelf-single-submit").click();
    await page.getByRole("checkbox", { name: `${code} rafını seç` }).check();
    await checkDialog(page, {
      name: "Rafları Toplu Düzenle",
      trigger: page.getByTestId("shelf-bulk-edit"),
    });
    await checkDialog(page, {
      name: "Rafları Sil",
      trigger: page.getByTestId("shelf-bulk-delete"),
    });
    await page.getByTestId("shelf-bulk-delete").click();
    await page.getByTestId("shelf-delete-confirm").click();
    await expect(page.getByTestId("shelves-feedback")).toHaveText("1 raf silindi.");
  });

  test("student password reset, opened from a menu that closes", async ({ page }) => {
    await login(page, "synthetic.librarian");
    await page.getByTestId("nav-students").click();
    const actions = page.getByTestId("student-row-actions-btn").first();
    await actions.click();
    await checkDialog(page, {
      name: "Öğrenci Parolasını Sıfırla",
      trigger: page.getByTestId("reset-password-btn"),
      returnsTo: actions,
    });
  });

  test("password change, on desktop and from the phone's account menu", async ({
    page,
  }) => {
    await login(page, "synthetic.librarian");
    await checkDialog(page, {
      name: "Parola Değiştir",
      trigger: page.getByTestId("change-password-button"),
    });

    await page.setViewportSize(PHONE);
    const account = page.getByTestId("account-menu-button");
    await account.click();
    await checkDialog(page, {
      name: "Parola Değiştir",
      trigger: page.getByTestId("change-password-button"),
      returnsTo: account,
    });
  });

  test("navigation drawer on phones", async ({ page }) => {
    await login(page, "synthetic.librarian", PHONE);
    const menu = page.getByTestId("mobile-menu-button");
    await checkDialog(page, { name: "Gezinme Menüsü", trigger: menu });

    await menu.click();
    await page.mouse.click(PHONE.width - 10, 400);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(menu).toBeFocused();
  });

  test("enlarged library card", async ({ page }) => {
    await login(page, "synthetic.student", PHONE);
    await page.getByTestId("bottom-nav-my-card").click();
    await checkDialog(page, {
      name: "Okutma Modu - Büyütülmüş Barkod",
      trigger: page.getByTestId("card-scan-focus-toggle"),
    });
  });

  test("personal book, progress, note, edit and journal dialogs", async ({ page }) => {
    await login(page, "synthetic.student");
    const add = page.getByTestId("reading-add-custom-book-btn");
    await checkDialog(page, { name: "Evden Kitap Ekle", trigger: add });

    // A scanner on top of a dialog: Escape closes one at a time, each returning to its opener.
    await add.click();
    const addDialog = page.getByRole("dialog", { name: "Evden Kitap Ekle" });
    await checkDialog(page, {
      name: "Kitap ISBN Barkodunu Tara",
      trigger: page.getByTestId("personal-book-isbn-scan-btn"),
    });
    await expect(addDialog).toBeVisible();

    await page.getByTestId("custom-book-title-input").fill("Sentetik Odak Kitabı");
    await page.getByTestId("custom-book-author-input").fill("Sentetik Yazar");
    await page.getByTestId("custom-book-isbn-input").fill("9780804429573");
    await page.getByTestId("custom-book-pages-input").fill("120");
    await page.getByTestId("custom-book-save-btn").click();
    await expect(addDialog).toHaveCount(0);
    await expect(add).toBeFocused();

    // Books other specs lent to this student are listed too, and the new one goes in front of them.
    const newBook = page
      .getByRole("article")
      .filter({ hasText: "Sentetik Odak Kitabı" });
    await checkDialog(page, {
      name: "İlerleme Güncelle",
      trigger: newBook.getByTestId("update-progress-btn"),
    });
    await checkDialog(page, {
      name: "Günlük Notu Ekle",
      trigger: newBook.getByTestId("add-journal-note-btn"),
    });

    await page.getByTestId("nav-my-library").click();
    await page.getByTestId("shelf-tab-currently_reading").click();
    await checkDialog(page, {
      name: "Okuma Günlüğüm",
      trigger: page.getByTestId("open-journals-btn").first(),
    });
    const edit = page.getByTestId("edit-reading-entry-btn").first();
    await checkDialog(page, { name: "Kitabı Düzenle", trigger: edit });

    // The edit dialog has the scanner too.
    await edit.click();
    await checkDialog(page, {
      name: "Kitap ISBN Barkodunu Tara",
      trigger: page.getByTestId("personal-book-isbn-scan-btn"),
    });
    await page.keyboard.press("Escape");

    // Saving reloads the shelf behind the dialog; the focus still returns to the same button.
    await edit.click();
    await page.getByTestId("edit-book-pages-input").fill("130");
    await page.getByTestId("edit-book-save-btn").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByTestId("student-library-page")).toContainText("/ 130");
    await expect(edit).toBeFocused();

    // Leaves the shelf as it was for the other specs.
    await page.getByRole("button", { name: "Kaldır" }).first().click();
    await expect(page.getByTestId("student-library-page")).not.toContainText(
      "Sentetik Odak Kitabı",
    );
  });

  test("Escape waits while a request that must not be lost is running", async ({
    page,
  }) => {
    await login(page, "synthetic.librarian");
    await page.getByTestId("nav-students").click();
    await page.getByTestId("student-row-actions-btn").first().click();
    await page.getByTestId("reset-password-btn").click();

    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    await page.route("**/reset-password", async (route) => {
      await held;
      await route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
    });
    const dialog = page.getByRole("dialog", { name: "Öğrenci Parolasını Sıfırla" });
    await page.getByTestId("confirm-reset-password-btn").click();
    await expect(page.getByTestId("confirm-reset-password-btn")).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();

    answer();
    await expect(dialog.getByRole("alert")).toBeVisible();
    expect(await focusIsInside(dialog)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });
});
