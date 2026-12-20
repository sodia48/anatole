// Run after pnpm build:web. Server-rendered rates cannot be intercepted by page.route.
import { defineConfig, devices } from "@playwright/test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(__dirname, "../..");
const python = resolve(root, ".venv/Scripts/python.exe");
const api = "http://127.0.0.1:8482";
const baseURL = "http://127.0.0.1:3482";

export default defineConfig({
  testMatch: "fixed-income.check.ts",
  timeout: 60_000,
  outputDir: resolve(root, "test-results/fixed-income"),
  use: {
    baseURL, locale: "fr-CA", screenshot: "only-on-failure", trace: "retain-on-failure",
    storageState: {
      cookies: [],
      origins: [{
        origin: baseURL,
        localStorage: [{ name: "anatole.appearance-choice.v1", value: "1" }],
      }],
    },
  },
  projects: [
    { name: "desktop-chromium", use: devices["Desktop Chrome"] },
    { name: "mobile-pixel-7", use: devices["Pixel 7"] },
    { name: "mobile-iphone-14", use: devices["iPhone 14"] },
  ],
  webServer: [{
    command: (existsSync(python) ? '"'+python+'"' : "python") + " tests/e2e/fixtures/fixed_income_server.py",
    cwd: root, url: api + "/api/v1/fixed-income/canada/curve", reuseExistingServer: false,
    env: { MARKET_DATA_PROVIDER: "demo", ACCOUNT_DATABASE_URL: "sqlite:///:memory:" },
  }, {
    command: '"'+process.execPath+'" node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3482',
    cwd: resolve(root, "apps/web"), url: baseURL + "/taux-obligations?tab=simulator",
    env: { ANATOLE_API_URL: api, NEXT_PUBLIC_API_URL: api }, reuseExistingServer: false,
  }],
});
