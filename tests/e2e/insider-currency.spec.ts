import { expect, test, type Page } from "@playwright/test";

test.beforeEach(async ({ page, locale }) => {
  await page.addInitScript((language) => {
    localStorage.setItem("anatole.preferences.v0.4", JSON.stringify({
      theme: "blue", language, density: "comfortable", decimals: 2,
      defaultRange: "1y", defaultUniverse: "tsx60",
    }));
    localStorage.setItem("anatole.appearance-choice.v1", "1");
  }, locale === "en-CA" ? "en" : "fr");
});

function trade(overrides: Record<string, unknown> = {}) {
  return {
    id: "shop-lutke-2026-09-09",
    ticker: "SHOP",
    company: "Shopify",
    market: "Canada",
    insider_name: "Lutke (Tobias Albin)",
    role: "CEO",
    transaction_type: "sell",
    transaction_label: "Vente au marché",
    transaction_code: "S",
    trade_date: "2026-09-09",
    filing_date: "2026-09-09",
    shares: 15_000,
    price: 129,
    price_currency: "USD",
    value: 1_935_000,
    value_currency: "USD",
    currency_source: "source",
    price_type: "market",
    classification_source: "provider_code",
    price_validation: "verified",
    price_validation_detail: "Prix cohérent avec SHOP (USD).",
    market_price_ranges: [
      { listing: "SHOP.TO", currency: "CAD", low: 174, high: 180 },
      { listing: "SHOP", currency: "USD", low: 127, high: 131 },
    ],
    holdings_after: 1_000_000,
    ownership: "Direct",
    unusual: true,
    source_name: "MarketBeat public",
    source_url: "https://www.marketbeat.com/stocks/TSE/SHOP/insider-trades/",
    official_verification_url: "https://www.sedi.ca/",
    official_source: false,
    regulatory_source_name: "SEDI",
    ...overrides,
  };
}

test("insider prices always show their currency or explicit uncertainty", async ({ page }) => {
  const trades = [
    trade(),
    trade({
      id: "td-unknown-currency",
      ticker: "TD",
      company: "Toronto-Dominion Bank",
      insider_name: "Jane Doe",
      shares: 100,
      value: 12_900,
      price_currency: null,
      value_currency: null,
      currency_source: "unknown",
      price_validation: "unavailable",
      price_validation_detail: null,
      market_price_ranges: [],
    }),
  ];
  await page.route("**/api/anatole/api/v1/discovery/insiders**", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      trades,
      summary: {
        transactions: 2,
        companies: 2,
        buys: 0,
        sells: 2,
        grants_and_exercises: 0,
        buy_value: 0,
        sell_value: 1_947_900,
        net_value: -1_947_900,
        buy_value_currency: null,
        sell_value_currency: null,
        net_value_currency: null,
        buy_ratio_percent: 0,
        unusual_transactions: 1,
      },
      sources: [],
      market: "Canada",
      requested_ticker: null,
      scanned_symbols: 2,
      generated_at: "2026-09-09T12:00:00Z",
      refresh_after_seconds: 900,
      message: null,
    }),
  }));
  await page.route("**/api/anatole/api/v1/discovery/ipo**", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      items: [],
      summary: { total: 0, canada: 0, united_states: 0, companies: 0, newly_listed: 0, regulatory_filings: 0 },
      sources: ["TMX", "SEC S-1", "SEC F-1"].map(source => ({
        source, status: "available", count: 0, verified_at: new Date().toISOString(), url: "https://example.invalid",
      })),
      generated_at: new Date().toISOString(),
      refresh_after_seconds: 1800,
      message: null,
    }),
  }));

  await page.goto("/ipo-insiders");
  await expect(page.getByText(/Aucun événement ne correspond/)).toBeVisible();
  await page.getByRole("button", { name: /Initiés Achats, ventes/i }).click();
  await expect(page.getByRole("heading", { name: /Mouvements récents/ })).toBeVisible();

  await expect(page.getByText(/129,00\s*USD/).first()).toBeVisible();
  await expect(page.getByText(/1,94\s*M\s*USD/).first()).toBeVisible();
  await expect(page.getByText(/129,00 — devise non fournie/).first()).toBeVisible();
  await expect(page.getByText(/9 sept\. 2026/).first()).toBeVisible();
  await expect(page.getByText(/8 sept\. 2026/)).toHaveCount(0);
  await expect(page.getByText(/^129\s*\$$/)).toHaveCount(0);
  await page.getByText("Détails de la transaction").first().click();
  await expect(page.getByText(/SHOP\.TO: 174,00–180,00 CAD/)).toBeVisible();
  await expect(page.getByText(/SHOP: 127,00–131,00 USD/)).toBeVisible();
  await expect(page.getByText("Prix cohérent avec SHOP (USD).")).toBeVisible();
  await expect(page.getByRole("combobox", { name: "MARCHÉ" }).locator("option:checked"))
    .toHaveText(/^Canada$/);
});

