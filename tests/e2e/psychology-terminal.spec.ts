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
    const sizes = width === 320 ? [320, 390] : [width];
    const resize = async (w: number) => {
      await page.setViewportSize({ width: w, height: w === 1440 ? 980 : 812 });
      await page.evaluate(async () => {
        await document.fonts.ready;
        window.scrollTo({ top: 0, behavior: "instant" });
        await new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done())));
      });
      expect(await page.evaluate(() => innerWidth)).toBe(w);
    };
    const header = async (w: number) => {
      const selector = 'button[title="Anatole Assistant"],button[data-feedback-trigger]' +
        (w <= 390 ? ",.mobile-appbar button.mobile-appbar-button" : "");
      const buttons = page.locator(selector);
      await expect(buttons).toHaveCount(w <= 390 ? 4 : 2);
      const points = await buttons.evaluateAll(items => items.map(el => {
        const { x, y, width, height } = el.getBoundingClientRect();
        const hit = [x + 7, x + width / 2, x + width - 7].map(px =>
          el.contains(document.elementFromPoint(px, y + height / 2)));
        return { control: el.getAttribute("aria-label") || el.getAttribute("title"), x, y, width, height, hit };
      }));
      for (const p of points) {
        expect(p.width, JSON.stringify(points)).toBeGreaterThanOrEqual(44);
        expect(p.height).toBeGreaterThanOrEqual(44);
        expect(p.hit, JSON.stringify(points)).toEqual([true, true, true]);
      }
      return points;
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
    for (const w of sizes) {
      await resize(w);
      await fits();
      await header(w);
      if (w !== width) await info.attach("sentiment-" + language + "-" + w,
        { body: await page.screenshot(), contentType: "image/png" });
    }
    if (sizes.length > 1) await resize(width);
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
    await expect(home).toBeFocused();
    if (width === 1440) {
      await page.keyboard.press("Tab");
      await expect(nav.getByRole("link", { name: "Rotation" })).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(action).toBeFocused();
    }
    const signals = page.locator("#terminal-signals");
    const pressure = signals.getByRole("tab", { name: fr ? "Sous pression" : "Under pressure", exact: true });
    const all = signals.getByRole("tab", { name: fr ? "Tous" : "All", exact: true });
    for (const w of sizes) {
      await resize(w);
      await fits();
      const initial = await header(w);
      const text = await freshness.evaluate(el => {
        const panel = el.getBoundingClientRect();
        return [...el.querySelectorAll("strong, span")].map(node => {
          const range = document.createRange();
          range.selectNodeContents(node);
          const rects = [...range.getClientRects()].filter(r => r.width && r.height);
          const intact = rects.every(r => r.left >= panel.left && r.right <= panel.right &&
            r.top >= panel.top && r.bottom <= panel.bottom) && node.scrollWidth <= node.clientWidth + 1;
          return { intact, rows: rects.length, badge: node.parentElement === el };
        });
      });
      expect(text).toHaveLength(5);
      expect(text.every(t => t.intact && (t.badge ? t.rows === 1 : t.rows > 0)), JSON.stringify(text)).toBe(true);
      if (w !== width) await info.attach("terminal-" + language + "-" + w,
        { body: await page.screenshot(), contentType: "image/png" });

      // Revisit the area formerly covered by the floating feedback button.
      await pressure.evaluate(el => {
        const r = el.getBoundingClientRect();
        window.scrollBy({ top: r.top + r.height / 2 - (innerHeight - 118), behavior: "instant" });
      });
      await expect(pressure).toBeInViewport({ ratio: 1 });
      const scrolled = await header(w);
      const fields = await signals.getByRole("tab").evaluateAll(items => items.map(el => {
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        const hit = [r.left + 7, x, r.right - 7].map(px => el.contains(document.elementFromPoint(px, y)));
        const dock = document.querySelector(".mobile-bottom-nav")?.getBoundingClientRect();
        const safe = !dock?.height || r.bottom <= dock.top;
        const range = document.createRange();
        range.selectNodeContents(el);
        const fits = [...range.getClientRects()].every(t =>
          t.left >= r.left && t.right <= r.right && t.top >= r.top && t.bottom <= r.bottom);
        return { x, y, width: r.width, height: r.height, hit, safe, fits, scroll: scrollY };
      }));
      expect(fields).toHaveLength(4);
      for (const t of fields) {
        expect(t.width >= 44 && t.height >= 44 && t.safe && t.fits, JSON.stringify(fields)).toBe(true);
        expect(t.hit, JSON.stringify(fields)).toEqual([true, true, true]);
      }
      const point = fields[3]!;
      if (w === 1440) await page.mouse.click(point.x, point.y);
      else {
        expect(point.scroll).toBeGreaterThan(0);
        await page.touchscreen.tap(point.x, point.y);
      }
      await expect(pressure).toHaveAttribute("aria-selected", "true");
      await expect(signals.locator("a:visible")).toHaveCount(5);
      await expect(signals.locator("a:visible").nth(0)).toHaveAttribute("href", "/focus/QA5");
      await info.attach("pressure-" + language + "-" + w, { body: await page.screenshot(), contentType: "image/png" });
      await all.focus();
      await expect(all).toBeFocused();
      await all.press("Enter");
      await expect(all).toHaveAttribute("aria-selected", "true");
      await expect(signals.locator("a:visible").nth(0)).toHaveAttribute("href", "/focus/QA0");
      expect([sentiment, terminal]).toEqual([1, 1]);
      await info.attach("hit-test-" + language + "-" + w, {
        body: JSON.stringify({ w, initial, scrolled, fields, text, sentiment, terminal }),
        contentType: "application/json",
      });
    }
    await resize(width);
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