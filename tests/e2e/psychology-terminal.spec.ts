import { expect, test } from "@playwright/test";

for (const language of ["fr", "en"] as const) {
  test("Sentiment, TSX 60 rotation and deep links · " + language, async ({ page }, info) => {
    const width = info.project.name === "mobile-iphone-14" ? 320 :
      info.project.name === "mobile-pixel-7" ? 375 : 1440;
    await page.setViewportSize({ width, height: width === 1440 ? 980 : 812 });
    const fr = language === "fr";
    await page.addInitScript(lang => {
      localStorage.setItem("anatole.appearance-choice.v1", "1");
      localStorage.setItem("anatole.preferences.v0.4", JSON.stringify({
        language: lang, theme: lang === "fr" ? "light" : "dark", density: "comfortable",
        decimals: 2, defaultRange: "1y", defaultUniverse: "tsx60",
      }));
    }, language);
    const now = () => new Date().toISOString();
    let sentiment = 0, terminal = 0;
    await page.route("**/api/v1/discovery/psychology", route => {
      sentiment++;
      if (sentiment > 1) return route.fulfill({ status: 503, json: { detail: "fixture" } });
      return route.fulfill({ json: {
        generated_at: now(), index_session: "2026-12-24", breadth_session: "2026-12-29",
        stale: true, stale_reason: "unavailable", score: 61.4, label: "Confiance",
        advance_ratio: 70, change_20d: .001, change_50d: 0, volatility_20d: 9.58,
        refresh_after_seconds: 45, source: "Test", components: ["breadth", "momentum", "volatility", "trend", "leadership"].map(key => ({ key, score: 70 })),
      }});
    });
    await page.route("**/api/v1/analysis/terminal", route => {
      terminal++;
      const items = Array.from({ length: 6 }, (_, i) => ({
        symbol: "QA" + i, change_percent: -0.004, name: "Fixture", score: 82 - i,
        rsi_14: null, sector: "Materials", momentum_20d: 1, relative_volume: 2,
        price: 20, signal: "Neutre", opportunity_type: "Leadership", reasons: [],
        anomaly_types: ["volume_spike"], delayed: true,
      }));
      return route.fulfill({ json: {
        schema_version: 2, universe: "TSX 60", generated_at: now(), refresh_after_seconds: 60,
        stale: true, regime: "Neutre", regime_score: 47.6, risk_level: null, components: [],
        sectors: [{ sector: "Materials", advancers: 2, decliners: 1, state: "N/D", change_percent: 0 }],
        data_quality: { expected_symbols: 60, real_symbols: 55, history_symbols: 51, warnings: [],
          quotes_as_of: "2026-12-24T18:00:00Z", history_as_of: "2026-12-24" },
        opportunities: items, alerts: [], leaders: [], laggards: [], regime_horizons: [],
        regime_history: [], sector_rotation: [], market_drivers: [], anomalies: [],
        radar_items: items, methodology_sections: [], breadth_pro: { divergence: { active: false } },
      }});
    });
    const nav = page.locator("nav.market-views");
    const fits = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      for (const item of await nav.getByRole("link").all()) {
        await item.scrollIntoViewIfNeeded();
        expect(await item.evaluate(el => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height >= 43 && r.left >= 0 && r.right <= innerWidth + 1 &&
            el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        })).toBe(true);
      }
    };
    await page.goto("/psychologie");
    await expect(page.locator("html")).toHaveAttribute("lang", language + "-CA");
    await expect(page.locator(".sentiment-value")).toContainText(fr ? "61,4" : "61.4");
    await expect(page.locator(".sentiment-hero")).toContainText(/24.*2026.*29.*2026/);
    await expect(page.locator(".sentiment-grid")).toContainText(fr ? "+<0,01 %" : "+<0.01 %");
    await expect(page.locator(".sentiment-factors > div")).toHaveCount(5);
    await expect(page.locator(".sentiment-view [role=status]")).toContainText(fr ? "Dernier calcul" : "Last valid");
    await fits();
    expect([sentiment, terminal]).toEqual([1, 0]);
    await info.attach("sentiment-" + language, { body: await page.screenshot(), contentType: "image/png" });
    await expect(page.locator(".sentiment-hero small")).toContainText(fr ? " HE" : " ET");
    await expect(nav.getByRole("link", { name: "Terminal Pro" })).toHaveAttribute("href", "/terminal");
    const action = nav.getByRole("link", { name: "Radar" });
    await expect(action).toHaveAttribute("href", "/terminal#terminal-radar");
    await action.focus();
    await action.press("Enter");
    await expect(page.locator("#terminal-radar")).toBeInViewport();
    await expect(page.getByTestId("terminal-freshness")).toContainText(fr ? " HE" : " ET");
    expect([sentiment, terminal]).toEqual([1, 1]);
    const home = nav.getByRole("link", { name: "Terminal Pro" });
    await home.focus();
    await home.press("Enter");
    await expect(page).toHaveURL(/\/terminal$/);
    await expect(nav).toBeInViewport();
    expect([sentiment, terminal]).toEqual([1, 1]);
    await expect(page.getByTestId("terminal-freshness")).toContainText("55/60");
    await expect(page.getByTestId("terminal-freshness")).toContainText(fr ? "Dernier relevé" : "Last valid");
    const freshness = page.getByTestId("terminal-freshness");
    const delayed = freshness.locator(":scope > strong");
    await expect(delayed).toHaveText(fr ? "Différé" : "Delayed");
    expect(await delayed.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const lines = [...range.getClientRects()].filter(r => r.width > 0 && r.height > 0);
      const panel = el.parentElement!.getBoundingClientRect();
      return lines.length === 1 && lines[0]!.left >= panel.left && lines[0]!.right <= panel.right &&
        lines[0]!.top >= panel.top && lines[0]!.bottom <= panel.bottom;
    })).toBe(true);
    await expect(page.locator('[class*="_terminalKpiStrip__"] article strong')).toHaveText(
      Array(4).fill(fr ? "N/D" : "N/A"),
    );
    await expect(page.locator('[class*="_terminalHeroV2__"] p')).toBeVisible();
    const controls = page.locator('button[title="Anatole Assistant"], button[data-feedback-trigger]');
    await expect(controls).toHaveCount(2);
    expect(await controls.evaluateAll(items => {
      const tabs = [...document.querySelectorAll('#terminal-signals [role="tab"]')];
      return tabs.length === 4 && items.every(el => {
        const a = el.getBoundingClientRect();
        return a.width > 0 && a.height > 0 && tabs.every(tab => {
          const b = tab.getBoundingClientRect();
          return a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom;
        });
      });
    })).toBe(true);
    await expect(page.locator("#terminal-signals a:visible")).toHaveCount(5);
    await expect(page.locator("#terminal-signals a").first()).toHaveAttribute("href", "/focus/QA0");
    await fits();
    await info.attach("terminal-" + language, { body: await page.screenshot(), contentType: "image/png" });
    await nav.getByRole("link", { name: "Rotation" }).click();
    await expect(page.locator("#rotation")).toBeInViewport();
    await nav.getByRole("link", { name: "Radar" }).click();
    await expect(page.locator("#terminal-radar")).toBeInViewport();
    expect([sentiment, terminal]).toEqual([1, 1]);
    await page.goto("/terminal?symbol=QA1&anomaly=volume_spike");
    await expect(page.locator("#terminal-radar")).toContainText("QA1");
    await expect(page.locator('[class*="_radarTable__"] a')).toHaveCount(1);
    await page.goto("/terminal#terminal-alerts");
    await expect(page.locator("#terminal-alerts")).toBeInViewport();
    await nav.getByRole("link", { name: "Sentiment" }).click();
    await expect(page.locator(".sentiment-retry")).toBeVisible();
    await expect(page.locator(".sentiment-value")).toContainText(fr ? "N/D" : "N/A");
    await expect(page.locator(".sentiment-factors")).toHaveCount(0);
    expect([sentiment, terminal]).toEqual([2, 3]);
  });
}