test("Canada keeps a valid preview on outage but never reuses it for another ticker", async ({ page }) => {
  await page.route("**/api/anatole/api/v1/discovery/insiders**", async route => {
    const query = new URL(route.request().url()).searchParams;
    const preview = query.get("scan_limit") === "8" && !query.has("ticker");
    const count = preview ? 1 : 0;
    await route.fulfill({ json: {
      trades: preview ? [trade({ source_name: "Yahoo Finance — source secondaire" })] : [],
      summary: {
        transactions: count, companies: count, buys: 0, sells: count, grants_and_exercises: 0,
        buy_value: 0, sell_value: null, net_value: null, buy_ratio_percent: 0, unusual_transactions: count,
      },
      sources: [
        { source: "MarketBeat public", status: "unavailable", count: 0, url: "https://www.marketbeat.com/" },
        { source: "Yahoo Finance", status: preview ? "available" : "unavailable", count, url: "https://finance.yahoo.com/" },
        { source: "SEDI — registre officiel", status: "available", count: 0, url: "https://www.sedi.ca/" },
      ],
      market: "Canada", requested_ticker: query.get("ticker"), scanned_symbols: Number(query.get("scan_limit")),
      generated_at: "2026-09-09T12:00:00Z", refresh_after_seconds: 900, message: null,
    } });
  });
  await page.goto("/insiders");
  await expect(page.getByText(/Actualisation impossible|Refresh failed/)).toBeVisible();
  await expect(page.getByText(/Source de secours|Fallback source/)).toBeVisible();
  await expect(page.getByText(/Lutke/).first()).toBeVisible();
  await page.getByPlaceholder("Ex. RY, SHOP, AAPL").fill("TD");
  await page.getByRole("button", { name: /^(Analyser|Analyze)$/ }).click();
  await expect(page.getByText(/Couverture automatisée indisponible|Automated coverage unavailable/)).toBeVisible();
  await expect(page.getByText(/Lutke/)).toHaveCount(0);
  await expect(page.getByText(/^0 transactions ·/)).toHaveCount(0);
});

