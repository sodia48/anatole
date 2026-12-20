import { defineConfig, devices } from "@playwright/test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

// Production sets Secure session cookies. CI serves the built app through a
// local TLS proxy so Chromium and WebKit exercise the same cookie policy.
const baseURL = process.env.PLAYWRIGHT_BASE_URL ??
  (process.env.CI ? "https://localhost:3000" : "http://127.0.0.1:3000");
const apiURL = process.env.PLAYWRIGHT_API_URL ?? "http://127.0.0.1:8000";
const accountDatabaseURL =
  `sqlite:///file:anatole-e2e-${process.pid}` +
  "?mode=memory&cache=shared&uri=true";
const localWindowsPython = resolve(".venv", "Scripts", "python.exe");
const pythonCommand = process.platform === "win32" && existsSync(localWindowsPython)
  ? `"${localWindowsPython}"`
  : "python";
const nextCommand = `"${process.execPath}" "${resolve(
  "apps",
  "web",
  "node_modules",
  "next",
  "dist",
  "bin",
  "next",
)}"`;

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 3 : undefined,
  reporter: process.env.CI
    ? [["github"], ["html", { open: "never" }]]
    : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    ignoreHTTPSErrors: Boolean(process.env.CI), // Ephemeral self-signed E2E certificate.
    storageState: {
      cookies: [],
      origins: [{
        origin: baseURL,
        localStorage: [{ name: "anatole.appearance-choice.v1", value: "1" }],
      }],
    },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    locale: "fr-CA",
  },
  expect: {
    timeout: 15_000,
  },
  timeout: 60_000,
  projects: [
    {
      name: "desktop-chromium",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "mobile-pixel-7",
      use: { ...devices["Pixel 7"] },
    },
    {
      name: "mobile-iphone-14",
      use: { ...devices["iPhone 14"] },
    },
  ],
  webServer: process.env.PLAYWRIGHT_BASE_URL
    ? undefined
    : [
        {
          command:
            `${pythonCommand} -m uvicorn app.main:app --host 127.0.0.1 --port 8000`,
          cwd: "apps/api",
          url: `${apiURL}/health`,
          reuseExistingServer: !process.env.CI,
          timeout: 120_000,
          env: {
            MARKET_DATA_PROVIDER: "demo",
            PRIVATE_MARKETS_ENABLED: "1",
            CORS_ORIGINS: baseURL,
            PYTHONUNBUFFERED: "1",
            ACCOUNT_DATABASE_URL: accountDatabaseURL,
            ACCOUNT_REGISTRATION_ENABLED: "true",
            ACCOUNT_INVITE_CODES: "",
            // The isolated in-memory E2E database needs empty Institutions
            // tables for server-rendered history routes. Production keeps
            // startup initialization disabled by default.
            INSTITUTIONS_STARTUP_INITIALIZATION_ENABLED: "true",
            INSTITUTIONS_ADMIN_ENABLED: "true",
            ACCOUNT_ADMIN_EMAILS:
              "admin-e2e-desktop-chromium@example.com,admin-e2e-mobile-pixel-7@example.com,admin-e2e-mobile-iphone-14@example.com,admin-institutions-e2e-desktop-chromium@example.com,admin-institutions-e2e-mobile-pixel-7@example.com,admin-institutions-e2e-mobile-iphone-14@example.com",
          },
        },
        {
          command:
            process.env.CI
              ? `"${process.execPath}" "${resolve("tests", "e2e", "start-secure-web.mjs")}"`
              : `${nextCommand} dev --hostname ${new URL(baseURL).hostname} --port 3000`,
          cwd: "apps/web",
          url: baseURL,
          ignoreHTTPSErrors: Boolean(process.env.CI),
          reuseExistingServer: !process.env.CI,
          timeout: 180_000,
          env: {
            ANATOLE_API_URL: apiURL,
            INSTITUTIONS_ADMIN_ENABLED: "true",
            NEXT_PUBLIC_API_URL: apiURL,
            NEXT_PUBLIC_WS_URL: process.env.CI ? "wss://localhost:3000" : "ws://127.0.0.1:8000",
          },
        },
      ],
});
