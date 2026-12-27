import { expect, test, type Page, type TestInfo, type WebSocketRoute } from "@playwright/test";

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

async function setup(page: Page, language: "fr" | "en", activeRule = rule) {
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
  }, { language, rule: activeRule });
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

async function capture(page: Page, testInfo: TestInfo, name: string) {
  const stamp = page.locator("[data-observation]:visible").first();
  await stamp.scrollIntoViewIfNeeded();
  const overflow = await stamp.evaluate(el => {
    const rect = el.getBoundingClientRect();
    return rect.right > innerWidth + 1 || rect.left < -1;
  });
  expect(overflow).toBe(false);
  await testInfo.attach(name, { body: await page.screenshot(), contentType: "image/png" });
}

for (const language of ["fr", "en"] as const) {
  const en = language === "en";
  const fallback = en ? "Cached fallback" : "Repli sur cache";

  test(`cockpit keeps both dates on fallback · ${language}`, async ({ page }, info) => {
    await setup(page, language);
    await page.goto("/cockpit", { waitUntil: "domcontentloaded" });
    const stamp = page.locator(".cockpit-header:visible [data-observation]");
    await expect(stamp).toContainText(fallback);
    await expect(stamp).toContainText(en ? "Observed" : "Observation");
    await expect(stamp).toContainText(en ? "Checked" : "Contrôle");
    await capture(page, info, "cockpit");
  });

  test(`a closed regular session cannot issue a new price notification · ${language}`, async ({ page }, info) => {
    await setup(page, language);
    const close = "2026-12-24T18:00:00Z";
    const check = "2026-12-28T15:00:00Z";
    // Even a contradictory legacy trigger must not notify on the old close.
    await page.route("**/api/v1/workspace/alerts/evaluate", r => r.fulfill({ json: {
      items: [{ ...rule, name: "Royal", source: "fixture", triggered: true, status: "triggered",
        message: "Fixture", unit: "$", current_value: 100, evaluated_at: check,
        quality: { ...quality, session: "closed", freshness: "fresh", as_of: close, checked_at: check } }],
      generated_at: check, triggered_count: 1, monitored_count: 0, unavailable_count: 0,
      refresh_after_seconds: 30,
    } }));
    await page.goto("/alertes", { waitUntil: "domcontentloaded" });
    const stamp = page.locator("article:visible [data-observation]");
    await expect(stamp).toContainText(en ? "Market closed" : "Marché fermé");
    await expect(stamp).toContainText(en ? "Observed" : "Observation");
    await expect(stamp).not.toContainText(en ? "Stale" : "Périmé");
    await expect(page.locator("body")).not.toHaveAttribute("data-notified", "true");
    await capture(page, info, "closed-session");
  });

  for (const currency of ["USD", null, "CAD"]) {
    test("threshold checks the unit before notifying · " + currency + " · " + language, async ({ page }) => {
      await setup(page, language);
      await page.route("**/api/v1/workspace/alerts/evaluate", r => r.fulfill({ json: {
        items: [{ ...rule, name: "Fixture", source: "fixture", triggered: true, status: "triggered",
          message: "Fixture", unit: "$", current_value: 100, evaluated_at: checked,
          quality: { ...quality, currency } }],
        generated_at: checked, triggered_count: 1, monitored_count: 0, unavailable_count: 0,
        refresh_after_seconds: 30,
      } }));
      await page.goto("/alertes", { waitUntil: "domcontentloaded" });
      await expect(page.locator("article:visible [data-observation]")).toContainText(en ? "Observed" : "Observation");
      if (currency === "CAD") {
        await expect(page.locator("body")).toHaveAttribute("data-notified", "true");
      } else {
        await expect(page.locator("body")).not.toHaveAttribute("data-notified", "true");
        await expect(page.locator("article:visible[class*=alertCardTriggered]")).toHaveCount(0);
      }
    });
  }

  test(`indicative FX cannot notify even on a contradictory trigger · ${language}`, async ({ page }, info) => {
    const usdRule = { ...rule, symbol: "US:IBM", threshold: 130 };
    await setup(page, language, usdRule);
    const fx = { source: "BoC", kind: "reference", pair: "FXUSDCAD", unit: "USD", inverse: false,
      rate_to_cad: 1.35, unit_scale: 1, as_of: "2026-12-03", checked_at: checked,
      freshness: "unknown", eligible: false, fallback: true };
    await page.route("**/api/v1/workspace/alerts/evaluate", r => r.fulfill({ json: {
      items: [{ ...usdRule, name: "Fixture", source: "fixture", triggered: true, status: "triggered",
        message: "Fixture", unit: "$", current_value: 135, evaluated_at: checked,
        quality: { ...quality, provenance: "derived", freshness: "delayed", fx } }],
      generated_at: checked, triggered_count: 1, monitored_count: 0, unavailable_count: 0,
      refresh_after_seconds: 30,
    } }));
    await page.goto("/alertes", { waitUntil: "domcontentloaded" });
    const stamp = page.locator("article:visible [data-observation]");
    await expect(stamp).toContainText(en ? "Indicative FX" : "Change indicatif");
    await expect(stamp).toContainText(en ? "Bank of Canada" : "Banque du Canada");
    await expect(stamp).toContainText("2026-12-03");
    await expect(stamp).toContainText(en ? "1 USD = 1.35 CAD" : "1 USD = 1,35 CAD");
    await expect(page.locator("body")).not.toHaveAttribute("data-notified", "true");
    await expect(page.locator("article:visible[class*=alertCardTriggered]")).toHaveCount(0);
    await expect(page.locator("article:visible:has([data-observation])")).not.toContainText("135.00 $");
    await capture(page, info, "indicative-fx");
  });

  test(`stale evaluation does not notify · ${language}`, async ({ page }, info) => {
    await setup(page, language);
    await page.goto("/alertes", { waitUntil: "domcontentloaded" });
    const stamp = page.locator("article:visible [data-observation]");
    await expect(stamp).toContainText(fallback);
    await expect(stamp).toContainText(en ? "Stale" : "Périmé");
    await expect(page.locator("body")).not.toHaveAttribute("data-notified", "true");
    await capture(page, info, "alerts");
  });

  test(`zero, unknown and partial feed coverage · ${language}`, async ({ page }, info) => {
    await setup(page, language);
    await page.route("**/api/v1/reliability/status", r => r.fulfill({ status: 403, json: {} }));
    await page.goto("/qualite", { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(/parametres.*section=quality/);
    const card = page.locator("article:visible").filter({ hasText: "RSS" });
    await expect(card.locator("[data-observation]")).toContainText(en ? "Freshness unknown" : "Fraîcheur inconnue");
    await expect(card).toContainText(en ? "Unknown" : "Inconnue");
    await expect(card).toContainText(/0 (item|élément)/);
    await expect(page.getByText(/0\/60 · 0\.0 %/)).toBeVisible();
    await expect(page.getByText(en ? "Working feeds" : "Flux opérationnels")).toBeVisible();
    await expect(page.getByText(/1\/2 · 50\.0 %/)).toBeVisible();
    await expect(page.getByText(en ? "Telemetry unavailable" : "Télémétrie indisponible")).toBeVisible();
    await capture(page, info, "quality");
  });

  test(`Focus drops old currency in both headers · ${language}`, async ({ page }, info) => {
    await setup(page, language);
    const tick = JSON.stringify({ ...tile, currency: "", exchange: "", volume: null,
      quality: { ...quality, currency: null, reason: "missing_currency" } });
    const sockets = new Set<WebSocketRoute>();
    let ready = false;
    await page.routeWebSocket(/\/ws\/v1\/quotes\//, ws => {
      sockets.add(ws);
      ws.onClose(() => { sockets.delete(ws); });
      if (ready) ws.send(tick);
    });
    await page.goto("/focus/RY", { waitUntil: "domcontentloaded" });
    const header = page.locator('[data-focus-ready="true"]:visible .quote-header:visible');
    await expect(header).toHaveCount(1);
    await expect(page.locator(".quote-header:visible")).toHaveCount(1);
    await expect.poll(() => sockets.size).toBeGreaterThan(0);
    ready = true;
    for (const ws of sockets) ws.send(tick);
    await expect(header.locator("[data-observation]")).toContainText(en ? "Currency unknown" : "Devise inconnue");
    await expect(header).toContainText("Volume —");
    await expect(header.locator(".price-line")).not.toContainText("CAD");
    const name = page.locator(".pro-name:visible");
    await expect(name).toContainText("RY.TO");
    await expect(name).not.toContainText(/CAD|TSX/);
    await expect(page.locator(".quote-header:visible")).toHaveCount(1);
    await capture(page, info, "focus");
  });
}