test("Canada starts at 180 days, filters mixed currencies and clears the ticker for SEC filings", async ({ page }) => {
  const cad = trade({
    id: "td-buy", ticker: "TD", company: "Toronto-Dominion Bank", insider_name: "Camille Roy",
    transaction_type: "buy", transaction_label: "Achat", transaction_code: "P",
    shares: 10, price: 98.5, value: 985, price_currency: "CAD", value_currency: "CAD",
    price_validation_detail: null, market_price_ranges: [], unusual: false,
  });
  const olderSale = trade({ trade_date: "2026-07-01", filing_date: "2026-07-02" });
  const sec = trade({
    id: "apple-sec", ticker: "AAPL", company: "Apple", insider_name: "Alex Smith",
    market: "États-Unis", source_name: "SEC EDGAR", regulatory_source_name: "SEC EDGAR",
    official_source: true, classification_source: "regulatory_code",
    source_url: "https://www.sec.gov/Archives/edgar/data/320193/",
    official_verification_url: "https://www.sec.gov/Archives/edgar/data/320193/",
    price_validation_detail: null, market_price_ranges: [],
  });
  const requests: Record<string, string>[] = [];
  await page.route("**/api/anatole/api/v1/discovery/insiders**", async route => {
    const query = Object.fromEntries(new URL(route.request().url()).searchParams);
    requests.push(query);
    const us = query.market === "us";
    const tdOnly = !us && (query.days === "30" || query.ticker === "TD");
    const trades = us ? [sec] : tdOnly ? [cad] : [cad, olderSale];
    await route.fulfill({ json: {
      trades, market: us ? "États-Unis" : "Canada", requested_ticker: query.ticker ?? null,
      scanned_symbols: Number(query.scan_limit), sources: [],
      generated_at: "2026-09-09T12:00:00Z", refresh_after_seconds: 900, message: null,
      summary: {
        transactions: trades.length, companies: trades.length, buys: us ? 0 : 1, sells: tdOnly ? 0 : 1,
        grants_and_exercises: 0, buy_ratio_percent: us ? 0 : tdOnly ? 100 : 50,
        unusual_transactions: tdOnly ? 0 : 1, buy_value: us ? 0 : 985, sell_value: tdOnly ? 0 : 1_935_000,
        buy_value_currency: us ? null : "CAD", sell_value_currency: tdOnly ? null : "USD",
        net_value: us ? -1_935_000 : tdOnly ? 985 : null,
        net_value_currency: us ? "USD" : tdOnly ? "CAD" : null,
      },
    } });
  });
  await page.goto("/insiders");
  const market = page.getByRole("combobox", { name: "MARCHÉ" });
  const period = page.getByRole("combobox", { name: "PÉRIODE" });
  const type = page.getByRole("combobox", { name: "TRANSACTION" });
  const net = page.getByRole("article").filter({ hasText: "Flux net estimé" }).locator("strong");
  const ticker = page.getByPlaceholder("Ex. RY, SHOP, AAPL");
  await expect(market).toHaveValue("canada");
  await expect(period).toHaveValue("180");
  await expect(page.getByText(/2 transactions · 24 titres/)).toBeVisible();
  for (const scan_limit of ["8", "24"]) {
    expect(requests).toContainEqual(expect.objectContaining({ market: "canada", days: "180", scan_limit }));
  }
  await expect(page.getByText(/98,50\s*CAD/).first()).toBeVisible();
  await expect(page.getByText(/129,00\s*USD/).first()).toBeVisible();
  await expect(page.getByText(/Total indisponible/)).toBeVisible();
  await expect(net).toHaveText("—");
  await type.selectOption("buy");
  await expect(page.getByText("Camille Roy")).toBeVisible();
  await expect(page.getByText(/Lutke/)).toHaveCount(0);
  await type.selectOption("sell");
  await expect(page.getByText(/Lutke/)).toBeVisible();
  await expect(page.getByText("Camille Roy")).toHaveCount(0);
  await type.selectOption("all");
  await period.selectOption("30");
  await expect(net).toHaveText(/985\s*CAD/);
  await expect(page.getByText(/Total indisponible/)).toHaveCount(0);
  await ticker.fill(" td ");
  await page.getByRole("button", { name: "Analyser", exact: true }).click();
  await expect(page.getByText(/1 transactions? · 1 titre/)).toBeVisible();
  expect(requests).toContainEqual(expect.objectContaining({ market: "canada", days: "30", ticker: "TD" }));
  await market.selectOption("us");
  await expect(page.getByText("Alex Smith")).toBeVisible();
  await expect(ticker).toHaveValue("");
  await expect(page.getByText("Camille Roy")).toHaveCount(0);
  await expect(net).toHaveText(/-1,94\s*M\s*USD/);
  await expect(page.getByRole("link", { name: /^Officiel/ })).toHaveAttribute("href", sec.official_verification_url);
  expect(requests).toContainEqual(expect.objectContaining({ market: "us", days: "30" }));
  expect(requests.some(q => q.market === "us" && q.ticker)).toBe(false);
});

type IpoScenario = {
  rename?: boolean; epoch?: number; size?: number; precise?: boolean;
  mode?: "pending" | "rotation" | "failed" | "empty" | "offline" | "missing";
};

