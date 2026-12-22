import { expect, test } from "@playwright/test";

const SYNTHETIC_ADMIN_USERNAME = "synthetic.school.admin";
const SYNTHETIC_STUDENT_USERNAME = "synthetic.student";
const SYNTHETIC_DEV_PASSWORD =
  process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";

test.describe("FARABİ Reports, Policy Settings & Safe Backup E2E", () => {
  test("school_admin views reports, downloads overdue .xlsx, updates & restores loanPeriodDays, downloads .json backup", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByTestId("login-username").fill(SYNTHETIC_ADMIN_USERNAME);
    await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
    await page.getByTestId("login-submit").click();

    await expect(page.getByTestId("nav-librarian-mode")).toBeVisible();
    await expect(page.getByTestId("nav-reports")).toBeVisible();
    await expect(page.getByTestId("nav-ops")).toBeVisible();

    // 1. Reports view: KPI cards, 6-month trend chart, period selector, overdue Excel export
    await page.getByTestId("nav-reports").click();
    await expect(page.getByTestId("reports-page")).toBeVisible();
    await expect(page.getByTestId("reports-kpi-grid")).toBeVisible();
    await expect(page.getByTestId("kpi-total-materials")).toBeVisible();
    await expect(page.getByTestId("kpi-total-copies")).toBeVisible();
    await expect(page.getByTestId("reports-trend-chart")).toBeVisible();

    await page.getByTestId("reports-period-select").selectOption("30d");
    await expect(page.getByTestId("reports-period-select")).toHaveValue("30d");
    await page.getByTestId("reports-period-select").selectOption("all");
    await expect(page.getByTestId("reports-period-select")).toHaveValue("all");

    await page.getByTestId("reports-tab-overdue").click();
    const overdueDownloadPromise = page.waitForEvent("download");
    await page.getByTestId("overdue-export-btn").click();
    const overdueDownload = await overdueDownloadPromise;
    expect(overdueDownload.suggestedFilename()).toMatch(
      /^farabi-gecikmis-oduncler-\d{4}-\d{2}-\d{2}\.xlsx$/,
    );

    // 2. Ops settings view: audit feed, policy update + restore, JSON backup download
    await page.getByTestId("nav-ops").click();
    await expect(page.getByTestId("ops-settings-page")).toBeVisible();
    await expect(page.getByTestId("audit-feed-table")).toBeVisible();

    const loanPeriodInput = page.getByTestId("policy-loan-period-days");
    await expect(loanPeriodInput).toBeEnabled();
    const originalLoanPeriod = await loanPeriodInput.inputValue();
    const updatedLoanPeriod = originalLoanPeriod === "21" ? "18" : "21";

    try {
      await loanPeriodInput.fill(updatedLoanPeriod);
      await page.getByTestId("policy-save-btn").click();
      await expect(page.getByTestId("ops-settings-page")).toContainText(
        "Kütüphane dolaşım politikası güncellendi.",
      );
      await expect(loanPeriodInput).toHaveValue(updatedLoanPeriod);
      await expect(page.getByTestId("audit-feed-table")).toContainText(
        "Dolaşım Politikası Güncelleme",
      );

      const backupDownloadPromise = page.waitForEvent("download");
      await page.getByTestId("backup-download-btn").click();
      const backupDownload = await backupDownloadPromise;
      expect(backupDownload.suggestedFilename()).toMatch(
        /^farabi-okul-yedek-\d{4}-\d{2}-\d{2}\.json$/,
      );
      await expect(page.getByTestId("audit-feed-table")).toContainText(
        "Okul JSON Yedek Alma",
      );
    } finally {
      // Restore original seeded policy so other Playwright specs stay deterministic.
      await loanPeriodInput.fill(originalLoanPeriod || "15");
      await page.getByTestId("policy-save-btn").click();
      await expect(loanPeriodInput).toHaveValue(originalLoanPeriod || "15");
    }
  });

  test("school_admin is warned on every page until the server backup is fresh", async ({
    page,
  }) => {
    const answerWith = (body: Record<string, unknown>) =>
      page.route("**/api/v1/ops/backup/status", (route) =>
        route.fulfill({ json: body }),
      );
    await answerWith({
      status: "stale",
      lastBackupAt: "2026-12-16T14:00:00.000Z",
      fileName: "farabi-db-2026-12-16_170000.dump",
      ageHours: 126,
    });

    await page.goto("/");
    await page.getByTestId("login-username").fill(SYNTHETIC_ADMIN_USERNAME);
    await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
    await page.getByTestId("login-submit").click();
    await expect(page.getByTestId("nav-circulation")).toBeVisible();
    await expect(page.getByTestId("nav-backup-warning")).toBeVisible();

    await page.getByTestId("nav-ops").click();
    const panel = page.getByTestId("server-backup-status");
    await expect(panel).toContainText("Sunucu yedeği gecikti");
    await expect(panel).toContainText("5 gün önce");

    await answerWith({
      status: "fresh",
      lastBackupAt: "2026-12-21T14:00:00.000Z",
      fileName: "farabi-db-2026-12-21_170000.dump",
      ageHours: 6,
    });
    await page.getByRole("button", { name: "Yenile" }).click();
    await expect(panel).toContainText("Sunucu yedeği güncel");
    await page.getByTestId("nav-circulation").click();
    await expect(page.getByTestId("nav-backup-warning")).toHaveCount(0);
  });

  test("student cannot see Raporlar or Ayarlar & Yedek nav tabs", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByTestId("login-username").fill(SYNTHETIC_STUDENT_USERNAME);
    await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
    await page.getByTestId("login-submit").click();

    await expect(page.getByTestId("nav-student-mode")).toBeVisible();
    await expect(page.getByTestId("nav-reports")).toHaveCount(0);
    await expect(page.getByTestId("nav-ops")).toHaveCount(0);
  });
});
