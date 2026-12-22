import { expect, test } from "@playwright/test";

const SYNTHETIC_LIBRARIAN_USERNAME = "synthetic.librarian";
const SYNTHETIC_DEV_PASSWORD =
  process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";

test.describe("FARABİ End-of-Term Clearance & Student Password Reset E2E", () => {
  test("librarian views & exports clearance report, resets a temporary student password, student logs in & changes password", async ({
    page,
  }) => {
    const suffix = Date.now().toString(36).slice(-5);
    const tempSchoolNumber = `E2E-PWD-${suffix}`;
    const tempStudentName = `Sentetik Test ${suffix}`;
    const chosenPassword = `FarabiNew${suffix}26!`;

    // 1. Login as librarian
    await page.goto("/");
    await page.getByTestId("login-username").fill(SYNTHETIC_LIBRARIAN_USERNAME);
    await page.getByTestId("login-password").fill(SYNTHETIC_DEV_PASSWORD);
    await page.getByTestId("login-submit").click();
    await expect(page.getByTestId("nav-librarian-mode")).toBeVisible();

    // 2. Reports -> End-of-Term Clearance Report tab + .xlsx export
    await page.getByTestId("nav-reports").click();
    await page.getByTestId("reports-tab-clearance").click();
    await expect(page.getByTestId("clearance-report-section")).toBeVisible();
    await expect(page.getByTestId("clearance-summary-grid")).toBeVisible();
    await expect(page.getByTestId("clearance-only-pending-toggle")).toBeChecked();

    // Toggle off pending-only to verify cleared students also render when requested
    await page.getByTestId("clearance-only-pending-toggle").uncheck();
    await expect(page.getByTestId("clearance-report-table")).toBeVisible();
    await page.getByTestId("clearance-only-pending-toggle").check();

    const clearanceDownloadPromise = page.waitForEvent("download");
    await page.getByTestId("clearance-export-btn").click();
    const clearanceDownload = await clearanceDownloadPromise;
    expect(clearanceDownload.suggestedFilename()).toMatch(
      /^farabi-ilisik-kesme-\d{4}-\d{2}-\d{2}\.xlsx$/,
    );

    // 3. Students -> create temporary synthetic student (leaves shared demo student untouched)
    await page.getByTestId("nav-students").click();
    await expect(page.getByTestId("students-table")).toBeVisible();

    await page.getByTestId("student-create-toggle").click();
    await page.getByTestId("student-school-number-input").fill(tempSchoolNumber);
    await page.getByTestId("student-fullname-input").fill(tempStudentName);
    await page.getByTestId("student-grade-input").fill("10");
    await page.getByTestId("student-section-input").fill("Z");
    await page.getByTestId("student-create-submit").click();
    await expect(page.getByTestId("students-status")).toContainText(
      tempSchoolNumber,
    );

    // Filter to the temporary student and open row İşlemler menu -> "Parola Sıfırla"
    await page.getByTestId("students-search").fill(tempSchoolNumber);
    await page.getByTestId("students-search").press("Enter");
    const row = page
      .getByTestId("students-table")
      .locator("tbody tr", { hasText: tempSchoolNumber });
    await expect(row).toBeVisible();

    await row.getByTestId("student-row-actions-btn").click();
    await expect(page.getByTestId("student-row-actions-menu")).toBeVisible();
    await page.getByTestId("reset-password-btn").click();
    await expect(page.getByTestId("reset-password-modal")).toBeVisible();
    await page.getByTestId("confirm-reset-password-btn").click();

    await expect(page.getByTestId("reset-username")).toBeVisible();
    const tempUsername = (
      await page.getByTestId("reset-username").textContent()
    )?.trim();
    const tempPassword = (
      await page.getByTestId("reset-temp-password").textContent()
    )?.trim();
    expect(tempUsername).toBeTruthy();
    expect(tempPassword).toBeTruthy();

    await page.getByTestId("reset-password-modal-close").click();
    await expect(page.getByTestId("reset-password-modal")).toHaveCount(0);

    // Logout librarian
    await page.getByTestId("logout-button").click();
    await expect(page.getByTestId("login-username")).toBeVisible();

    // 4. Login as temporary student with the one-time password
    await page.getByTestId("login-username").fill(tempUsername!);
    await page.getByTestId("login-password").fill(tempPassword!);
    await page.getByTestId("login-submit").click();

    // 5. Nothing but the password form opens, also after a reload
    await expect(page.getByTestId("temporary-password-page")).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("temporary-password-page")).toBeVisible();
    await expect(page.getByTestId("nav-student-mode")).toHaveCount(0);

    // The temporary password itself is not accepted as the new one
    await page.getByTestId("change-password-current").fill(tempPassword!);
    await page.getByTestId("change-password-new").fill(tempPassword!);
    await page.getByTestId("change-password-confirm").fill(tempPassword!);
    await page.getByTestId("change-password-submit").click();
    await expect(page.getByTestId("change-password-error")).toContainText(
      "farklı olmalıdır",
    );

    await page.getByTestId("change-password-new").fill(chosenPassword);
    await page.getByTestId("change-password-confirm").fill(chosenPassword);
    await page.getByTestId("change-password-submit").click();
    await expect(page.getByTestId("nav-student-mode")).toBeVisible();
    await expect(page.getByTestId("student-reading-home")).toBeVisible();

    // 6. Logout: the temporary password is dead, the newly chosen one works
    await page.getByTestId("logout-button").click();
    await expect(page.getByTestId("login-username")).toBeVisible();

    await page.getByTestId("login-username").fill(tempUsername!);
    await page.getByTestId("login-password").fill(tempPassword!);
    await page.getByTestId("login-submit").click();
    await expect(page.getByTestId("login-error")).toBeVisible();

    await page.getByTestId("login-username").fill(tempUsername!);
    await page.getByTestId("login-password").fill(chosenPassword);
    await page.getByTestId("login-submit").click();
    await expect(page.getByTestId("nav-student-mode")).toBeVisible();
  });
});