async function mockIpoPages(page: Page, state: IpoScenario = {}) {
  const epoch = state.epoch ?? Date.now() - 30_000;
  const us = {
    id: "sec-1", event_date: "2026-09-09T14:00:00Z", company: "Atlantic Devices", symbol: "ATLD",
    symbols: ["ATLD"], exchange: "NASDAQ", country: "États-Unis", event_type: "Dépôt réglementaire S-1",
    status: "Dossier déposé", instrument_type: "company", instrument_label: "Société",
    source_name: "SEC EDGAR", source_url: "https://www.sec.gov/search-filings",
    official: true, confidence_score: 95, focus_available: false, offer_price: null,
    offer_price_low: 11, offer_price_high: 13, offer_currency: "USD", offer_price_status: "range",
    offer_price_label: "Fourchette indicative", price_source_url: null,
  };
  const ca = {
    ...us, id: "tmx-1", event_date: "2026-09-09T00:00:00Z", company: "Énergie Boréale", symbol: "EBL",
    symbols: ["EBL", "EBL.WT"], exchange: "TSX", country: "Canada", event_type: "Nouvelle inscription",
    status: "Cotée", source_name: "TMX", source_url: "https://www.tsx.com/en/news/new-company-listings",
    offer_price: state.precise ? 1.234567 : 12, offer_price_low: null, offer_price_high: null, offer_currency: "CAD",
    offer_price_status: "final", offer_price_label: "Prix final",
  };
  // Fill the first page to place the Canadian company beyond offset 220.
  const funds = Array.from({ length: (state.size ?? 221) - 2 }, (_, i) => ({
    ...ca, id: "fund-" + i, company: "Fonds test " + i, symbol: "F" + i, symbols: ["F" + i],
    instrument_type: "etf", instrument_label: "ETF", offer_currency: "",
  }));
  const directory = [us, ...funds, ca];
  const offsets: number[] = [];
  await page.route("**/api/anatole/api/v1/discovery/ipo**", async route => {
    const query = new URL(route.request().url()).searchParams;
    const offset = Number(query.get("offset"));
    offsets.push(offset);
    if (state.mode === "offline" || (state.mode === "failed" && offset)) return route.fulfill({ status: 503, json: {} });
    const items = state.mode === "empty" || state.mode === "missing" ? [] : directory;
    const changing = state.mode === "failed" || state.mode === "rotation";
    const rows = items.slice(offset, offset + Number(query.get("limit"))).map(row => {
      if (row === ca && state.mode === "pending") return { ...row, offer_price_status: "pending", offer_price: null };
      if (row === us && changing && state.rename) return { ...row, company: "Nouvelle révision" };
      return row;
    });
    await route.fulfill({ json: {
      items: rows, total_available: items.length,
      summary: {
        total: rows.length, canada: rows.filter(row => row.country === "Canada").length,
        united_states: rows.some(row => row.id === us.id) ? 1 : 0, companies: rows.filter(row => row.instrument_type === "company").length,
        newly_listed: rows.filter(row => row.status === "Cotée").length, regulatory_filings: rows.some(row => row.id === us.id) ? 1 : 0,
      },
      sources: ["TMX", "SEC S-1", "SEC F-1"].map((source, i) => ({
        source, count: !items.length || i === 2 ? 0 : i ? 1 : items.length - 1, url: "https://example.invalid",
        status: state.mode === "missing" && i === 1 ? "unavailable" : "available",
        verified_at: state.mode === "missing" && i === 1 ? null : new Date(epoch).toISOString(),
      })), refresh_after_seconds: 1800, message: null,
      prices_pending: state.mode === "pending" ? 1 : 0,
      generated_at: new Date(epoch + (state.mode === "pending" ? 0 : !state.mode ? 1000
        : state.mode === "rotation" && offset ? 3000 : 2000)).toISOString(),
    } });
  });
  return offsets;
}

test("IPO filters include Canadian listings beyond the first page and keep US filing prices", async ({ page }) => {
  const offsets = await mockIpoPages(page);
  await page.goto("/ipo");
  const canadian = page.getByRole("article").filter({ hasText: "Énergie Boréale" });
  const us = page.getByRole("article").filter({ hasText: "Atlantic Devices" });
  const country = page.getByRole("combobox", { name: "PAYS" });
  const type = page.getByRole("combobox", { name: "TYPE" });
  const search = page.getByRole("textbox", { name: "Rechercher dans le radar IPO" });
  await expect(canadian).toBeVisible();
  expect(offsets).toContain(220);
  await expect(page.getByText(/Liste partielle/)).toHaveCount(0);
  await expect(page.getByRole("article").filter({ hasText: "Événements" }).locator("strong")).toHaveText("221");
  await expect(canadian).toContainText(/9 sept\. 2026/);
  await expect(canadian).toContainText(/12,00\s*CAD/);
  await expect(us).toContainText(/11,00\s*USD\s*–\s*13,00\s*USD/);
  await type.selectOption("company");
  await country.selectOption("Canada");
  await expect(us).toHaveCount(0);
  await search.fill("ebl.wt");
  await expect(canadian).toBeVisible();
  await search.fill("F218");
  await expect(canadian).toHaveCount(0);
  await expect(page.getByText("Fonds test 218")).toHaveCount(0);
  await type.selectOption("etf");
  await expect(page.getByRole("article").filter({ hasText: "Fonds test 218" }))
    .toContainText(/12,00\s*— devise non fournie/);
  await type.selectOption("company");
  await search.clear();
  await country.selectOption("États-Unis");
  await expect(canadian).toHaveCount(0);
  await expect(us.getByRole("link", { name: /Source officielle/ })).toHaveAttribute("href", /www\.sec\.gov/);
});

