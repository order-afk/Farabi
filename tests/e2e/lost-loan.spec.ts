import { expect, test, type Locator, type Page } from "./fixtures";

const PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";
const NOTE = "Öğrenci kitabı serviste unuttuğunu söyledi.";

async function login(page: Page, username: string) {
  await page.goto("/");
  await page.getByTestId("login-username").fill(username);
  await page.getByTestId("login-password").fill(PASSWORD);
  await page.getByTestId("login-submit").click();
  await expect(page.getByTestId("login-submit")).toHaveCount(0);
}

/** Creates a title with one copy, lends it to SYN-0901 and returns its row on the loans page. */
async function lendNewCopy(page: Page, title: string, assetCode: string) {
  await page.getByTestId("nav-catalog").click();
  await page.getByTestId("new-material-button").click();
  await page.getByTestId("material-title-input").fill(title);
  await page.getByTestId("material-author-input").fill("Sentetik Yazar");
  await page.getByTestId("create-material-submit").click();
  await page.getByTestId("copy-asset-input").fill(assetCode);
  await page.getByTestId("add-copy-submit").click();
  await expect(page.getByTestId("copies-table")).toContainText(assetCode);

  await lend(page, assetCode);
  return showLoan(page, assetCode);
}

async function lend(page: Page, assetCode: string) {
  await page.getByTestId("nav-circulation").click();
  await page.getByTestId("desk-student-input").fill("SYN-0901");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("desk-selected-student")).toBeVisible();
  await page.keyboard.type(assetCode);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("desk-feedback")).toContainText("Ödünç verildi");
}

async function closeAsLost(page: Page, loanRow: Locator) {
  await loanRow.getByTestId("loan-lost-button").click();
  await page.getByTestId("lost-loan-confirm").click();
  await expect(page.getByTestId("loans-feedback")).toContainText("kayıp olarak kapatıldı");
}

/** Opens the title from its asset code, as a librarian does with the found book in hand. */
async function openCopy(page: Page, assetCode: string) {
  await page.getByTestId("nav-catalog").click();
  await page.getByTestId("barcode-input").fill(assetCode);
  await page.getByTestId("barcode-submit").click();
  await page.getByRole("button", { name: "Materyale Git" }).click();
  return page.getByTestId("copies-table").getByRole("row").filter({ hasText: assetCode });
}

async function showLoan(page: Page, assetCode: string) {
  await page.getByTestId("nav-loans").click();
  await page.getByTestId("loans-search").fill(assetCode);
  await page.getByTestId("loans-search-submit").click();
  // Until the answer arrives, other open loans are listed too: always work on this row.
  const row = page
    .getByTestId("loans-table")
    .getByRole("row")
    .filter({ hasText: assetCode });
  await expect(row).toBeVisible();
  return row;
}

test("librarian closes a loan as lost after confirming; the student sees it", async ({
  page,
}) => {
  const runId = String(Date.now()).slice(-6);
  const title = `E2E Kayıp ${runId}`;
  const assetCode = `LOST-${runId}`;
  await login(page, "synthetic.librarian");
  const loanRow = await lendNewCopy(page, title, assetCode);

  const table = page.getByTestId("loans-table");
  const dialog = page.getByRole("dialog", { name: "Ödüncü Kayıp Olarak Kapat" });
  const open = loanRow.getByTestId("loan-lost-button");

  // Changing one's mind changes nothing.
  await open.click();
  await expect(dialog).toContainText(title);
  await expect(dialog).toContainText(assetCode);
  await expect(dialog).toContainText("SYN-0901");
  await dialog.getByRole("button", { name: "Vazgeç" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(loanRow).toContainText("Aktif");

  // A refused note is explained inside the dialog and can be corrected.
  await open.click();
  await page.getByTestId("lost-loan-note").fill("Velisi: 0555 555 55 55");
  await page.getByTestId("lost-loan-confirm").click();
  await expect(dialog.getByRole("alert")).toContainText("telefon numarası");
  await page.getByTestId("lost-loan-note").fill(NOTE);
  await page.getByTestId("lost-loan-confirm").click();

  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("loans-feedback")).toContainText(
    `${title} (${assetCode}) kayıp olarak kapatıldı`,
  );
  await expect(page.getByTestId("loans-search")).toBeFocused();
  await expect(table).not.toContainText(assetCode);

  await page.getByTestId("loans-filter-returned").click();
  await expect(table).not.toContainText(assetCode);
  await page.getByTestId("loans-filter-lost").click();
  await expect(loanRow).toContainText("Kayıp:");
  await expect(open).toHaveCount(0);
  await expect(loanRow.getByTestId("loan-return-button")).toHaveCount(0);

  await page.getByTestId("logout-button").click();
  await login(page, "synthetic.student");
  await page.getByTestId("nav-my-loans").click();
  const loan = page
    .getByTestId("student-loans-list")
    .getByRole("listitem")
    .filter({ hasText: assetCode });
  await expect(loan.getByTestId("student-loan-status-badge")).toHaveText("Kayıp");
  await expect(loan.getByTestId("student-renew-button")).toHaveCount(0);
  await expect(loan).not.toContainText("İade:");
});

test("a loan that somebody else closed first is reported, not closed twice", async ({
  page,
}) => {
  const runId = String(Date.now()).slice(-6);
  const assetCode = `LOSB-${runId}`;
  await login(page, "synthetic.librarian");
  const loanRow = await lendNewCopy(page, `E2E Kayıp Yarış ${runId}`, assetCode);
  await loanRow.getByTestId("loan-lost-button").click();

  // The book comes back at another desk while the dialog is open.
  const colleague = await page.context().browser()!.newContext();
  const other = await colleague.newPage();
  await login(other, "synthetic.librarian");
  const otherLoanRow = await showLoan(other, assetCode);
  await otherLoanRow.getByTestId("loan-return-button").click();
  await expect(other.getByTestId("loans-feedback")).toContainText("iade alındı");
  await colleague.close();

  await page.getByTestId("lost-loan-confirm").click();
  const dialog = page.getByRole("dialog", { name: "Ödüncü Kayıp Olarak Kapat" });
  await expect(dialog.getByRole("alert")).toContainText("daha önce kapatılmış");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("loans-table")).not.toContainText(assetCode);
  await page.getByTestId("loans-filter-returned").click();
  await expect(page.getByTestId("loans-table")).toContainText(assetCode);
});

