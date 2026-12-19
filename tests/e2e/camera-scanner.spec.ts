import { expect, test, type Page } from "@playwright/test";

const SYNTHETIC_LIBRARIAN_USERNAME = "synthetic.librarian";
const SYNTHETIC_STUDENT_CARD_ALFA = "frb_card_synthetic_pilot_card_0001_alfa";
const SYNTHETIC_DEV_PASSWORD =
  process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";

async function loginAsLibrarian(page: Page) {
  await page.goto("/");
  await page.getByTestId("login-username").fill(SYNTHETIC_LIBRARIAN_USERNAME);
  await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
  await page.getByTestId("login-submit").click();
  await expect(page.getByTestId("nav-librarian-mode")).toBeVisible();
}

test.describe("FARABİ Offline Camera Barcode Scanner E2E", () => {
  test("librarian sees Kamera buttons on Catalog and Circulation Desk", async ({
    page,
  }) => {
    await loginAsLibrarian(page);

    await page.getByTestId("nav-catalog").click();
    await expect(page.getByTestId("catalog-search-camera-button")).toBeVisible();
    await expect(page.getByTestId("barcode-camera-button")).toBeVisible();

    await page.getByTestId("nav-circulation").click();
    await expect(page.getByTestId("desk-student-camera-button")).toBeVisible();
    await expect(page.getByTestId("desk-checkout-camera-button")).toBeVisible();

    await page.getByTestId("desk-mode-return").click();
    await expect(page.getByTestId("desk-return-camera-button")).toBeVisible();
  });

  test("shows graceful Turkish error message when camera permission is denied", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.addInitScript(() => {
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: async () => {
            const err = new Error("Permission denied");
            err.name = "NotAllowedError";
            throw err;
          },
          enumerateDevices: async () => [],
        },
      });
    });

    await loginAsLibrarian(page);
    await page.getByTestId("nav-circulation").click();
    await page.getByTestId("desk-student-camera-button").click();

    await expect(page.getByTestId("camera-scanner-modal")).toBeVisible();
    await expect(page.getByTestId("camera-scanner-error")).toContainText(
      "Kamera izni verilmedi",
    );

    await page.getByTestId("camera-scanner-close").click();
    await expect(page.getByTestId("camera-scanner-modal")).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test("mocked camera scan detects student card and copy barcode, stops tracks, and closes modal", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.addInitScript(() => {
      const win = window as unknown as {
        __stoppedTrackCount: number;
        __nextMockBarcode: string;
        BarcodeDetector?: unknown;
      };
      win.__stoppedTrackCount = 0;
      win.__nextMockBarcode = "";

      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: async () => {
            const canvas = document.createElement("canvas");
            canvas.width = 640;
            canvas.height = 480;
            const ctx = canvas.getContext("2d");
            if (ctx) {
              ctx.fillStyle = "#ffffff";
              ctx.fillRect(0, 0, canvas.width, canvas.height);
              ctx.fillStyle = "#000000";
              ctx.fillRect(100, 180, 440, 120);
            }
            const stream = canvas.captureStream(5);
            for (const track of stream.getTracks()) {
              const originalStop = track.stop.bind(track);
              track.stop = () => {
                win.__stoppedTrackCount += 1;
                originalStop();
              };
            }
            return stream;
          },
          enumerateDevices: async () => [],
        },
      });

      win.BarcodeDetector = class MockBarcodeDetector {
        static async getSupportedFormats() {
          return ["code_128", "ean_13", "ean_8"];
        }
        async detect() {
          if (!win.__nextMockBarcode) {
            return [];
          }
          const value = win.__nextMockBarcode;
          win.__nextMockBarcode = "";
          return [{ rawValue: value }];
        }
      };
    });

    await loginAsLibrarian(page);

    // 1. Scan synthetic student card on Circulation Desk
    await page.getByTestId("nav-circulation").click();
    await expect(page.getByTestId("desk-student-camera-button")).toBeVisible();

    await page.evaluate((card) => {
      (window as unknown as { __nextMockBarcode: string }).__nextMockBarcode =
        card;
    }, SYNTHETIC_STUDENT_CARD_ALFA);

    await page.getByTestId("desk-student-camera-button").click();
    await expect(page.getByTestId("camera-scanner-modal")).toHaveCount(0);
    await expect(page.getByTestId("desk-selected-student")).toContainText(
      "SYN-0901",
    );

    const stoppedAfterStudent = await page.evaluate(
      () =>
        (window as unknown as { __stoppedTrackCount: number })
          .__stoppedTrackCount,
    );
    expect(stoppedAfterStudent).toBeGreaterThanOrEqual(1);

    // 2. Scan FRB-000001 copy barcode in Catalog Quick Barcode Lookup
    await page.getByTestId("nav-catalog").click();
    await expect(page.getByTestId("barcode-camera-button")).toBeVisible();

    await page.evaluate(() => {
      (window as unknown as { __nextMockBarcode: string }).__nextMockBarcode =
        "FRB-000001";
    });

    await page.getByTestId("barcode-camera-button").click();
    await expect(page.getByTestId("camera-scanner-modal")).toHaveCount(0);
    await expect(page.getByTestId("barcode-input")).toHaveValue("FRB-000001");
    await expect(page.getByTestId("barcode-result")).toBeVisible();

    const stoppedAfterCopy = await page.evaluate(
      () =>
        (window as unknown as { __stoppedTrackCount: number })
          .__stoppedTrackCount,
    );
    expect(stoppedAfterCopy).toBeGreaterThan(stoppedAfterStudent);
    expect(pageErrors).toEqual([]);
  });
});
