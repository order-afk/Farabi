import { expect, test, type Page } from "./fixtures";

const PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";

/** Shelves of this test only: their codes start with letters that no other test uses. */
function uniquePrefix() {
  return [...Date.now().toString().slice(-8)]
    .map((digit) => String.fromCharCode(65 + Number(digit)))
    .join("")
    .concat("X");
}

async function openShelves(page: Page) {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/");
  await page.getByTestId("login-username").fill("synthetic.librarian");
  await page.getByTestId("login-password").fill(PASSWORD);
  await page.getByTestId("login-submit").click();
  await page.getByTestId("nav-units").click();
  await expect(page.getByTestId("shelves-section")).toBeVisible();
}

async function addShelves(page: Page, codes: string[]) {
  for (const code of codes) {
    await page.getByTestId("shelf-single-code-input").fill(code);
    await page.getByTestId("shelf-single-submit").click();
    await expect(row(page, code)).toBeVisible();
  }
}

const row = (page: Page, code: string) => page.getByTestId(`shelf-row-${code}`);
const toggle = (page: Page, code: string) =>
  row(page, code).getByRole("switch", { name: `${code} rafı aktif` });
const check = (page: Page, code: string) =>
  row(page, code).getByRole("checkbox", { name: `${code} rafını seç` });
const filter = (page: Page, id: "all" | "active" | "inactive") =>
  page.getByTestId(`shelf-filter-${id}`);

async function countIn(page: Page, id: "all" | "active" | "inactive") {
  return Number(/\((\d+)\)/.exec(await filter(page, id).innerText())![1]);
}

/** Puts a new book on a shelf, then comes back to the shelves. */
async function putBookOn(page: Page, code: string) {
  await page.getByTestId("nav-catalog").click();
  await page.getByTestId("new-material-button").click();
  await page.getByTestId("material-title-input").fill(`E2E Raf Kitabı ${code}`);
  await page.getByTestId("material-author-input").fill("Sentetik Yazar");
  await page.getByTestId("create-material-submit").click();
  const select = page.getByTestId("copy-shelf-select");
  const option = select.locator("option", { hasText: code });
  await select.selectOption((await option.getAttribute("value"))!);
  await page.getByTestId("copy-asset-input").fill(`RAF-${code}`);
  await page.getByTestId("add-copy-submit").click();
  await expect(page.getByTestId("copies-table")).toContainText(`RAF-${code}`);
  await page.getByTestId("nav-units").click();
  await expect(row(page, code)).toBeVisible();
}

