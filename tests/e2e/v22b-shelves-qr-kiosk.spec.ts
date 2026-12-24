import { expect, test, type Page } from "./fixtures";

const SYNTHETIC_ADMIN_USERNAME = "synthetic.school.admin";
const SYNTHETIC_DEV_PASSWORD =
  process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";
const SCHOOL_CODE = "DZC-FARABI-AL";

async function loginAsAdmin(page: Page) {
  await page.context().clearCookies();
  await page.goto("/");
  await page.getByTestId("login-username").fill(SYNTHETIC_ADMIN_USERNAME);
  await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
  await page.getByTestId("login-submit").click();
  await expect(page.getByTestId("nav-librarian-mode")).toBeVisible();
}

test.describe("FARABİ v2.2-b: Physical Shelves, QR Sticker PDF & Break-Time Kiosk E2E", () => {
  test("batch grid A1..B2, assign copy to B2, download A4 QR PDF, login-free kiosk, kill-switch & zero overflow", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await loginAsAdmin(page);

    // 1. Units -> Generate batch shelves A1..B2 -> Download A4 QR Sticker PDF
    await page.getByTestId("nav-units").click();
    await expect(page.getByTestId("shelves-section")).toBeVisible();
    await page.getByTestId("shelf-start-row-select").selectOption("A");
    await page.getByTestId("shelf-end-row-select").selectOption("B");
    await page.getByTestId("shelf-start-col-input").fill("1");
    await page.getByTestId("shelf-end-col-input").fill("2");
    await page.getByTestId("shelf-batch-submit").click();
    await expect(page.getByTestId("shelves-table")).toContainText("B2");

    const pdfDownloadPromise = page.waitForEvent("download");
    await page.getByTestId("shelf-stickers-pdf-btn").click();
    const pdfDownload = await pdfDownloadPromise;
    expect(pdfDownload.suggestedFilename()).toMatch(
      /^raf-qr-etiketleri-\d{4}-\d{2}-\d{2}\.pdf$/,
    );

    // 2. Open first catalog material -> add copy assigned to shelf B2
    await page.getByTestId("nav-catalog").click();
    const firstDetailBtn = page.getByTestId("material-detail-button").first();
    await expect(firstDetailBtn).toBeVisible();
    await firstDetailBtn.click();
    await expect(page.getByTestId("material-detail-title")).toBeVisible();
    const materialTitle = (
      await page.getByTestId("material-detail-title").innerText()
    ).trim();

    const shelfSelect = page.getByTestId("copy-shelf-select");
    await expect(shelfSelect).toBeVisible();
    const b2Value = await shelfSelect
      .locator("option", { hasText: "B2" })
      .first()
      .getAttribute("value");
    expect(b2Value).toBeTruthy();
    await shelfSelect.selectOption(b2Value!);

    const assetCode = `SHF-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 1000)}`;
    await page.getByTestId("copy-asset-input").fill(assetCode);
    await page.getByTestId("add-copy-submit").click();
    await expect(
      page.getByTestId("copy-shelf-badge").filter({ hasText: "B2" }).first(),
    ).toBeVisible();

    // 3. Verify Login-Free Kiosk directly via ?kiosk=SCHOOL_CODE&shelf=B2
    await page.goto(`/?kiosk=${SCHOOL_CODE}&shelf=B2`);
    await expect(page.getByTestId("kiosk-page")).toBeVisible();
    await expect(page.getByTestId("kiosk-result-card").first()).toBeVisible();
    await expect(page.getByTestId("kiosk-page")).toContainText(materialTitle);
    await expect(
      page.getByTestId("kiosk-shelf-badge").filter({ hasText: "B2" }).first(),
    ).toBeVisible();

    // Zero horizontal overflow checks at 1366x768 & 375x812 in paper & amoled
    try {
      for (const theme of ["paper", "amoled"] as const) {
        await page.evaluate((t) => {
          document.documentElement.dataset.theme = t;
        }, theme);
        for (const vp of [
          { width: 1366, height: 768 },
          { width: 375, height: 812 },
        ]) {
          await page.setViewportSize(vp);
          await expect(page.getByTestId("kiosk-page")).toBeVisible();
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth > window.innerWidth,
          );
          expect(overflow, `kiosk overflow (${theme} ${vp.width}x${vp.height})`).toBe(
            false,
          );
        }
      }
    } finally {
      await page.evaluate(() => {
        document.documentElement.dataset.theme = "paper";
      });
    }

    // 4. Test admin kiosk kill-switch (restore ON inside try...finally)
    await page.setViewportSize({ width: 1366, height: 768 });
    // Opening the kiosk ended the admin session.
    await loginAsAdmin(page);
    await page.getByTestId("nav-ops").click();
    const kioskCheckbox = page.getByTestId("policy-kiosk-enabled-checkbox");
    await expect(kioskCheckbox).toBeVisible();
    try {
      await kioskCheckbox.uncheck();
      await page.getByTestId("policy-save-btn").click();
      await expect(page.getByTestId("ops-settings-page")).toContainText(
        "Kütüphane dolaşım politikası güncellendi.",
      );

      await page.goto(`/?kiosk=${SCHOOL_CODE}`);
      await expect(page.getByTestId("kiosk-disabled-notice")).toBeVisible();
    } finally {
      await page.evaluate(() => {
        document.documentElement.dataset.theme = "paper";
      });
      await page.setViewportSize({ width: 1366, height: 768 });
      // Opening the kiosk ended the admin session.
      await loginAsAdmin(page);
      await page.getByTestId("nav-ops").click();
      const cb = page.getByTestId("policy-kiosk-enabled-checkbox");
      // Until the saved policy has loaded, the box is disabled and shows the default.
      await expect(cb).toBeEnabled();
      if (!(await cb.isChecked())) {
        await cb.check();
        await page.getByTestId("policy-save-btn").click();
        await expect(page.getByTestId("ops-settings-page")).toContainText(
          "Kütüphane dolaşım politikası güncellendi.",
        );
      }
    }
  });

  test("shelf QR keeps the books on the shelf apart from its lent-out books, without borrower data", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1366, height: 768 });
    const runId = Date.now().toString().slice(-7);
    const onShelf = `E2E Raf Mevcut ${runId}`;
    const lentOut = `E2E Raf Odunc ${runId}`;
    const lentAsset = `RAFO-${runId}`;

    await loginAsAdmin(page);
    await page.getByTestId("nav-units").click();
    await page.getByTestId("shelf-start-row-select").selectOption("B");
    await page.getByTestId("shelf-end-row-select").selectOption("B");
    await page.getByTestId("shelf-start-col-input").fill("2");
    await page.getByTestId("shelf-end-col-input").fill("2");
    await page.getByTestId("shelf-batch-submit").click();
    await expect(page.getByTestId("shelves-table")).toContainText("B2");

    for (const [title, asset] of [
      [onShelf, `RAFM-${runId}`],
      [lentOut, lentAsset],
    ] as const) {
      await page.getByTestId("nav-catalog").click();
      await page.getByTestId("new-material-button").click();
      await page.getByTestId("material-title-input").fill(title);
      await page.getByTestId("material-author-input").fill("Sentetik Yazar");
      await page.getByTestId("create-material-submit").click();
      const shelfSelect = page.getByTestId("copy-shelf-select");
      const b2 = await shelfSelect
        .locator("option", { hasText: "B2" })
        .first()
        .getAttribute("value");
      await shelfSelect.selectOption(b2!);
      await page.getByTestId("copy-asset-input").fill(asset);
      await page.getByTestId("add-copy-submit").click();
      await expect(page.getByTestId("copies-table")).toContainText(asset);
    }

    await page.getByTestId("nav-circulation").click();
    await page.getByTestId("desk-student-input").fill("SYN-0901");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("desk-selected-student")).toBeVisible();
    await page.keyboard.type(lentAsset);
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("desk-feedback")).toContainText("Ödünç verildi");
    const dueDate = /\d{2}\.\d{2}\.\d{4}/.exec(
      await page.getByTestId("desk-feedback").innerText(),
    )![0];

    try {
      const answer = page.waitForResponse(/\/kiosk\/[^/]+\/search\?.*shelf=B2/);
      await page.goto(`/?kiosk=${SCHOOL_CODE}&shelf=B2`);
      const payload = await (await answer).text();

      const available = page.getByTestId("kiosk-shelf-available");
      const onLoan = page.getByTestId("kiosk-shelf-on-loan");
      await expect(
        available.getByRole("heading", { name: "Şu An Bu Rafta (Mevcut)" }),
      ).toBeVisible();
      await expect(
        onLoan.getByRole("heading", {
          name: "Bu Rafın Ödünçteki Kitapları (Ödünçte)",
        }),
      ).toBeVisible();

      await expect(available).toContainText(onShelf);
      await expect(available).not.toContainText(lentOut);
      await expect(available).not.toContainText("Tahmini dönüş");
      await expect(onLoan).not.toContainText(onShelf);
      const lentCard = onLoan
        .getByTestId("kiosk-result-card")
        .filter({ hasText: lentOut });
      await expect(lentCard).toContainText(`Tahmini dönüş: ${dueDate}`);
      await expect(lentCard.getByTestId("kiosk-shelf-badge")).toHaveText("B2");
      for (const section of [available, onLoan]) {
        const cards = await section.getByTestId("kiosk-result-card").count();
        await expect(section.getByTestId("kiosk-shelf-count")).toHaveText(
          `${cards} kitap`,
        );
      }
      const top = async (section: typeof available) =>
        (await section.boundingBox())!.y;
      expect(await top(onLoan)).toBeGreaterThan(await top(available));

      // The seeded borrower, by number and by either name, and the copy's own number.
      const dom = await page.content();
      for (const text of [
        "SYN-0901",
        "SentetikÖğrenciBir",
        "DenemeAlfa",
        "studentId",
        "donorNote",
        lentAsset,
      ]) {
        expect(dom).not.toContain(text);
        expect(payload).not.toContain(text);
      }

      for (const width of [1366, 375]) {
        await page.setViewportSize({ width, height: 800 });
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth > window.innerWidth,
          ),
          `overflow at ${width}px`,
        ).toBe(false);
      }

      // Either group can be empty while the other one is not.
      const search = async (text: string) => {
        await page.getByTestId("kiosk-search-input").fill(text);
        await page.getByTestId("kiosk-search-submit").click();
      };
      await search(lentOut);
      await expect(available.getByTestId("kiosk-shelf-empty")).toBeVisible();
      await expect(available.getByTestId("kiosk-shelf-count")).toHaveText("0 kitap");
      await expect(onLoan.getByTestId("kiosk-result-card")).toHaveCount(1);
      await search(onShelf);
      await expect(onLoan.getByTestId("kiosk-shelf-empty")).toBeVisible();
      await expect(available.getByTestId("kiosk-result-card")).toHaveCount(1);

      // Without a shelf the kiosk is the title search again.
      await page.getByTestId("kiosk-clear-btn").click();
      await expect(available).toHaveCount(0);
      await expect(page.getByTestId("kiosk-result-card").first()).toBeVisible();
    } finally {
      // Free the borrower's loan slot for the specs that follow.
      await page.setViewportSize({ width: 1366, height: 768 });
      await loginAsAdmin(page);
      await page.getByTestId("nav-loans").click();
      await page.getByTestId("loans-search").fill(lentAsset);
      await page.getByTestId("loans-search-submit").click();
      await page
        .getByTestId("loans-table")
        .getByRole("row")
        .filter({ hasText: lentAsset })
        .getByTestId("loan-return-button")
        .click();
      await expect(page.getByTestId("loans-feedback")).toContainText("iade alındı");
    }
  });
});
