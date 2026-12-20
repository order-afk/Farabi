import { expect, test, type Page } from "@playwright/test";

const SYNTHETIC_LIBRARIAN_USERNAME = "synthetic.librarian";
const SYNTHETIC_STUDENT_USERNAME = "synthetic.student";
const SYNTHETIC_STUDENT_CARD_ALFA = "frb_card_synthetic_pilot_card_0001_alfa";
const SYNTHETIC_STUDENT_CARD_BETA = "frb_card_synthetic_pilot_card_0002_beta";
const SYNTHETIC_DEV_PASSWORD =
  process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";

async function login(page: Page, username: string) {
  await page.goto("/");
  await page.getByTestId("login-username").fill(username);
  await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
  await page.getByTestId("login-submit").click();
}

async function blurActiveElement(page: Page) {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  });
}

async function createMaterialWithCopy(
  page: Page,
  title: string,
  assetCode: string,
) {
  await page.getByTestId("nav-catalog").click();
  await expect(page.getByTestId("catalog-table")).toBeVisible();

  await page.getByTestId("new-material-button").click();
  await page.getByTestId("material-title-input").fill(title);
  await page.getByTestId("material-author-input").fill("Sentetik Yazar");
  await page.getByTestId("create-material-submit").click();

  await expect(page.getByTestId("material-detail-title")).toHaveText(title);
  await page.getByTestId("copy-asset-input").fill(assetCode);
  await page.getByTestId("add-copy-submit").click();
  await expect(page.getByTestId("copies-table")).toContainText(assetCode);
}

