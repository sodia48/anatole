// After pnpm build:web, run pnpm exec playwright test --config tests/e2e/funds-verified.config.ts.
// Never attach the synthetic feed to an existing application or a public URL.
import { defineConfig, devices } from "@playwright/test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(__dirname, "../..");
const python = resolve(root, ".venv/Scripts/python.exe");
const api = "http://127.0.0.1:8481";
const baseURL = "http://127.0.0.1:3481";
const env = { MARKET_DATA_PROVIDER: "demo", ANATOLE_API_URL: api, NEXT_PUBLIC_API_URL: api, NEXT_PUBLIC_API_BASE_URL: api };

export default defineConfig({
  testMatch: "funds-verified.check.ts",
  timeout: 60_000,
  use: {
    baseURL,
    storageState: {
      cookies: [],
      origins: [{
        origin: baseURL,
        localStorage: [{ name: "anatole.appearance-choice.v1", value: "1" }],
      }],
    },
  },
  projects: [
    { name: "desktop", use: devices["Desktop Chrome"] },
    { name: "android", use: devices["Pixel 7"] },
    { name: "iphone", use: devices["iPhone 14"] },
  ],
  webServer: [{
    command: (existsSync(python) ? '"'+python+'"' : "python") + " tests/e2e/fixtures/funds_synthetic_server.py",
    cwd: root, env, url: api + "/api/v1/discovery/funds?kind=mutual", reuseExistingServer: false,
  }, {
    command: '"'+process.execPath+'" node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3481',
    cwd: resolve(root, "apps/web"), env, url: baseURL + "/etf?kind=mutual", reuseExistingServer: false,
  }],
});
