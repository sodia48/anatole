import { test, expect } from "@playwright/test";

// Fictitious basket. Each displayed value is supplied by the route, before rounding.
const at = "2026-12-04T20:44:00Z";
const checked = "2026-12-04T20:59:00Z";
const quality = {
  availability: "available", freshness: "stale", as_of: at, checked_at: checked,
  currency: "CAD", provenance: "provider", session: "open", fallback: true, reason: null,
};
const weights = [33.27654, 6.25, 10, 25, 25.47346, 0];
const change = [.62, .8, .6, -.4, 0, 0];
const contributions = [.206314548, .05, .06, -.1, 0, null];
const sectors = ["Financials","Energy","Materials","Utilities","Industrials","Other"].map((sector, i) => ({
  sector, weight: weights[i], change_percent: change[i], contribution_pp: contributions[i],
  advancers: +(i < 3), decliners: +(i === 3), unchanged: +(i >= 4), carried: +(i === 0),
}));
const constituents = sectors.map(({sector, weight, change_percent}, i) => ({
  ticker: "F"+i+".TO", symbol: "F"+i, sector, weight, change_percent, change: change_percent,
  name: "Fixture "+i, price: 100+change_percent, previous_close: 100, exchange: "TOR", volume: 0,
  timestamp: i ? at : "2026-12-03T20:44:00Z", source: "fixture", delayed: true, carried: i === 0, currency: "CAD",
}));
const snapshot = {
  universe: "S&P/TSX 60", universe_source: "Fixture", universe_as_of: "2026-10-06",
  weighted_change_percent: .216314548, sectors, constituents, generated_at: checked, refresh_after_seconds: 60,
  top_gainers: constituents.slice(0,3), top_losers: [constituents[3]], quality,
  breadth: {advancers:3,decliners:1,unchanged:2,advance_ratio:75},
  coverage: { requested:7, completed:7, valid:6, missing:1, carried:1, zero_weights:0, unknown_weights:1,
    first_session:"2026-12-03", last_session:"2026-12-04", known_weight:110, used_weight:100,
    latest_weight:66.72346, latest_change_percent:.014987232, method:"reported" },
};

for (const language of ["fr","en"] as const) {
  for (const theme of ["blue","dark"] as const) {
    test(`sector contributions · ${language} · ${theme}`, async ({page, isMobile, baseURL}, info) => {
      const fr = language === "fr";
      const width = !isMobile ? 1440 : info.project.name === "mobile-iphone-14"
        ? (theme === "blue" ? 320 : 375) : 393;
      await page.setViewportSize({width,height:850});
      await page.addInitScript(({language,theme}) => {
        localStorage.setItem("anatole.appearance-choice.v1","1");
        localStorage.setItem("anatole.preferences.v0.4",JSON.stringify({language,theme}));
      }, {language,theme});
      await page.routeWebSocket("**/*", ws=>ws.close());
      let calls = 0;
      await page.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin !== new URL(baseURL!).origin) return route.abort();
        if (url.pathname.endsWith("/api/v1/market/cockpit")) {
          calls++;
          return route.fulfill({json:snapshot,headers:{"X-Anatole-Stale":"true"}});
        }
        return url.pathname.startsWith("/api/") ? route.fulfill({status:401,json:{}}) : route.continue();
      });

      await page.goto("/cockpit",{waitUntil:"domcontentloaded"});
      const panel = page.locator(".sectors-panel:visible");
      const unit = fr ? "Contribution en points de pourcentage" : "Contribution in percentage points";
      await expect(panel).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme",theme);
      await expect(panel.locator("details,summary,button")).toHaveCount(0);
      await expect(panel).not.toContainText(/Détails du calcul|Calculation details|Poids retenu|Included \/ known|2026-12-03 → 2026-12-04|Fixture · 2026-10-06/);
      await expect(panel.locator("small")).toHaveText(fr ? "Séances mixtes · 1 reprise · Panier partiel" : "Mixed sessions · 1 carried · Partial basket");
      await expect(panel.locator("small")).toHaveAttribute("title",fr ? /Séances mixtes · Cotations reprises/ : /Mixed sessions · Carried quotes/);
      expect(await panel.locator("small").evaluate(el => {
        const line = parseFloat(getComputedStyle(el).lineHeight);
        return el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= line + 1;
      })).toBe(true);
      await expect(panel.getByRole("heading",{name:new RegExp(unit)})).toBeVisible();
      await expect(panel.locator("b").first()).toHaveAttribute("title",unit);
      await expect(panel.locator("b")).toHaveText(fr
        ? ["+0,21 %","+0,05 %","+0,06 %","-0,10 %","0,00 %","N/D"]
        : ["+0.21 %","+0.05 %","+0.06 %","-0.10 %","0.00 %","N/A"]);
      await expect(panel.getByText(fr?"Poids 33,28 %":"Weight 33.28 %",{exact:true})).toBeVisible();
      await expect(panel.getByText(fr?"Variation +0,62 %":"Change +0.62 %",{exact:true})).toBeVisible();
      await expect(panel.locator("b.positive")).toHaveCount(3);
      await expect(panel.locator("b.negative")).toHaveCount(1);
      await expect(page.locator(".cockpit-market-score strong:visible")).toHaveText(fr ? "+0,22 %" : "+0.22 %");
      expect(await panel.evaluate(el => {
        const box = el.getBoundingClientRect();
        return box.left >= -1 && box.right <= innerWidth + 1 && el.scrollWidth <= el.clientWidth + 1;
      })).toBe(true);
      expect(calls).toBe(1);
      await info.attach(`basket-${width}-${language}-${theme}`, {body:await panel.screenshot(), contentType:"image/png"});
    });
  }
}