test.describe("FARABİ Circulation Desk, Loans & Reservations E2E", () => {
  test("librarian performs 2-scan USB HID checkout and renewal; student sees active loan in self-service view", async ({
    page,
  }) => {
    const runId = String(Date.now()).slice(-6);
    const materialTitle = `E2E Dolaşım ${runId}`;
    const assetCode = `CIRC-${runId}`;

    // 1. Login as librarian and create a fresh material + copy
    await login(page, SYNTHETIC_LIBRARIAN_USERNAME);
    await expect(page.getByTestId("nav-librarian-mode")).toBeVisible();
    await createMaterialWithCopy(page, materialTitle, assetCode);

    // 2. Open Circulation Desk (disables global BarcodeLookupBar HID listener)
    await page.getByTestId("nav-circulation").click();
    await expect(page.getByTestId("desk-mode-checkout")).toBeVisible();

    // Verify focus is outside inputs and simulate Scan 1: Student Card USB HID burst
    await blurActiveElement(page);
    await page.keyboard.type(SYNTHETIC_STUDENT_CARD_ALFA, { delay: 15 });
    await page.keyboard.press("Enter");

    await expect(page.getByTestId("desk-selected-student")).toBeVisible();
    await expect(page.getByTestId("desk-selected-student")).toContainText(
      "SYN-0901",
    );

    // Verify BarcodeLookupBar did NOT hijack the scan burst
    await expect(page.getByTestId("barcode-result")).toHaveCount(0);

    // Scan 2: Physical copy asset code USB HID burst
    await blurActiveElement(page);
    await page.keyboard.type(assetCode, { delay: 15 });
    await page.keyboard.press("Enter");

    const feedback = page.getByTestId("desk-feedback");
    await expect(feedback).toBeVisible();
    await expect(feedback).toContainText("Ödünç verildi");
    await expect(feedback).toContainText(materialTitle);
    await expect(feedback).toContainText(assetCode);
    await expect(feedback).toContainText("Son Teslim Tarihi:");

    // 3. Open Loans table, search for the copy, and renew it
    await page.getByTestId("nav-loans").click();
    await expect(page.getByTestId("loans-table")).toBeVisible();
    await page.getByTestId("loans-search").fill(assetCode);
    await page.getByTestId("loans-search-submit").click();

    await expect(page.getByTestId("loans-table")).toContainText(assetCode);
    await page.getByTestId("loan-renew-button").first().click();

    await expect(page.getByTestId("loans-feedback")).toContainText(
      "süresi uzatıldı",
    );
    await expect(page.getByTestId("loans-table")).toContainText("Uzatma: 1");

    // 4. Logout and login as student — verify read-only self-service view
    await page.getByTestId("logout-button").click();
    await expect(page.getByTestId("login-username")).toBeVisible();

    await login(page, SYNTHETIC_STUDENT_USERNAME);
    await expect(page.getByTestId("nav-student-mode")).toBeVisible();
    await expect(page.getByTestId("nav-circulation")).toHaveCount(0);
    await expect(page.getByTestId("barcode-input")).toHaveCount(0);

    await page.getByTestId("nav-my-loans").click();
    await expect(page.getByTestId("student-loans-list")).toContainText(
      materialTitle,
    );
    await expect(page.getByTestId("student-loans-list")).toContainText(
      assetCode,
    );

    // 5. Cleanup: return the copy as librarian so repeated runs never hit the 3-loan cap
    await page.getByTestId("logout-button").click();
    await login(page, SYNTHETIC_LIBRARIAN_USERNAME);
    await page.getByTestId("nav-circulation").click();
    await page.getByTestId("desk-mode-return").click();
    await blurActiveElement(page);
    await page.keyboard.type(assetCode, { delay: 15 });
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("desk-feedback")).toContainText("İade alındı");
  });

  test("student reserves an all-loaned material and librarian 1-scan return promotes the FIFO reservation", async ({
    page,
  }) => {
    const runId = String(Date.now()).slice(-6);
    const materialTitle = `E2E Rezerve ${runId}`;
    const assetCode = `RES-${runId}`;

    // 1. Librarian creates a single-copy material and checks it out to student Beta (SYN-1002)
    await login(page, SYNTHETIC_LIBRARIAN_USERNAME);
    await expect(page.getByTestId("nav-librarian-mode")).toBeVisible();
    await createMaterialWithCopy(page, materialTitle, assetCode);

    await page.getByTestId("nav-circulation").click();
    await blurActiveElement(page);
    await page.keyboard.type(SYNTHETIC_STUDENT_CARD_BETA, { delay: 15 });
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("desk-selected-student")).toContainText(
      "SYN-1002",
    );

    await blurActiveElement(page);
    await page.keyboard.type(assetCode, { delay: 15 });
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("desk-feedback")).toContainText(
      "Ödünç verildi",
    );

    // 2. Student Alfa (synthetic.student) logs in and reserves the all-loaned material
    await page.getByTestId("logout-button").click();
    await login(page, SYNTHETIC_STUDENT_USERNAME);
    await expect(page.getByTestId("nav-student-mode")).toBeVisible();
    await page.getByTestId("nav-browse").click();

    await page.getByTestId("catalog-search").fill(materialTitle);
    await page.getByTestId("catalog-search-submit").click();
    await expect(page.getByTestId("catalog-table")).toContainText(materialTitle);
    await expect(page.getByTestId("catalog-table")).toContainText("Müsait: 0/1");

    await page.getByTestId("material-detail-button").first().click();
    await expect(page.getByTestId("material-detail-title")).toHaveText(
      materialTitle,
    );
    await page.getByTestId("student-reserve-button").click();
    await expect(page.getByTestId("material-action-success")).toContainText(
      "Sıra: #1",
    );

    // 3. Librarian switches to Return mode and performs a 1-scan USB HID return burst
    await page.getByTestId("logout-button").click();
    await login(page, SYNTHETIC_LIBRARIAN_USERNAME);
    await page.getByTestId("nav-circulation").click();
    await page.getByTestId("desk-mode-return").click();

    await blurActiveElement(page);
    await page.keyboard.type(assetCode, { delay: 15 });
    await page.keyboard.press("Enter");

    const callout = page.getByTestId("desk-promoted-reservation");
    await expect(callout).toBeVisible();
    await expect(callout).toContainText("Rezerve Edildi");
    await expect(callout).toContainText("SYN-0901");
    await expect(callout).toContainText("Son Teslim Alma Tarihi:");

    // 4. Cleanup: cancel the ready reservation from Reservations queue so SYN-1002 & DB stay clean
    await page.getByTestId("nav-reservations").click();
    await expect(page.getByTestId("reservations-table")).toContainText(
      materialTitle,
    );
    await page.getByTestId("reservations-filter-ready").click();
    await expect(page.getByTestId("reservations-table")).toContainText(
      assetCode,
    );
    await page.getByTestId("reservation-cancel-button").first().click();
  });
});
