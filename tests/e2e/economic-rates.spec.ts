import { expect, test, type Page } from "@playwright/test";

// Deterministic provider responses only for local and CI tests. Do not rely on live quotes.
const days = Array.from({ length: 42 }, (_, i) => new Date(Date.UTC(2025, 0, i + 1)).toISOString().slice(0, 10));
const web = "/taux-obligations/marches?view=";
const official = "https://www.bankofcanada.ca/rates/interest-rates/canadian-bonds/";
const terms = ["1M","3M","6M","1Y","2Y","3Y","5Y","7Y","10Y","Long"];
const series = (id: string, latest: number, monthly = false) => ({
  id, latest, source: "Bank of Canada", url: official, unit: "%", frequency: monthly ? "monthly" : "daily",
  history: (monthly ? ["2024-12-01","2025-01-01","2025-02-01"] : days)
    .map((day, i, list) => [day, latest - (list.length - i - 1) / 100]),
  date: monthly ? "2025-02-01" : days.at(-1), checked_at: "2025-02-12", freshness: "delayed",
  changes: { "1M": { from: "2025-01-10", value: latest - 0.32, bps: 32 },
    "1D": { from: "2025-02-10", value: latest - 0.01, bps: 1 } },
});
const ca = Object.fromEntries(terms.map((key,i) => [key, series(key, 2 + i / 10)]));
const us = Object.fromEntries(terms.map((key,i) => [key, series(key, 3 + i / 10)]));
const payloads: Record<string,unknown> = {
  "bond-funds": { status: "available", funds: { XBB: { metrics: {
    quality: {status:"available", as_of:"2025-02-10", value:{AAA:77}, unit:"%"},
    distributions: {status:"available", as_of:"2025-02-11", unit:"CAD/unit", value:{
      basis:"cash_per_split_adjusted_unit", complete_from:"2023-01-01",
      payments:[{ex_date:"2025-01-10",pay_date:"2025-01-20",cash:.12,reinvest_price:24}],
    }},
  }}}},
  rates: {series: {...ca, Policy: series("Policy", 2.5), "Real Long": series("RRB", 1),
    CPI: series("CPI", 2, true), InflationSpread: series("gap", 1.9, true)}, crossings: []},
  "zero-coupon": {series: {"30Y": series("ZC3000YR",3.6)}},
  decisions: {url: official, decisions: [{date: "2025-01-29", rate: 3, change_bps: -25,
    url: official, reaction_bps: {"10Y": -8}, previous: {"10Y":"2025-01-28"}}],
    upcoming: [{date:"2027-01-27", report:true, url: official}], reaction_url: official},
  spreads: {series: {"10Y-2Y": {...series("10Y-2Y",40), unit: "bp", urls:[official,official],
    stats: {mean: 39.795,max: 40,min:39.59,percentile:100}}}},
  international: {countries:{CA:{series:ca},US:{series:us}},monthly:{
    CA:{...series("CA",3,true),currency:"CAD"},US:{...series("US",4,true),currency:"USD"},
    FR:{...series("FR",2.75,true),currency:"EUR"}}},
};

test.beforeEach(async ({page}) => {
  await page.route("**/api/anatole/api/v1/fixed-income/**", async route => {
    const key = new URL(route.request().url()).pathname.split("/").at(-1)!;
    if (!payloads[key]) return route.fallback();
    return route.fulfill({json:payloads[key]});
  });
  await page.route("**/api/anatole/api/v1/discovery/etfs/*/history?*", async route => {
    const url = new URL(route.request().url());
    const ticker = url.pathname.split("/").at(-2)!;
    await route.fulfill({json:{ticker, normalized_symbol:ticker+".TO", status:"available", native_currency:"CAD",
      currency:"CAD", range:url.searchParams.get("range"), return_basis:"price", interval:"1d",
      points:days.map((timestamp,i)=>({timestamp,close:24+0.02*i}))}});
  });
});

