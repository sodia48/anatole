import { expect, test } from "@playwright/test";

for (const lang of ["fr", "en"]) test("Independent Canadian context · " + lang, async ({ page }, info) => {
  const fr = lang === "fr", na = fr ? "N/D" : "N/A";
  const phone = info.project.name.includes("iphone");
  const width = phone ? 320 : info.project.name.includes("pixel") ? 375 : 1440;
  await page.setViewportSize({ width, height: 844 });
  await page.addInitScript(language => {
    localStorage.setItem("anatole.appearance-choice.v1", "1");
    localStorage.setItem("anatole.preferences.v0.4", JSON.stringify({
      language, theme: language === "fr" ? "light" : "dark", density: "comfortable",
      decimals: 2, defaultRange: "1y", defaultUniverse: "tsx60",
    }));
  }, lang);
  let context = 0, sentiment = 0, other = 0;
  await page.route("**/api/v1/discovery/psychology", route => {
    sentiment++;
    return route.fulfill({ status: 503, json: { detail: "fixture" } });
  });
  await page.route("**/api/v1/canada/overview**", route => { other++; return route.abort(); });
  await page.route("**/api/v1/canada/market-context**", route => {
    expect(new URL(route.request().url()).searchParams.get("lang")).toBe(lang);
    context++;
    if (context > 1) return route.fulfill({ status: 503, headers: { "cache-control": "no-store" }, json: { detail: "fixture" } });
    const rate = { label: fr ? "Canada 2 ans" : "Canada 2Y", value: 1.234567, unit: "%", period: "2026-12-29",
      published: null, stale: false, source: (fr ? "BdC" : "BoC") + " · V39051",
      url: "https://www.bankofcanada.ca/rates/interest-rates/canadian-bonds/" };
    const stat = { ...rate, label: fr ? "Inflation sur 12 mois" : "12-month inflation",
      value: 0, period: "2026-11", published: "2026-12-15", source: "StatCan · 18-10-0004-01",
      url: "https://www150.statcan.gc.ca/t1/tbl1/" + lang + "/tv.action?pid=1810000401" };
    return route.fulfill({ headers: { "cache-control": "no-store" }, json: {
      generated_at: new Date().toISOString(), refresh_after_seconds: 300, rows: [
        rate, { ...rate, source: "V39055", label: "Canada 10Y", value: 1.230567 },
        { ...rate, label: "10Y − 2Y", unit: "pp", value: -.004, source: "V39055 − V39051" },
        stat, { ...stat, label: fr ? "Chômage" : "Unemployment", value: null, published: null, period: null,
          source: "StatCan · 14-10-0287-03", url: "https://www150.statcan.gc.ca/t1/tbl1/" + lang + "/tv.action?pid=1410028703" },
      ],
    } });
  });
  await page.clock.install();
  await page.goto("/psychologie");
  await expect(page.locator(".sentiment-retry")).toBeVisible();
  expect([sentiment, context, other]).toEqual([1, 0, 0]);
  const panel = page.locator(".sentiment-economy");
  const title = panel.locator(":scope > summary");
  await expect(title).toContainText(fr ? "hors score" : "excluded from score");
  if (width < 400) await title.tap(); else await title.press("Enter");
  const rows = panel.locator("details");
  await expect(rows).toHaveCount(5);
  const rate = rows.nth(0).locator("summary");
  await expect(rate).toContainText(fr ? "1,23 %" : "1.23 %");
  await expect(rate).toContainText("2026-12-29");
  await expect(rows.nth(2).locator("b")).toHaveText(fr ? "−<0,01 pp" : "−<0.01 pp");
  await expect(rows.nth(3).locator("b")).toHaveText("0 %");
  await expect(rows.nth(4).locator("b")).toHaveText(na);
  if (width < 400) await rate.tap(); else await rate.press("Enter");
  await expect(rows.nth(0)).toContainText(fr ? "1,234567 %" : "1.234567 %");
  await expect(rows.nth(0)).toContainText(fr ? "Diffusion N/D" : "Released N/A");
  await rows.nth(3).locator("summary").press("Enter");
  await expect(rows.nth(3)).toContainText("2026-12-15");
  await expect(rows.nth(3).locator("a")).toHaveAttribute("href", /pid=1810000401$/);
  await expect(page.locator(".sentiment-value strong")).toHaveText(na);
  await expect(page.locator(".sentiment-factors")).toHaveCount(0);
  for (const w of phone ? [320, 390] : [width]) {
    await page.setViewportSize({ width: w, height: 844 });
    await panel.evaluate(el => el.scrollIntoView({block:"start"}));
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(2);
    await info.attach("context-" + lang + "-" + w, { body: await page.screenshot(), contentType: "image/png" });
  }
  expect([sentiment, context, other]).toEqual([1, 1, 0]);
  // Keep the panel mounted through its ordinary five-minute refresh.
  await page.clock.fastForward(301_000);
  await expect(panel.getByRole("status")).toHaveText(fr ? "Indisponible" : "Unavailable");
  await expect(rows).toHaveCount(0);
  await expect(panel).not.toContainText("V39051");
  await expect(page.locator(".sentiment-value strong")).toHaveText(na);
  await expect(page.locator(".sentiment-factors")).toHaveCount(0);
  expect([context, other]).toEqual([2, 0]);
});