test.describe("Shelf management: status, selection, bulk edit and delete", () => {
  test("one click turns a shelf off, the Pasif tab brings it back", async ({ page }) => {
    const code = `${uniquePrefix()}1`;
    await openShelves(page);
    await addShelves(page, [code]);
    await expect(filter(page, "all")).toHaveAttribute("aria-pressed", "true");
    const active = await countIn(page, "active");
    const inactive = await countIn(page, "inactive");
    expect(await countIn(page, "all")).toBe(active + inactive);

    await toggle(page, code).click();
    await expect(toggle(page, code)).not.toBeChecked();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(filter(page, "active")).toContainText(`(${active - 1})`);
    await expect(filter(page, "inactive")).toContainText(`(${inactive + 1})`);

    await filter(page, "active").click();
    await expect(row(page, code)).toHaveCount(0);
    await filter(page, "inactive").click();
    await expect(row(page, code)).toBeVisible();

    // From the keyboard; the row leaves this tab, but the focus stays in the list.
    await toggle(page, code).focus();
    await page.keyboard.press("Space");
    await expect(row(page, code)).toHaveCount(0);
    await expect(page.getByTestId("shelves-list")).toBeFocused();
    await filter(page, "active").click();
    await expect(toggle(page, code)).toBeChecked();
  });

  test("selected shelves are switched, labelled and moved together", async ({ page }) => {
    const prefix = uniquePrefix();
    const codes = [`${prefix}1`, `${prefix}2`, `${prefix}3`];
    await openShelves(page);
    await page.getByTestId("unit-name-input").fill(`E2E Depo ${prefix}`);
    await page.getByTestId("unit-create-submit").click();
    await expect(page.getByTestId("units-table")).toContainText(`E2E Depo ${prefix}`);
    await addShelves(page, codes);

    const bar = page.getByTestId("shelf-bulk-bar");
    await expect(bar).toHaveCount(0);

    // A whole row of shelves by its letters.
    await page
      .getByTestId("shelf-group-select")
      .selectOption({ label: `Ana Kütüphane: ${prefix} sırası (3)` });
    await page.getByTestId("shelf-group-add").click();
    await expect(bar).toContainText("3 raf seçili");
    for (const code of codes) await expect(check(page, code)).toBeChecked();
    // The bar stays on the screen wherever the list is scrolled.
    await page.getByTestId("shelves-section").evaluate((el) => el.scrollIntoView());
    await expect(bar).toBeInViewport({ ratio: 1 });

    await check(page, codes[2]!).uncheck();
    await expect(bar).toContainText("2 raf seçili");
    await page.getByTestId("shelf-bulk-deactivate").click();
    await expect(toggle(page, codes[0]!)).not.toBeChecked();
    await expect(toggle(page, codes[1]!)).not.toBeChecked();
    await expect(toggle(page, codes[2]!)).toBeChecked();
    await expect(page.getByTestId("shelves-feedback")).toHaveText("2 raf pasife alındı.");
    await page.getByTestId("shelf-bulk-activate").click();
    await expect(toggle(page, codes[0]!)).toBeChecked();

    await page.getByTestId("shelf-bulk-edit").click();
    const dialog = page.getByRole("dialog", { name: "Rafları Toplu Düzenle" });
    await expect(dialog.getByTestId("shelf-edit-save")).toBeDisabled();
    await dialog.getByLabel("Birim").selectOption({ label: `E2E Depo ${prefix}` });
    await dialog.getByLabel("Etiketi değiştir").check();
    await dialog.getByLabel("Yeni etiket").fill("Türk Edebiyatı");
    await dialog.getByTestId("shelf-edit-save").click();
    await expect(dialog).toHaveCount(0);
    for (const code of codes.slice(0, 2)) {
      await expect(row(page, code)).toContainText(`E2E Depo ${prefix}`);
      await expect(row(page, code)).toContainText("Türk Edebiyatı");
    }
    await expect(row(page, codes[2]!)).not.toContainText("Türk Edebiyatı");

    // A shelf whose code is taken in the target unit stays where it is, and the dialog says so.
    await page.getByTestId("shelf-bulk-clear").click();
    await expect(bar).toHaveCount(0);
    await page.getByTestId("shelf-single-code-input").fill(codes[0]!);
    await page.getByTestId("shelf-single-submit").click();
    await expect(row(page, codes[0]!)).toHaveCount(2);
    await row(page, codes[0]!)
      .filter({ hasNotText: "E2E Depo" })
      .getByRole("checkbox")
      .check();
    await page.getByTestId("shelf-bulk-edit").click();
    await dialog.getByLabel("Birim").selectOption({ label: `E2E Depo ${prefix}` });
    await dialog.getByTestId("shelf-edit-save").click();
    await expect(dialog.getByTestId("shelf-blocked-list")).toContainText(codes[0]!);
    await expect(dialog).toContainText("aynı kodda bir raf var");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });

  test("the header checkbox selects every shelf of the list shown", async ({ page }) => {
    const code = `${uniquePrefix()}1`;
    await openShelves(page);
    await addShelves(page, [code]);
    await toggle(page, code).click();
    await filter(page, "inactive").click();
    const all = page.getByRole("checkbox", { name: "Listelenen tüm rafları seç" });
    await all.check();
    await expect(page.getByTestId("shelf-bulk-bar")).toContainText(
      `${await countIn(page, "inactive")} raf seçili`,
    );
    await check(page, code).uncheck();
    expect(await all.isChecked()).toBe(false);

    // What is no longer listed is no longer selected.
    await filter(page, "active").click();
    await expect(page.getByTestId("shelf-bulk-bar")).toHaveCount(0);
  });

  test("deleting keeps shelves with books and offers to deactivate them", async ({ page }) => {
    const prefix = uniquePrefix();
    const empty = `${prefix}1`;
    const full = `${prefix}2`;
    await openShelves(page);
    await addShelves(page, [empty, full]);
    await putBookOn(page, full);

    await check(page, empty).check();
    await check(page, full).check();
    await page.getByTestId("shelf-bulk-delete").click();
    const dialog = page.getByRole("dialog", { name: "Rafları Sil" });
    // Known before anything is deleted.
    await expect(dialog.getByTestId("shelf-blocked-list")).toContainText(full);
    await expect(dialog.getByTestId("shelf-blocked-list")).not.toContainText(empty);

    await dialog.getByTestId("shelf-delete-confirm").click();
    await expect(dialog).toContainText("1 raf silindi");
    await expect(dialog.getByTestId("shelf-blocked-list")).toContainText(
      `${full}: rafta 1 nüsha var`,
    );
    await expect(row(page, empty)).toHaveCount(0);
    await expect(toggle(page, full)).toBeChecked();

    await dialog.getByTestId("shelf-blocked-deactivate").click();
    await expect(dialog).toHaveCount(0);
    await expect(toggle(page, full)).not.toBeChecked();
    await expect(row(page, full)).toContainText("1");

    // The book is still on its shelf, and its own page says that the shelf is off.
    await page.getByTestId("nav-catalog").click();
    await page.getByTestId("barcode-input").fill(`RAF-${full}`);
    await page.getByTestId("barcode-submit").click();
    await page.getByRole("button", { name: "Materyale Git" }).click();
    await expect(
      page.getByLabel(`RAF-${full} raf konumu`).locator("option:checked"),
    ).toHaveText(`${full} (pasif)`);
  });

  test("an empty shelf is deleted, and the list keeps the focus", async ({ page }) => {
    const code = `${uniquePrefix()}1`;
    await openShelves(page);
    await addShelves(page, [code]);
    await check(page, code).check();
    await page.getByTestId("shelf-bulk-delete").click();
    await page.getByTestId("shelf-delete-confirm").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(row(page, code)).toHaveCount(0);
    await expect(page.getByTestId("shelves-feedback")).toHaveText("1 raf silindi.");
    await expect(page.getByTestId("shelves-list")).toBeFocused();
  });

  test("a failed toggle says so and leaves the switch as it was", async ({ page }) => {
    const code = `${uniquePrefix()}1`;
    await openShelves(page);
    await addShelves(page, [code]);
    await page.route("**/inventory/shelves/*", (route) =>
      route.request().method() === "PATCH"
        ? route.fulfill({ status: 500, json: {} })
        : route.continue(),
    );
    await toggle(page, code).click();
    await expect(page.getByTestId("shelves-section").getByRole("alert")).toBeVisible();
    await expect(toggle(page, code)).toBeChecked();
  });

  test("nothing overflows on a phone while shelves are selected", async ({ page }) => {
    const code = `${uniquePrefix()}1`;
    await openShelves(page);
    await addShelves(page, [code]);
    await check(page, code).check();
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.getByTestId("shelf-bulk-bar")).toBeInViewport({ ratio: 1 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      ),
    ).toBe(false);
  });
});
