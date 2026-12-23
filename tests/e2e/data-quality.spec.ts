import { expect, test, type Page } from "@playwright/test";

const checked = "2026-12-04T20:59:00Z";
const at = "2026-12-04T20:44:00Z";
const quality = {
  availability: "available", freshness: "delayed", as_of: at, checked_at: checked,
  currency: "CAD", provenance: "provider", session: "open", fallback: false, reason: null,
};
const rule = {
  id: "SAMPLE", kind: "threshold", symbol: "RY", metric: "price", operator: "above",
  enabled: true, threshold: 90, alert_type: "price_level", cooldown_minutes: 60,
};
const tile = {
  ticker: "RY.TO", symbol: "RY", name: "Royal", sector: "Financials", exchange: "TOR",
  weight: 100, currency: "CAD", price: 100, previous_close: 99, change: 1, day_high: 102,
  day_low: 98, change_percent: 1.01, volume: 0, timestamp: at, source: "fixture", delayed: true,
};

async function setup(page: Page, language: "fr" | "en") {
  await page.addInitScript(({ language, rule }) => {
    localStorage.setItem("anatole.preferences.v0.4", JSON.stringify({
      theme: "blue", language, density: "comfortable", decimals: 2,
      defaultRange: "1y", defaultUniverse: "tsx60",
    }));
    localStorage.setItem("anatole.appearance-choice.v1", "1");
    localStorage.setItem("anatole:alerts:v1", JSON.stringify([rule]));
    Object.defineProperty(window, "Notification", { configurable: true, value: class {
      static permission = "granted";
      constructor() { document.body.dataset.notified = "true"; }
    } });
  }, { language, rule });
  await page.route("**/api/account/me", r => r.fulfill({ status: 401, json: {} }));
  await page.route("**/api/v1/market/cockpit**", r => r.fulfill({
    headers: { "X-Anatole-Stale": "true" },
    json: { universe: "S&P/TSX 60", universe_as_of: "2026-10-06", universe_source: "fixture",
      weighted_change_percent: 1.01, breadth: { advancers: 1, decliners: 0, unchanged: 0, advance_ratio: 100 },
      sectors: [], constituents: [tile], top_gainers: [tile], top_losers: [], quality,
      generated_at: checked, refresh_after_seconds: 600 },
  }));
  await page.route("**/api/v1/workspace/alerts/evaluate", r => r.fulfill({ json: {
    items: [{ ...rule, triggered: false, name: "Royal", message: "Indisponible", current_value: null,
      unit: "$", status: "unavailable", quality: { ...quality, freshness: "stale", fallback: true },
      source: "fixture", evaluated_at: checked }], generated_at: checked, triggered_count: 0,
    monitored_count: 0, unavailable_count: 1, refresh_after_seconds: 30,
  } }));
  const source = {
    label: "Actualités", key: "news", category: "Marché", source: "RSS", status: "degraded",
    technical_status: "ok", detail: "Fixture", quality: { ...quality, freshness: "unknown",
      session: "unknown", as_of: null, provenance: "official", currency: null },
    coverage_percent: null, item_count: 0, cache_age_seconds: 4, freshness_seconds: null,
  };
  await page.route("**/api/v1/workspace/data-quality", r => r.fulfill({ json: {
    overall_score: 68, overall_status: "Dégradé", provider_mode: "public", uptime_seconds: 42,
    metrics: [], endpoints: [], recommendations: [], generated_at: checked, refresh_after_seconds: 60,
    sources: [source, { ...source, key: "quotes", label: "Cotations", source: "TSX",
      coverage_count: 0, coverage_total: 60, coverage_percent: 0 },
      { ...source, key: "calendar", coverage_unit: "feeds", source: "Calendar",
        coverage_count: 1, coverage_total: 2, coverage_percent: 50 }],
  } }));
}

for (const language of ["fr", "en"] as const) {
  test(`observation, fallback and unknown coverage · ${language}`, async ({ page }, testInfo) => {
    const en = language === "en";
    const fallback = en ? "Cached fallback" : "Repli sur cache";
    await setup(page, language);
    const stamp = page.locator("[data-observation]").first();
    const capture = async (name: string) => {
      await stamp.scrollIntoViewIfNeeded();
      const overflow = await stamp.evaluate(el => {
        const rect = el.getBoundingClientRect();
        return rect.right > innerWidth + 1 || rect.left < -1;
      });
      expect(overflow).toBe(false);
      await testInfo.attach(name, { body: await page.screenshot(), contentType: "image/png" });
    };
    await page.goto("/cockpit", { waitUntil: "domcontentloaded" });
    await expect(stamp).toContainText(fallback);
    await expect(stamp).toContainText(en ? "Observed" : "Observation");
    await expect(stamp).toContainText(en ? "Checked" : "Contrôle");
    await capture("cockpit");
    await page.goto("/alertes", { waitUntil: "domcontentloaded" });
    await expect(stamp).toContainText(fallback);
    await expect(stamp).toContainText(en ? "Stale" : "Périmé");
    await expect(page.locator("body")).not.toHaveAttribute("data-notified", "true");
    await capture("alerts");
    await page.goto("/qualite", { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(/parametres.*section=quality/);
    await expect(stamp).toContainText(en ? "Freshness unknown" : "Fraîcheur inconnue");
    const card = page.locator("article").filter({ hasText: "RSS" }).last();
    await expect(card).toContainText(en ? "Unknown" : "Inconnue");
    await expect(card).toContainText(/0 (item|élément)/);
    await expect(page.getByText(/0\/60 · 0\.0 %/)).toBeVisible();
    await expect(page.getByText(en ? "Working feeds" : "Flux opérationnels")).toBeVisible();
    await expect(page.getByText(/1\/2 · 50\.0 %/)).toBeVisible();
    await capture("quality");
    await page.routeWebSocket(/\/ws\/v1\/quotes\//, ws => {
      ws.send(JSON.stringify({ ...tile, currency: "", exchange: "", volume: null,
        quality: { ...quality, currency: null, reason: "missing_currency" } }));
    });
    await page.goto("/focus/RY", { waitUntil: "domcontentloaded" });
    await expect(stamp).toContainText(en ? "Currency unknown" : "Devise inconnue");
    await expect(page.locator(".quote-header")).toContainText("Volume —");
    await expect(page.locator(".quote-header .price-line")).not.toContainText("CAD");
    await expect(page.locator(".pro-name")).toContainText("RY.TO");
    await expect(page.locator(".pro-name")).not.toContainText(/CAD|TSX/);
    await capture("focus");
  });
}
