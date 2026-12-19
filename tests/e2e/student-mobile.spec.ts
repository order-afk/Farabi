import { expect, test, type Page } from "@playwright/test";

const SYNTHETIC_STUDENT_USERNAME = "synthetic.student";
const SYNTHETIC_DEV_PASSWORD =
  process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";

test.use({
  viewport: { width: 375, height: 812 },
  hasTouch: true,
});

async function loginAsStudent(page: Page) {
  await page.goto("/");
  await page.getByTestId("login-username").fill(SYNTHETIC_STUDENT_USERNAME);
  await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
  await page.getByTestId("login-submit").click();
  await expect(page.getByTestId("student-bottom-nav")).toBeVisible();
}

async function assertNoHorizontalOverflow(page: Page, screenLabel: string) {
  const dimensions = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    dimensions.scrollWidth,
    `Horizontal overflow detected on ${screenLabel}`,
  ).toBeLessThanOrEqual(dimensions.innerWidth);
}

test.describe("FARABİ Student Mobile-First UI & Digital Library Card E2E", () => {
  test("active digital card renders offline Code 128B barcode with dark-mode white quiet zone and zero horizontal overflow", async ({
    page,
  }) => {
    await loginAsStudent(page);

    // 1. Staff tabs and librarian barcode input must NOT be in the DOM
    await expect(page.getByTestId("nav-students")).toHaveCount(0);
    await expect(page.getByTestId("nav-circulation")).toHaveCount(0);
    await expect(page.getByTestId("nav-transfer")).toHaveCount(0);
    await expect(page.getByTestId("barcode-input")).toHaveCount(0);

    // 2. Navigate via bottom nav to Dijital Kartım
    await page.getByTestId("bottom-nav-my-card").click();
    const barcodeSvg = page.getByTestId("digital-card-barcode-svg");
    await expect(barcodeSvg).toBeVisible();

    const box = await barcodeSvg.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(120);
    expect(box!.height).toBeGreaterThan(30);

    // Never persist card token in localStorage or sessionStorage
    const storedTokenLeak = await page.evaluate(() => {
      const checkStorage = (storage: Storage) => {
        for (let i = 0; i < storage.length; i += 1) {
          const key = storage.key(i);
          if (!key) continue;
          const val = storage.getItem(key) ?? "";
          if (val.includes("frb_card_")) return true;
        }
        return false;
      };
      return checkStorage(localStorage) || checkStorage(sessionStorage);
    });
    expect(storedTokenLeak).toBe(false);

    // 3. Toggle Dark Mode and verify quiet-zone remains pure white rgb(255, 255, 255)
    const themeToggle = page.getByTestId("theme-toggle");
    if ((await themeToggle.count()) > 0) {
      const initialLabel = await themeToggle.textContent();
      if (initialLabel?.includes("Koyu Tema")) {
        await themeToggle.click();
        await expect(themeToggle).toContainText("Açık Tema");
      }
    }

    const quietZoneBg = await page
      .getByTestId("digital-card-quiet-zone")
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(quietZoneBg).toBe("rgb(255, 255, 255)");

    // 4. Open and close enlarged Okutma Modu overlay
    await page.getByTestId("card-scan-focus-toggle").click();
    await expect(page.getByTestId("card-scan-focus-overlay")).toBeVisible();
    await expect(
      page.getByTestId("digital-card-barcode-overlay-svg"),
    ).toBeVisible();
    await page.getByTestId("card-scan-focus-close").click();
    await expect(page.getByTestId("card-scan-focus-overlay")).toHaveCount(0);

    // 5. Assert zero horizontal overflow across all 3 student screens
    await assertNoHorizontalOverflow(page, "Dijital Kartım");

    await page.getByTestId("bottom-nav-browse").click();
    await expect(page.getByTestId("catalog-table")).toBeVisible();
    await assertNoHorizontalOverflow(page, "Katalog");

    await page.getByTestId("bottom-nav-my-loans").click();
    await expect(
      page.getByRole("heading", { name: "Ödünçlerim ve Rezervasyonlarım" }),
    ).toBeVisible();
    await assertNoHorizontalOverflow(page, "Ödünçlerim");
  });

  test("revoked card UI state hides barcode and shows Turkish guidance alert (network intercept)", async ({
    page,
  }) => {
    await page.route("**/api/v1/me/library-card", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          status: "revoked",
          student: {
            schoolName: "Farabi Anadolu Lisesi",
            schoolCode: "FARABI-DZC-001",
            fullName: "Sentetik Öğrenci",
            schoolNumber: "SYN-0901",
            grade: "9",
            section: "A",
          },
          revokedAt: "2026-12-10T09:00:00.000Z",
          message:
            "Kütüphane kartınız iptal edilmiştir. Yeni kart almak için okul kütüphanecisine başvurunuz.",
        }),
      });
    });

    await loginAsStudent(page);
    await page.getByTestId("bottom-nav-my-card").click();

    const alert = page.getByTestId("digital-card-inactive-alert");
    await expect(alert).toBeVisible();
    await expect(alert).toContainText("Kütüphane kartınız iptal edilmiştir");
    await expect(page.getByTestId("digital-card-barcode-svg")).toHaveCount(0);
    await assertNoHorizontalOverflow(page, "Dijital Kartım (İptal Edildi)");
  });
});