async function open(page: Page, view: string) {
  await page.goto(web+view, {waitUntil:"domcontentloaded"});
  const panel=page.locator("[data-lab-panel]");
  await expect(panel.locator("section.panel").first()).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  return panel;
}

test("la sensibilité relie les 25 chocs et conserve les unités au clavier",async ({page})=>{
  const panel=await open(page,"risk");
  const price=panel.locator(".viz svg path[stroke-linejoin]");
  await expect(price).toHaveAttribute("d",/^M[^M]+$/);
  expect((await price.getAttribute("d"))?.match(/L/g)).toHaveLength(24);
  const slider=panel.locator(".viz input[type=range]");
  await slider.press("Home");
  await expect(slider).toHaveAttribute("aria-valuetext",/-300 pb.*CAD/);
  await slider.press("ArrowRight");
  await expect(slider).toHaveAttribute("aria-valuetext",/-275 pb.*CAD/);
});

test("la zone de lecture reste visible sous la courbe",async ({page,browserName,hasTouch})=>{
  const panel=await open(page,"curve");
  const plot=panel.locator('[data-fi="plot"]');
  const chart=plot.locator("svg[role=slider]");
  await chart.press("End");
  const geometry=await plot.evaluate(el=>{
    const svg=el.querySelector("svg")!.getBoundingClientRect();
    const tip=el.querySelector("output")!.getBoundingClientRect();
    return {height:svg.height,clearance:tip.top-svg.bottom,width:tip.right-document.documentElement.clientWidth};
  });
  expect(geometry.height).toBeGreaterThanOrEqual(320);
  expect(geometry.clearance).toBeGreaterThanOrEqual(0);
  expect(geometry.width).toBeLessThanOrEqual(1);
  await expect(plot.locator("output")).toContainText("Long terme");

  // A tap or a programmatic scroll would miss a trapped vertical touch gesture.
  if (browserName === "chromium" && hasTouch) {
    await chart.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
    const box=await chart.boundingBox();
    if (!box) throw new Error("Missing curve");
    const session=await page.context().newCDPSession(page);
    try {
      const start=await page.evaluate(()=>scrollY);
      const x=box.x+box.width/2,y=box.y+box.height/2;
      await session.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y}]});
      for(let step=1;step<=8;step++){
        await session.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x,y:y-step*16}]});
      }
      await session.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
      await expect.poll(()=>page.evaluate(()=>scrollY)).toBeGreaterThan(start+40);
    } finally {
      await session.detach();
    }
  }
});

test("dated curves, keyboard, CSV and heatmap",async ({page})=>{
  const panel=await open(page,"curve");
  await expect(panel.locator('[data-fi="zero"]')).toContainText("30");
  const chart=panel.locator('svg[role="slider"]');
  await chart.press("Home");
  await expect(chart).toHaveAttribute("aria-valuenow","1");
  await panel.locator('[name="scrub"]').press("Home");
  await expect(panel.locator('[name="close"]')).toHaveValue(days[0]);
  await panel.locator('[data-fi="play"]').click();
  await expect(panel.locator('[name="close"]')).not.toHaveValue(days[0]);
  await panel.locator('[data-fi="play"]').click();
  await expect(panel.locator('[data-fi="play"]')).toHaveAttribute("aria-pressed","false");
  const download=page.waitForEvent("download");
  await panel.locator('[data-export]').click();
  expect((await download).suggestedFilename()).toContain("Anatole-CA-");
  await open(page,"heatmap");
  await panel.locator('[name="heat"]').selectOption("1D");
  await panel.locator(".fi-cell").first().click();
  await expect(panel.locator('[data-fi="tip"]')).toContainText("2025-02-10");
});

test("comparable international and real rates",async ({page})=>{
  const panel=await open(page,"international");
  await expect(panel.locator('[data-fi="dif"]')).toContainText("-100");
  await panel.locator('[name="countryB"]').selectOption("FR");
  await expect(panel.locator('[data-fi="diff"]')).toContainText("25");
  await open(page,"real");
  await panel.locator('[name="nominal"]').selectOption("1M");
  await expect(panel.locator('[data-fi="imp"] .stat').last().locator("strong")).toHaveText("0 %");
});