test("a lost book that turns up is kept for the student waiting for it", async ({
  page,
}) => {
  const runId = String(Date.now()).slice(-6);
  const title = `E2E Bulunan ${runId}`;
  const assetCode = `FND-${runId}`;
  await login(page, "synthetic.librarian");
  await closeAsLost(page, await lendNewCopy(page, title, assetCode));
  await page.getByTestId("logout-button").click();

  await login(page, "synthetic.student");
  await page.getByTestId("nav-browse").click();
  await page.getByTestId("catalog-search").fill(title);
  await page.getByTestId("catalog-search-submit").click();
  await expect(page.getByTestId("catalog-table")).toContainText(title);
  await page.getByTestId("material-detail-button").first().click();
  await page.getByTestId("student-reserve-button").click();
  await expect(page.getByTestId("material-action-success")).toContainText("Sıra: #1");
  await expect(page.getByTestId("copy-found-button")).toHaveCount(0);
  await page.getByTestId("logout-button").click();

  await login(page, "synthetic.librarian");
  const row = await openCopy(page, assetCode);
  await expect(row).toContainText("Kayıp");
  await row.getByTestId("copy-found-button").click();

  const result = page.getByTestId("material-action-success");
  await expect(result).toContainText(
    `${assetCode} bulundu ve sıradaki öğrenci için ayrıldı`,
  );
  await expect(result).toBeFocused();
  await expect(row).toContainText("Rezerve");
  await expect(page.getByTestId("copy-found-button")).toHaveCount(0);

  // Leaves nothing reserved for the other specs.
  await page.getByTestId("nav-reservations").click();
  await page.getByTestId("reservations-filter-ready").click();
  await page
    .getByTestId("reservations-table")
    .getByRole("row")
    .filter({ hasText: assetCode })
    .getByTestId("reservation-cancel-button")
    .click();
});

test("a found book that a colleague has already lent again is left alone", async ({
  page,
}) => {
  const runId = String(Date.now()).slice(-6);
  const assetCode = `FNB-${runId}`;
  await login(page, "synthetic.librarian");
  await closeAsLost(
    page,
    await lendNewCopy(page, `E2E Bulunan Yarış ${runId}`, assetCode),
  );
  const row = await openCopy(page, assetCode);
  await expect(row).toContainText("Kayıp");

  const colleague = await page.context().browser()!.newContext();
  const other = await colleague.newPage();
  await login(other, "synthetic.librarian");
  const otherRow = await openCopy(other, assetCode);
  await otherRow.getByTestId("copy-found-button").click();
  await expect(other.getByTestId("material-action-success")).toContainText(
    `${assetCode} bulundu ve kayıp durumundan çıkarıldı`,
  );
  await expect(otherRow).toContainText("Müsait");
  await lend(other, assetCode);

  await row.getByTestId("copy-found-button").click();
  await expect(page.getByRole("alert")).toContainText("Ödünçte veya rezerve");
  await expect(row).toContainText("Ödünçte");
  await expect(page.getByTestId("copy-found-button")).toHaveCount(0);

  const otherLoanRow = await showLoan(other, assetCode);
  await otherLoanRow.getByTestId("loan-return-button").click();
  await expect(other.getByTestId("loans-feedback")).toContainText("iade alındı");
  await colleague.close();
});

test("a slow answer to an earlier list does not replace the search result", async ({
  page,
}) => {
  const runId = String(Date.now()).slice(-6);
  const assetCode = `SLOW-${runId}`;
  await login(page, "synthetic.librarian");
  await lendNewCopy(page, `E2E Yavaş Liste ${runId}`, assetCode);
  await page.getByTestId("nav-catalog").click();

  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const isFirstList = (url: string) =>
    url.includes("/circulation/loans?") && !url.includes("q=");
  await page.route(
    (url) => isFirstList(url.href),
    async (route) => {
      await held;
      await route.continue();
    },
  );
  await page.getByTestId("nav-loans").click();
  await page.getByTestId("loans-search").fill(`YOK-${runId}`);
  await page.getByTestId("loans-search-submit").click();
  const empty = page.getByText("Seçili filtreye uygun ödünç kaydı bulunamadı.");
  await expect(empty).toBeVisible();

  const late = page.waitForResponse((res) => isFirstList(res.url()));
  release();
  await (await late).finished();
  // Gives the page the time to show the late list, if it would.
  await page.waitForTimeout(300);
  await expect(empty).toBeVisible();

  const loanRow = await showLoan(page, assetCode);
  await loanRow.getByTestId("loan-return-button").click();
  await expect(page.getByTestId("loans-feedback")).toContainText("iade alındı");
});
