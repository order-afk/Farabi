import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";

const SYNTHETIC_DEV_PASSWORD =
  process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";
const SYNTHETIC_STUDENT_CARD_BETA = "frb_card_synthetic_pilot_card_0002_beta";
const SYNTHETIC_STUDENT_CARD_GAMA = "frb_card_synthetic_pilot_card_0003_gama";

/** Creates one loanable copy, plus a waiting reservation for the "gama" student, as the librarian. */
async function createReservedMaterial(
  request: APIRequestContext,
  title: string,
  assetNumber: string,
) {
  const login = await request.post("/api/v1/auth/login", {
    data: { username: "synthetic.librarian", password: SYNTHETIC_DEV_PASSWORD },
  });
  const { accessToken } = (await login.json()) as { accessToken: string };
  const headers = { authorization: `Bearer ${accessToken}` };

  const unitsRes = await request.get("/api/v1/units", { headers });
  const units = (await unitsRes.json()) as { items: Array<{ id: string }> };
  const materialRes = await request.post("/api/v1/materials", {
    headers,
    data: { title, author: "Sentetik Yazar", materialType: "book" },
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

  return async function reserveForGama() {
    const cardRes = await request.post("/api/v1/barcode/lookup", {
      headers,
      data: { code: SYNTHETIC_STUDENT_CARD_GAMA },
    });
    const card = (await cardRes.json()) as { student: { id: string } };
    const res = await request.post("/api/v1/reservations", {
      headers,
      data: {
        schoolMaterialId: material.schoolMaterialId,
        studentId: card.student.id,
      },
    });
    expect(res.status()).toBe(201);
  };
}

async function loginAsAssistant(page: Page) {
  await page.goto("/");
  await page.getByTestId("login-username").fill("synthetic.student.assistant");
  await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
  await page.getByTestId("login-submit").click();
  await expect(page.getByTestId("shell-role-badge")).toHaveText(
    "Görevli Öğrenci",
  );
}

test.describe("FARABİ student assistant least privilege E2E", () => {
  test("assistant sees only the desk and barcode scan, and never triggers a forbidden request", async ({
    page,
    request,
  }) => {
    const runId = String(Date.now()).slice(-6);
    const title = `E2E Nöbet ${runId}`;
    const assetNumber = `AST-${runId}`;
    const reserveForGama = await createReservedMaterial(
      request,
      title,
      assetNumber,
    );

    const refused: string[] = [];
    page.on("response", (res) => {
      if (res.status() === 403) refused.push(res.url());
    });

    await loginAsAssistant(page);

    // 1. Navigation holds only the two permitted screens
    const navIds = await page
      .getByTestId("nav-librarian-mode")
      .getByRole("button")
      .evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-testid")));
    expect(navIds).toEqual(["nav-circulation", "nav-scan"]);

    // 2. Barcode scan works, without a link to the forbidden detail page
    await page.getByTestId("nav-scan").click();
    await page.getByTestId("barcode-input").fill(assetNumber);
    await page.getByTestId("barcode-submit").click();
    await expect(page.getByTestId("barcode-result")).toContainText(title);
    await expect(
      page.getByRole("button", { name: "Materyale Git" }),
    ).toHaveCount(0);

    await page.getByTestId("barcode-input").fill(SYNTHETIC_STUDENT_CARD_BETA);
    await page.getByTestId("barcode-submit").click();
    await expect(page.getByTestId("barcode-result")).toContainText("SYN-1002");
    await expect(page.getByTestId("barcode-result")).not.toContainText("Sınıf");

    // 3. Checkout works
    await page.getByTestId("nav-circulation").click();
    await page
      .getByTestId("desk-student-input")
      .fill(SYNTHETIC_STUDENT_CARD_BETA);
    await page.getByTestId("desk-select-student-submit").click();
    await expect(page.getByTestId("desk-selected-student")).toContainText(
      "SYN-1002",
    );
    await page.getByTestId("desk-copy-input").fill(assetNumber);
    await page.getByTestId("desk-checkout-submit").click();
    await expect(page.getByTestId("desk-feedback")).toContainText(
      "Ödünç verildi",
    );

    // 4. Return works, and says to set the book aside without naming the next student
    await reserveForGama();
    await page.getByTestId("desk-mode-return").click();
    await page.getByTestId("desk-copy-input").fill(assetNumber);
    await page.getByTestId("desk-return-submit").click();
    await expect(page.getByTestId("desk-feedback")).toContainText(
      "ayırma rafına koyun",
    );
    await expect(page.locator("body")).not.toContainText("DenemeGama");
    await expect(page.locator("body")).not.toContainText("SYN-1103");

    expect(refused).toEqual([]);
  });
});