test("policy decisions and spread distribution",async ({page})=>{
  const panel=await open(page,"decisions");
  await panel.locator('[name="move"]').selectOption("down");
  await expect(panel.locator('[data-fi="events"]')).toContainText("-25");
  await expect(panel.locator('[data-fi="events"]')).toContainText("-8");
  await open(page,"spreads");
  await expect(panel.locator('[data-fi="stats"]')).toContainText("100 %");
});

test("bond ETFs, matching closes and labelled duration simulation",async ({page})=>{
  const panel=await open(page,"funds");
  await expect(panel.locator('[data-price]')).toContainText("XBB");
  await expect(panel.locator('[data-results]')).toContainText("AAA 77 %");
  await expect(panel.locator('[data-analysis]')).toContainText("50 CAD");
  await expect(panel.locator('input[name="ticker"]')).toHaveCount(10);
  const card=panel.locator('[data-symbol="XBB"]');
  await card.locator("summary").click();
  await card.locator('[name="asOf"]').fill("2025-01-29");
  await card.locator('[name="duration"]').fill("5");
  await panel.locator("[data-calculate]").click();
  await expect(panel.locator('[data-analysis]')).toContainText("-500 CAD");
});

for (const language of ["fr","en"]) {
  test("RateWatch · " + language + " · navigation, units, keyboard and CSV", async ({page}) => {
    await page.addInitScript(lang => {
      localStorage.setItem("anatole.preferences.v0.4", JSON.stringify({language:lang,theme:lang==="fr"?"dark":"blue"}));
    }, language);
    const panel=await open(page,"decisions");
    const heading=page.locator(".eco-lab h1");
    await expect(heading).toHaveAttribute("translate","no");
    await expect(heading).toHaveText(/Politique monétaire/);
    await expect(heading).toHaveText(/Monetary policy/);
    await expect(page.locator("html")).toHaveAttribute("data-language",language);
    const action=panel.locator("[data-fi=events] article h3").first();
    await expect(action).toHaveAttribute("translate","no");
    await expect(action).toContainText(language==="fr"?"Baisse":"Cut");
    await expect(action).toContainText(language==="fr"?"pb":"bp");
    await panel.locator("[name=move]").selectOption("up");
    await expect(panel.locator("[data-export]")).toBeDisabled();
    await panel.locator("[name=move]").selectOption("down");
    const download=page.waitForEvent("download");
    await panel.locator("[data-export]").press("Enter");
    expect((await download).suggestedFilename()).toContain("Anatole-BoC");
    // The server renders a link to the Bank when the API is still on the previous release.
    await expect(page.locator("#ratewatch, .rw-fallback a").first()).toBeVisible();
    const dates=page.locator("#ratewatch .rw-dates a");
    if(await dates.count()>1) {
      const link=dates.nth(1);
      const destination=await link.getAttribute("href");
      expect(destination).toMatch(/meeting=\d{4}-\d{2}-\d{2}#ratewatch$/);
      await link.press("Enter");
      const current = page.locator("main #ratewatch");
      await expect(current.locator(".rw-dates [aria-current=date]")).toHaveAttribute("href", destination!);
      await page.waitForLoadState("load");
      // React may still hold a hidden streaming copy outside main.
      const openLinks = page.locator(".rw-open");
      await expect(openLinks.filter({ visible: true })).toHaveCount(1);
      await expect(openLinks.and(page.getByRole("link"))).toHaveCount(1);
      await current.locator(".rw-open").and(page.getByRole("link")).click();
      await expect(page).toHaveURL(/detail=1#rw-more$/);
      await expect(page.locator("#rw-more td").first()).toHaveCSS("font-size","14px");
      expect(await page.locator("#rw-more tr > :first-child").evaluateAll(cells =>
        cells.every(cell=>cell.scrollWidth<=cell.clientWidth+1))).toBe(true);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    }
  });
}
