import { expect, test } from "@playwright/test";

for (const lang of ["fr", "en"]) test("Anatole basket independently of the index · " + lang, async ({ page }, info) => {
  const fr = lang === "fr";
  const na = fr ? "N/D" : "N/A";
  const width = info.project.name.includes("iphone") ? 320 : info.project.name.includes("pixel") ? 375 : 1440;
  await page.setViewportSize({ width, height: 844 });
  await page.addInitScript(language => {
    localStorage.setItem("anatole.appearance-choice.v1", "1");
    localStorage.setItem("anatole.preferences.v0.4", JSON.stringify({
      language, theme: language === "fr" ? "light" : "dark", density: "comfortable",
      decimals: 2, defaultRange: "1y", defaultUniverse: "tsx60",
    }));
  }, lang);
  let calls = 0, composite = 0;
  await page.route("**/api/v1/market/cockpit*universe=composite*", route => { composite++; return route.abort(); });
  await page.route("**/api/v1/discovery/psychology", route => route.fulfill({ status: 503, json: { detail: "fixture" } }));
  await page.clock.install();
  await page.route("**/api/v1/discovery/psychology/participation", async route => {
    calls++;
    if (calls === 2) return route.fulfill({ status: 503, json: { detail: "fixture" } });
    const now = await page.evaluate(() => Date.now());
    const time = { generated_at: new Date(now).toISOString(), expires_at: new Date(now + 60_000).toISOString(), refresh_after_seconds: 30 };
    const day = {
      score: 0, valid: 204, requested: 206, closed: true, session: "2026-12-29", start: null,
      advancers: 0, decliners: 204, unchanged: 0,
    };
    const four_weeks = {
      score: 12200 / 204, valid: 204, requested: 206, closed: true, session: "2026-12-29", start: "2026-11-27",
      advancers: 120, decliners: 80, unchanged: 4, realized_volatility_pct: 0, volatility_valid: 204,
    };
    const three_months = {
      ...four_weeks, start: "2026-10-01", score: 50, advancers: 100, decliners: 100, realized_volatility_pct: 12.3456,
    };
    const json = calls === 1 ? { ...time, day, four_weeks, three_months, source: "synthetic XIC fixture", demo: false }
      : calls === 3 ? { ...time, demo: true, day: null, four_weeks: null, three_months: null }
      : calls === 4 ? { ...time, demo: false, day, four_weeks: {
          ...four_weeks, score: null, realized_volatility_pct: null, volatility_valid: null, valid: 0, advancers: null, decliners: null, unchanged: null,
        } }
      : { disabled: true };
    await route.fulfill({ headers: { "Cache-Control": "no-store" }, json });
  });
  await page.goto("/psychologie");
  const card = page.locator(".participation");
  await expect(card.getByRole("heading")).toContainText(fr ? "panier Anatole" : "Anatole basket");
  const months = card.getByRole("button", { name: fr ? /3 mois.*60 séances/ : /3 months.*60 sessions/ });
  const period = card.getByRole("button", { name: fr ? /4 semaines.*20 séances/ : /4 weeks.*20 sessions/ });
  await expect(months).toHaveAttribute("aria-pressed", "true");
  await expect(period).toHaveAttribute("aria-pressed", "false");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  const volatility = card.locator("p").filter({ hasText: fr ? "Volatilité réalisée Anatole" : "Anatole realized volatility" });
  await expect(volatility).toContainText(fr ? "annualisée 12,35 %" : "annualized 12.35 %");
  await expect(volatility).toContainText("(n=204)");
  await expect(card.locator("strong")).toHaveText("50");
  await expect(card).toContainText(fr ? "Hausses 100 · Baisses 100 · Stables 4" : "Up 100 · Down 100 · Flat 4");
  await expect(card).toContainText("2026-10-01 – 2026-12-29");
  await expect(card.locator("small")).toContainText(fr ? "61 clôtures comparables en CAD" : "61 comparable CAD closes");
  await expect(card).toContainText(fr ? "Couverture partielle 204/206" : "Partial coverage 204/206");
  await period.evaluate(el => el.scrollIntoView({ block: "center" }));
  if (width === 1440) await period.press("Enter"); else await period.tap();
  await expect(months).toHaveAttribute("aria-pressed", "false");
  await expect(volatility).toContainText(fr ? "annualisée 0 %" : "annualized 0 %");
  await expect(card.locator("strong")).toHaveText(fr ? "59,8" : "59.8");
  await expect(card).toContainText(fr ? "Couverture partielle 204/206" : "Partial coverage 204/206");
  await expect(card).toContainText(fr ? "Hausses 120 · Baisses 80 · Stables 4" : "Up 120 · Down 80 · Flat 4");
  await expect(card).toContainText("2026-11-27 – 2026-12-29");
  const dayButton = card.getByRole("button", { name: fr ? "1 jour" : "1 day" });
  await expect(period).toHaveAttribute("aria-pressed", "true");
  await expect(card).toContainText("21");
  await expect(card.locator("small")).toContainText(fr ? "21 clôtures comparables en CAD" : "21 comparable CAD closes");
  await expect(card).toContainText("XIC");
  await expect(page.locator(".sentiment-value strong")).toHaveText(na);
  await expect(page.locator(".sentiment-factors")).toHaveCount(0);
  expect([calls, composite]).toEqual([1, 0]);
  const summary = card.locator("summary");
  await summary.evaluate(el => el.scrollIntoView({ block: "center" }));
  expect(await summary.evaluate(el => {
    const r = el.getBoundingClientRect();
    return r.height >= 44 && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  })).toBe(true);
  if (width === 1440) await summary.press("Enter"); else await summary.tap();
  await expect(card.locator("details p")).toBeVisible();
  await expect(card.locator("details p")).toContainText(/0[,.]001.*95.*TSX 60/);
  await expect(card.locator("details p")).toContainText(fr ? /hors score.*équipondéré chaque jour.*√252/ : /equal weights each day.*√252.*does not affect the score/);
  for (const w of width === 320 ? [320, 390] : [width]) {
    await page.setViewportSize({ width: w, height: 844 });
    await card.evaluate(el => el.scrollIntoView({ block: "center" }));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await info.attach("basket-" + lang + "-" + w, { body: await page.screenshot(), contentType: "image/png" });
  }
  await dayButton.evaluate(el => el.scrollIntoView({ block: "center" }));
  if (width === 1440) await dayButton.press("Enter"); else await dayButton.tap();
  await expect(dayButton).toHaveAttribute("aria-pressed", "true");
  await expect(volatility).toHaveCount(0);
  await expect(card).toContainText(fr ? /Dernière séance terminée.*2026-12-29/ : /Last completed session.*2026-12-29/);
  await expect(card.locator("strong")).toHaveText("0");
  await expect(card).not.toContainText("2026-11-27");
  expect([calls, composite]).toEqual([1, 0]);
  await page.clock.fastForward(31_000);
  await expect(card.locator("strong")).toHaveText(na);
  await expect(card).not.toContainText("204/206");
  await expect(card).toContainText(fr ? "Relevé récent" : "No recent reading");
  await page.clock.fastForward(31_000);
  await expect(card).toContainText(fr ? "Démonstration" : "Demo");
  await expect(card.locator("strong")).toHaveText(na);
  expect([calls, composite]).toEqual([3, 0]);
  await period.evaluate(el => el.scrollIntoView({ block: "center" }));
  if (width === 1440) await period.press("Enter"); else await period.tap();
  await page.clock.fastForward(31_000);
  await expect(card).toContainText("0/206");
  await expect(volatility).toContainText(na);
  await expect(card).toContainText(fr ? "Historique ajusté vérifié insuffisant" : "Insufficient verified adjusted history");
  await expect(card.locator("strong")).toHaveText(na);
  await months.evaluate(el => el.scrollIntoView({ block: "center" }));
  if (width === 1440) await months.press("Enter"); else await months.tap();
  await expect(months).toHaveAttribute("aria-pressed", "true");
  await expect(card.locator("strong")).toHaveText(na);
  await expect(card).toContainText(fr ? "Historique ajusté vérifié insuffisant" : "Insufficient verified adjusted history");
  await expect(volatility).toContainText(na);
  await expect(card).not.toContainText("/206");
  await expect(card).not.toContainText("2026-12-29");
  expect([calls, composite]).toEqual([4, 0]);
  await page.clock.fastForward(31_000);
  await expect(card).toHaveCount(0);
  await page.clock.fastForward(61_000);
  expect([calls, composite]).toEqual([5, 0]);
});
