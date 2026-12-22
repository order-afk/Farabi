import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";

const SYNTHETIC_DEV_PASSWORD =
  process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";
const SYNTHETIC_STUDENT_CARD_GAMA = "frb_card_synthetic_pilot_card_0003_gama";
const VALID_ISBN = "9789750719387";
const SLOW_API_MS = 1_500;

interface DeskFixture {
  /** Digits only, like a real school number. */
  schoolNumber: string;
  /** Copies of two different titles, with the school's own asset code style. */
  assets: [string, string];
  conditionOf(assetNumber: string): Promise<string>;
  isOnLoan(assetNumber: string): Promise<boolean>;
  lend(assetNumber: string): Promise<void>;
}

async function createDeskFixture(
  request: APIRequestContext,
): Promise<DeskFixture> {
  const runId = String(Date.now()).slice(-7);
  const login = await request.post("/api/v1/auth/login", {
    data: { username: "synthetic.librarian", password: SYNTHETIC_DEV_PASSWORD },
  });
  const { accessToken } = (await login.json()) as { accessToken: string };
  const headers = { authorization: `Bearer ${accessToken}` };

  const studentRes = await request.post("/api/v1/students", {
    headers,
    data: {
      schoolNumber: runId,
      fullName: "Sentetik MasaDeneme",
      grade: "9",
      section: "A",
    },
  });
  expect(studentRes.status()).toBe(201);

  const unitsRes = await request.get("/api/v1/units", { headers });
  const units = (await unitsRes.json()) as { items: Array<{ id: string }> };
  const assets: [string, string] = [`DSK-${runId}-A`, `DSK-${runId}-B`];
  for (const assetNumber of assets) {
    // One title each: a student may not borrow the same title twice.
    const materialRes = await request.post("/api/v1/materials", {
      headers,
      data: {
        title: `E2E Masa ${assetNumber}`,
        author: "Sentetik Yazar",
        materialType: "book",
      },
    });
    const material = (await materialRes.json()) as { schoolMaterialId: string };
    const copyRes = await request.post("/api/v1/copies", {
      headers,
      data: {
        schoolMaterialId: material.schoolMaterialId,
        unitId: units.items[0]!.id,
        assetNumber,
      },
    });
    expect(copyRes.status()).toBe(201);
  }

  const lookupCopy = async (code: string) => {
    const res = await request.post("/api/v1/barcode/lookup", {
      headers,
      data: { code },
    });
    expect(res.status()).toBe(200);
    const body = (await res.json()) as {
      copy: { condition: string; loanStatus: string };
    };
    return body.copy;
  };

  return {
    schoolNumber: runId,
    assets,
    conditionOf: async (assetNumber) =>
      (await lookupCopy(assetNumber)).condition,
    isOnLoan: async (assetNumber) =>
      (await lookupCopy(assetNumber)).loanStatus === "loaned",
    lend: async (assetNumber) => {
      const res = await request.post("/api/v1/circulation/checkout", {
        headers,
        data: { schoolNumber: runId, assetNumber },
      });
      expect(res.status()).toBe(201);
    },
  };
}

async function openDesk(page: Page) {
  await page.goto("/");
  await page.getByTestId("login-username").fill("synthetic.librarian");
  await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
  await page.getByTestId("login-submit").click();
  await page.getByTestId("nav-circulation").click();
  await expect(page.getByTestId("desk-mode-checkout")).toBeVisible();
}

/** A USB scanner types into whatever has focus, then presses Enter. */
async function scan(page: Page, code: string) {
  await page.keyboard.type(code, { delay: 5 });
  await page.keyboard.press("Enter");
}

async function delayApi(page: Page, url: string) {
  await page.route(url, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, SLOW_API_MS));
    await route.continue();
  });
}

test.describe("FARABİ desk keyboard and scanner handoff E2E", () => {
  test("school number, Enter, book scan completes checkouts without the mouse", async ({
    page,
    request,
  }) => {
    const desk = await createDeskFixture(request);
    await openDesk(page);
    const feedback = page.getByTestId("desk-feedback");
    const selected = page.getByTestId("desk-selected-student");

    await page.getByTestId("desk-student-input").focus();
    await scan(page, desk.schoolNumber);
    await expect(selected).toContainText(desk.schoolNumber);
    await expect(page.getByTestId("desk-copy-input")).toBeFocused();
    await scan(page, desk.assets[0]);
    await expect(feedback).toContainText("Ödünç verildi");
    await expect(feedback).toContainText(desk.assets[0]);

    // The next book needs no extra step either.
    await scan(page, desk.assets[1]);
    await expect(feedback).toContainText(desk.assets[1]);
    expect(await desk.isOnLoan(desk.assets[1])).toBe(true);

    // Next student: a card scanned where the cursor already is.
    await scan(page, SYNTHETIC_STUDENT_CARD_GAMA);
    await expect(selected).toContainText("SYN-1103");

    // Next student by number: Esc goes back to the first step.
    await page.keyboard.press("Escape");
    await expect(selected).toHaveCount(0);
    await scan(page, desk.schoolNumber);
    await expect(selected).toContainText(desk.schoolNumber);
  });

  test("book barcodes in the student field are refused with a hint", async ({
    page,
    request,
  }) => {
    const desk = await createDeskFixture(request);
    await openDesk(page);
    const studentInput = page.getByTestId("desk-student-input");

    // An FRB code, an ISBN and an existing copy whose code follows the school's own style.
    for (const code of ["FRB-2026-000142", VALID_ISBN, desk.assets[0]]) {
      await studentInput.focus();
      await scan(page, code);
      await expect(page.getByTestId("desk-feedback")).toContainText(
        "kitap barkodu",
      );
      await expect(page.getByTestId("desk-selected-student")).toHaveCount(0);
      // Left in the field, it would be glued to the next scan.
      await expect(studentInput).toHaveValue("");
      await expect(studentInput).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("desk-feedback")).toHaveCount(0);
    }

    // A school number with letters is still a school number.
    await scan(page, "SYN-1103");
    await expect(page.getByTestId("desk-selected-student")).toContainText(
      "SYN-1103",
    );
    await expect(page.getByTestId("desk-copy-input")).toBeFocused();
  });
});