test("IPO keeps the first page and flags a partial list when the snapshot changes", async ({ page }) => {
  const offsets = await mockIpoPages(page, { mode: "rotation" });
  await page.goto("/ipo");
  await expect(page.getByText(/Liste partielle/)).toBeVisible();
  expect(offsets).toContain(220);
  await expect(page.getByRole("heading", { name: "Atlantic Devices" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Énergie Boréale" })).toHaveCount(0);
});

test("IPO fills a cold incomplete directory automatically after page two recovers", async ({ page }) => {
  const state: IpoScenario = { mode: "failed" };
  await mockIpoPages(page, state);
  await page.goto("/ipo");
  await expect(page.getByText(/Liste partielle/)).toBeVisible();
  const cards = page.locator("[data-ipo-id]");
  await expect(cards).toHaveCount(220);
  state.mode = undefined;
  await expect(cards).toHaveCount(221);
  await expect(page.getByText(/Liste partielle/)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Énergie Boréale" })).toBeVisible();
});

for (const mode of ["failed", "rotation"] as const) {
  test(`IPO keeps a dated complete directory on ${mode} of the second page`, async ({ page }) => {
    const state: IpoScenario = {};
    const offsets = await mockIpoPages(page, state);
    await page.goto("/ipo");
    const cards = page.locator("[data-ipo-id]");
    await expect(cards).toHaveCount(221);
    const stamp = await page.locator("time[datetime]").first().getAttribute("datetime");
    const initial = offsets.length;
    state.rename = true;
    state.mode = mode;
    await page.reload();
    await expect.poll(() => offsets.slice(initial).includes(220)).toBe(true);
    await expect(page.getByText(/Dernière liste complète conservée/)).toBeVisible();
    await expect(cards).toHaveCount(221);
    await expect(page.locator("time[datetime]").first()).toHaveAttribute("datetime", stamp!);
    await expect(page.getByRole("heading", { name: "Nouvelle révision" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Énergie Boréale" })).toBeVisible();
  });
}

test("IPO first navigation from cockpit includes all instruments and fills prices in place", async ({ page, isMobile }, info) => {
  const state: IpoScenario = { mode: "pending", size: 405 };
  const offsets = await mockIpoPages(page, state);
  await page.goto("/cockpit");
  expect(offsets).toHaveLength(0);
  const link = page.locator('a[href="/ipo-insiders"]:visible').first();
  if (isMobile) {
    const menu = page.getByRole("button", { name: /menu|navigation/i }).first();
    await menu.click();
  }
  const start = Date.now();
  await link.click();
  const cards = page.locator("[data-ipo-id]");
  await expect(cards).toHaveCount(405);
  console.log("first-click-405-ms", Date.now() - start, offsets);
  await info.attach("first", { contentType: "image/png", body: await page.screenshot() });
  expect(new Set(await cards.evaluateAll(rows => rows.map(r => r.getAttribute("data-ipo-id")))).size).toBe(405);
  await expect(page.getByRole("combobox", { name: "TYPE" })).toHaveValue("all");
  const country = page.getByRole("combobox", { name: "PAYS" });
  await country.selectOption("Canada");
  const search = page.getByRole("textbox", { name: "Rechercher dans le radar IPO" });
  await search.fill("EBL.WT");
  const company = page.locator('[data-ipo-id="tmx-1"]');
  await expect(company).toContainText("En attente");
  await company.scrollIntoViewIfNeeded();
  const scroll = await page.evaluate(() => window.scrollY);
  state.mode = undefined;
  await expect(company).toContainText(/12,00\s*CAD/);
  await expect(country).toHaveValue("Canada");
  await expect(search).toHaveValue("EBL.WT");
  expect(Math.abs(await page.evaluate(() => window.scrollY) - scroll)).toBeLessThan(80);
  await page.goto("/ipo");
  await expect(cards).toHaveCount(405);
  await expect(company).toContainText(/12,00\s*CAD/);
});

test("IPO verified empty list replaces the previous directory with a true zero", async ({ page }) => {
  const state: IpoScenario = {};
  await mockIpoPages(page, state);
  await page.goto("/ipo");
  await expect(page.locator("[data-ipo-id]")).toHaveCount(221);
  state.mode = "empty";
  await page.reload();
  await expect(page.getByRole("article").filter({ hasText: "Événements" }).locator("strong")).toHaveText("0");
  await expect(page.locator("[data-ipo-id]")).toHaveCount(0);
  await expect(page.getByText(/Liste partielle/)).toHaveCount(0);
});

test.describe("IPO with English preferences", () => {
  test.use({ locale: "en-CA" });

  test("first visit loads each page once during language hydration", async ({ page }) => {
    const offsets = await mockIpoPages(page);
    await page.goto("/ipo");
    await expect(page.getByRole("combobox", { name: "COUNTRY" })).toHaveValue("all");
    await expect(page.locator("[data-ipo-id]")).toHaveCount(221);
    await expect(page.locator('[data-ipo-id="tmx-1"]')).toContainText(/12[.]00\s*CAD/);
    expect(offsets).toEqual([0, 220]);
  });
});

test("IPO automatic recovery distinguishes unavailable and verified zero on a cold connection", async ({ page }) => {
  await page.clock.install();
  const state: IpoScenario = { mode: "offline" };
  await mockIpoPages(page, state);
  await page.goto("/ipo");
  const total = page.getByRole("article").filter({ hasText: "Événements" }).locator("strong");
  await expect(page.getByText(/Le radar IPO est indisponible/)).toBeVisible();
  await expect(total).toHaveText("—");
  state.mode = "missing";
  await expect(page.getByText("Sources IPO indisponibles.")).toBeVisible();
  await expect(page.getByText(/Le radar IPO est indisponible/)).toHaveCount(0);
  await expect(total).toHaveText("—");
  state.mode = "empty";
  await page.clock.fastForward(61000);
  await expect(total).toHaveText("0");
  await expect(page.getByText(/Aucun événement ne correspond/)).toBeVisible();
});

for (const language of ["fr", "en"] as const) test.describe("IPO recovery " + language, () => {
  test.use({ locale: language + "-CA" });
  test("IPO failed probe expires a retained 405-row revision and restores filters " + language, async ({ page }, info) => {
    const epoch = Date.parse("2026-11-17T09:00:00Z");
    await page.clock.install({ time: new Date(epoch + 359 * 60000) });
    const state: IpoScenario = { mode: "pending", epoch, size: 405 };
    const offsets = await mockIpoPages(page, state);
    await page.goto("/ipo");
    const cards = page.locator("[data-ipo-id]");
    await expect(cards).toHaveCount(405);
    expect(offsets).toEqual([0, 220]);
    const country = page.getByRole("combobox", { name: /PAYS|COUNTRY/ });
    await country.selectOption("Canada");
    const type = page.getByRole("combobox", { name: "TYPE" });
    await type.selectOption("company");
    const search = page.getByRole("textbox", { name: /radar IPO|IPO radar/i });
    await search.fill("EBL.WT");
    await expect(cards).toHaveCount(1);
    state.mode = "offline";
    await page.clock.fastForward(5100);
    await expect(page.getByText(/Dernière liste complète conservée|Last complete list retained/)).toBeVisible();
    await expect(cards).toContainText(/Indisponible|Unavailable/);
    await expect(page.getByText(/Prix en vérification|Prices being checked/)).toHaveCount(0);
    expect(offsets).toEqual([0, 220, 0]);
    await page.clock.fastForward(44000);
    await expect(cards).toHaveCount(1);
    expect(offsets).toHaveLength(3);
    await page.clock.fastForward(12000);
    await expect(cards).toHaveCount(0);
    await expect(page.getByRole("article").filter({ hasText: /Événements|Events/ }).locator("strong")).toHaveText("—");
    // Rebuild the fixture with the new publication time, without changing the page.
    await page.unroute("**/api/anatole/api/v1/discovery/ipo**");
    const recovered = await mockIpoPages(page, { size: 405, epoch: epoch + 6 * 3600000 });
    await page.clock.fastForward(61000);
    await expect(cards).toContainText(/12[.,]00\s*CAD/);
    expect(recovered).toEqual([0, 220]);
    await expect(country).toHaveValue("Canada");
    await expect(type).toHaveValue("company");
    await expect(search).toHaveValue("EBL.WT");
    await info.attach("recovery", { contentType: "image/png", body: await page.screenshot() });
  });
});

for (const language of ["fr", "en"] as const) test.describe("IPO amount precision " + language, () => {
  test.use({ locale: language + "-CA" });
  test("exact values stay linked to the filing and are available on demand", async ({page, isMobile}, info) => {
    const fr = language === "fr";
    const offsets = await mockIpoPages(page, {size: 2, precise: true});
    const observed = trade({
      id: "fixture-precision", ticker: "FXT", company: "Test instrument", insider_name: "Fixture",
      price: -0.004, price_currency: " ", currency_source: "unknown", price_validation: "unavailable",
      price_validation_detail: null, shares: 1.234567, value: 1_935_000.12345, value_currency: "CAD",
      source_name: "Fixture", source_url: "https://example.invalid/fixture", official_verification_url: "https://example.invalid/registry",
      market_price_ranges: [{listing:"FXT", low:1.23456, high:2, currency:"USD"}],
    });
    await page.route("**/api/anatole/api/v1/discovery/insiders**", route => route.fulfill({json: {
      trades:[observed], sources:[], market:"Canada", requested_ticker:null, scanned_symbols:1,
      generated_at:new Date().toISOString(), refresh_after_seconds:900, message:null,
      summary: {transactions:1, companies:1, buys:0, sells:1, grants_and_exercises:0,
        buy_value:0, sell_value:observed.value, net_value:-98765, buy_value_currency:"CAD",
        sell_value_currency:null, net_value_currency:" ", buy_ratio_percent:0.004, unusual_transactions:1},
    }}));
    await page.goto("/ipo-insiders");
    const card = page.locator('[data-ipo-id="tmx-1"]');
    const range = page.locator('[data-ipo-id="sec-1"]');
    const control = page.getByRole("checkbox", { name: fr ? "Valeurs exactes" : "Exact values" });
    const toggle = async () => isMobile ? control.tap() : control.press("Space");
    await expect(card).toContainText(fr ? "1,23 CAD" : "1.23 CAD");
    await expect(card).toContainText(fr ? "Prix IPO final" : "Final IPO price");
    await expect(range).toContainText(fr ? "Fourchette indicative" : "Indicative range");
    await expect(control).not.toBeChecked();
    await toggle();
    await expect(card).toContainText(fr ? "1,234567 CAD" : "1.234567 CAD");
    await expect(card.locator('a[href="https://www.tsx.com/en/news/new-company-listings"]')).toBeVisible();
    await toggle();
    await expect(card).not.toContainText(/1[,.]234567/);
    expect(offsets).toEqual([0]);
    await page.getByRole("navigation", {name:fr ? "Sections IPO et initiés" : "IPO and insider sections"})
      .getByRole("button", {name:fr ? /Initiés/ : /Insiders/}).click();
    await expect(page.getByText(fr ? "1,23" : "1.23", {exact:true})).toBeVisible();
    await expect(page.locator("strong").filter({hasText:fr ? /−<0,01 — devise non fournie/ : /−<0\.01 — currency unavailable/})).toBeVisible();
    await expect(page.getByText(fr ? /Total indisponible/ : /No total for missing/)).toBeVisible();
    await expect(page.getByText(fr ? "<0,01 %" : "<0.01 %", {exact:true})).toBeVisible();
    await toggle();
    await expect(page.getByText(fr ? "1,234567" : "1.234567", {exact:true})).toBeVisible();
    await expect(page.getByText(fr ? /1\s935\s000,12345 CAD/ : /1,935,000\.12345 CAD/)).toBeVisible();
    await page.getByText(fr ? "Détails de la transaction" : "Transaction details").click();
    await expect(page.getByText(fr ? /FXT: 1,23456–2 USD/ : /FXT: 1\.23456–2 USD/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await info.attach("filing-precision-" + language,{body:await page.screenshot(),contentType:"image/png"});
  });
});
