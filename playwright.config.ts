import { defineConfig, devices } from "@playwright/test";

const databaseUrl =
  process.env.DATABASE_URL ??
  "postgresql://farabi:farabi_ci_pass@127.0.0.1:5432/farabi_test";

const webBaseUrl = process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:4173";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 30_000,
  reporter: process.env.CI
    ? [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]]
    : "list",
  use: {
    baseURL: webBaseUrl,
    // Schools are in Türkiye; in UTC, due dates differ from the API's for three hours a day.
    timezoneId: "Europe/Istanbul",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
          ? {
              launchOptions: {
                executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
              },
            }
          : {}),
      },
    },
  ],
  webServer: process.env.PLAYWRIGHT_SKIP_WEBSERVER
    ? undefined
    : [
        {
          command: "pnpm --filter @farabi/api exec tsx src/e2e-server.ts",
          url: "http://127.0.0.1:3000/health",
          timeout: 30_000,
          reuseExistingServer: !process.env.CI,
          env: {
            NODE_ENV: "production",
            DATABASE_URL: databaseUrl,
            JWT_ACCESS_SECRET:
              process.env.JWT_ACCESS_SECRET ??
              "e2e-jwt-access-secret-minimum-32-characters-long!",
            JWT_REFRESH_SECRET:
              process.env.JWT_REFRESH_SECRET ??
              "e2e-jwt-refresh-secret-minimum-32-characters-long!",
            CORS_ORIGINS:
              "http://127.0.0.1:4173,http://localhost:4173,http://127.0.0.1:5173,http://localhost:5173",
            API_PORT: "3000",
            API_HOST: "127.0.0.1",
            AUTH_RATE_LIMIT_MAX: "200",
            AUTH_RATE_LIMIT_WINDOW_MS: "60000",
          },
        },
        {
          command: "pnpm --filter @farabi/web preview",
          url: webBaseUrl,
          timeout: 30_000,
          reuseExistingServer: !process.env.CI,
        },
      ],
});