test.describe("FARABİ desk return condition E2E", () => {
  test("a damaged return does not mark the next book as damaged", async ({
    page,
    request,
  }) => {
    const desk = await createDeskFixture(request);
    const [bookA, bookB] = desk.assets;
    await desk.lend(bookA);
    await desk.lend(bookB);
    await openDesk(page);
    await page.getByTestId("desk-mode-return").click();
    const condition = page.getByTestId("desk-return-condition");
    const feedback = page.getByTestId("desk-feedback");

    // Choosing leaves the cursor on the list; the scan right after it must still count.
    await condition.focus();
    await condition.selectOption("damaged");

    // A refused scan is not a completed return, so the choice stays.
    await scan(page, "DSK-YOK-1");
    await expect(feedback).toHaveAttribute("role", "alert");
    await expect(condition).toHaveValue("damaged");

    await scan(page, bookA);
    await expect(feedback).toContainText(bookA);
    await expect(feedback).toContainText("Hasarlı");
    await expect(condition).toHaveValue("good");

    await scan(page, bookB);
    await expect(feedback).toContainText(bookB);
    await expect(feedback).toContainText("Kondisyon: İyi");

    expect(await desk.conditionOf(bookA)).toBe("damaged");
    expect(await desk.conditionOf(bookB)).toBe("good");
  });
});

test.describe("FARABİ desk scans during a slow request E2E", () => {
  for (const focus of ["in the book field", "outside every field"] as const) {
    test(`a scan during a slow return is refused loudly, cursor ${focus}`, async ({
      page,
      request,
    }) => {
      const desk = await createDeskFixture(request);
      const [bookA, bookB] = desk.assets;
      await desk.lend(bookA);
      await desk.lend(bookB);
      await openDesk(page);
      await page.getByTestId("desk-mode-return").click();
      if (focus === "in the book field") {
        await page.getByTestId("desk-copy-input").focus();
      }
      const missed = page.getByTestId("desk-missed-scans");
      const feedback = page.getByTestId("desk-feedback");

      await delayApi(page, "**/api/v1/circulation/return");
      await scan(page, bookA);
      await scan(page, bookB);

      // Said at once, while the first request is still open.
      await expect(missed).toContainText(bookB, { timeout: SLOW_API_MS / 2 });
      await expect(missed).toHaveAttribute("role", "alert");
      await expect(feedback).toHaveCount(0);

      // The first book's success does not hide it.
      await expect(feedback).toContainText(bookA);
      await expect(missed).toContainText(bookB);
      expect(await desk.isOnLoan(bookA)).toBe(false);
      expect(await desk.isOnLoan(bookB)).toBe(true);

      // Scanning it again finishes the job and removes the warning.
      await scan(page, bookB);
      await expect(feedback).toContainText(bookB);
      await expect(missed).toHaveCount(0);
      expect(await desk.isOnLoan(bookB)).toBe(false);
    });
  }

  test("an answer arriving mid-scan cuts off neither the next code nor its condition", async ({
    page,
    request,
  }) => {
    const desk = await createDeskFixture(request);
    const [bookA, bookB] = desk.assets;
    await desk.lend(bookA);
    await desk.lend(bookB);
    await openDesk(page);
    await page.getByTestId("desk-mode-return").click();
    await page.getByTestId("desk-copy-input").focus();

    await delayApi(page, "**/api/v1/circulation/return");
    await scan(page, bookA);
    await page.getByTestId("desk-return-condition").selectOption("damaged");
    await page.keyboard.type(bookB.slice(0, 5));
    await expect(page.getByTestId("desk-feedback")).toContainText(bookA);
    await scan(page, bookB.slice(5));
    await expect(page.getByTestId("desk-feedback")).toContainText(bookB);

    expect(await desk.conditionOf(bookA)).toBe("good");
    expect(await desk.conditionOf(bookB)).toBe("damaged");
  });

  test("a book scanned before the student card is resolved goes to nobody", async ({
    page,
    request,
  }) => {
    const desk = await createDeskFixture(request);
    await openDesk(page);
    await page.getByTestId("desk-student-input").focus();
    await scan(page, desk.schoolNumber);

    await delayApi(page, "**/api/v1/barcode/lookup");
    await scan(page, SYNTHETIC_STUDENT_CARD_GAMA);
    await scan(page, desk.assets[0]);
    await expect(page.getByTestId("desk-missed-scans")).toContainText(
      desk.assets[0],
    );
    await expect(page.getByTestId("desk-selected-student")).toContainText(
      "SYN-1103",
    );
    expect(await desk.isOnLoan(desk.assets[0])).toBe(false);

    await page.getByTestId("desk-missed-dismiss").click();
    await expect(page.getByTestId("desk-missed-scans")).toHaveCount(0);
  });
});
