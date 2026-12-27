import { expect, test } from "@playwright/test";

test("commodity selection stays responsive and ignores an obsolete chain", async ({ page }, testInfo) => {
  let releaseGold!: () => void;
  let markGoldRequested!: () => void;
  const goldGate = new Promise<void>((resolve) => { releaseGold = resolve; });
  const goldRequested = new Promise<void>((resolve) => { markGoldRequested = resolve; });
  const generated = "2026-10-27T12:00:00Z";
  await page.route("**/api/anatole/api/v1/options/universe?**", (route) => {
    const market = new URL(route.request().url()).searchParams.get("market");
    return route.fulfill({ json: { market, items: market === "commodities" ? [
      { symbol: "GC", name: "Gold", market, category: "Metals", exchange: "TEST", provider_symbol: "GC", source_url: null },
      { symbol: "RB", name: "RBOB Gasoline", market, category: "Energy", exchange: "TEST", provider_symbol: "RB", source_url: null },
    ] : [], source_statuses: [], generated_at: generated, refresh_after_seconds: 21600 } });
  });
  await page.route("**/api/anatole/api/v1/options/chain?**", async (route) => {
    const query = new URL(route.request().url()).searchParams;
    const market = query.get("market");
    const symbol = query.get("symbol") ?? "";
    if (market === "commodities" && symbol === "GC") {
      markGoldRequested();
      await goldGate;
    }
    const hasContract = market === "commodities" && symbol === "RB";
    const expiry = "2027-11-25";
    const contracts = hasContract && (!query.get("expiration") || query.get("expiration") === expiry) ? [{
      symbol: "RB-fixture-C", underlying: "RB", market, contract: "RBZ27", side: "call", strike: 2.5,
      expiration: expiry, exchange: "TEST", bid: null, ask: null, last: 0.1, change: null,
      percent_change: null, volume: null, open_interest: 0, implied_volatility: null,
      delta: null, gamma: null, theta: null, vega: null, in_the_money: null, source: "fixture", delayed: true,
    }, {
      symbol: "RB-fixture-P", underlying: "RB", market, contract: "RBZ27", side: "put", strike: 2.5,
      expiration: expiry, exchange: "TEST", bid: 0.2, ask: 0.3, last: 0.25, change: null,
      percent_change: null, volume: 10, open_interest: 0, implied_volatility: null,
      delta: null, gamma: null, theta: null, vega: null, in_the_money: null, source: "fixture", delayed: true,
    }] : [];
    const body = { market, symbol, provider_symbol: symbol, name: symbol === "RB" ? "RBOB Gasoline" : symbol,
      category: "Energy", exchange: "TEST", underlying_price: null, requested_expiration: query.get("expiration"),
      expirations: hasContract ? [expiry] : [], contracts,
      analytics: { contract_count: contracts.length, call_count: contracts.length, put_count: 0,
        call_volume: null, put_volume: null, call_open_interest: null, put_open_interest: null,
        put_call_volume_ratio: null, put_call_open_interest_ratio: null, atm_implied_volatility: null, max_pain_estimate: null },
      source_statuses: [{ source: "fixture", status: "partial", detail: "Synthetic delayed snapshot" }],
      generated_at: generated, refresh_after_seconds: 21600, stale: hasContract };
    await route.fulfill({ json: body }).catch(() => undefined);
  });
  await page.goto("/options", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "RY · RY" })).toBeVisible();
  await page.getByRole("button", { name: "Matières premières", exact: true }).click();
  await goldRequested;
  await page.getByLabel("Sous-jacent / racine").fill("RB");
  const rb = page.getByRole("button", { name: /RB RBOB Gasoline/ });
  await expect(rb).toBeVisible();
  await rb.click();
  await expect(page.getByRole("heading", { name: "RB · RBOB Gasoline" })).toBeVisible();
  await expect(page.locator(".op-terminalQuote small")).toContainText("Instantané périmé");
  await expect(page.getByRole("button", { name: /CALL 2,5/ })).toContainText("N/D");
  await expect(page.getByRole("button", { name: /CALL 2,5/ })).toContainText("Prix fourni*");
  await expect(page.getByRole("button", { name: /PUT 2,5/ })).toContainText("OI 0");
  await expect(page.getByText("Max pain estimé")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Chaîne d'options" })).toBeVisible();
  await page.getByRole("button", { name: /PUT 2,5/ }).click();
  await expect(page.getByRole("complementary", { name: "Détails du contrat" })).toContainText("RB-fixture-P");
  await page.getByText("Filtres de chaîne").click();
  await page.getByLabel("Volume minimum").fill("1");
  await expect(page.getByRole("button", { name: /CALL 2,5/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /PUT 2,5/ })).toBeVisible();
  releaseGold();
  if (testInfo.project.name !== "desktop-chromium") await page.getByRole("button", { name: "Filtres", exact: true }).click();
  await page.getByLabel("Échéance").selectOption("2027-11-25");
  await expect(page.getByRole("heading", { name: "RB · RBOB Gasoline" })).toBeVisible();
  await expect(page.getByText("2027-11-25 · RBZ27", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Vue avancée" }).click();
  const hydrated = page.waitForResponse((response) => response.url().includes("/options/chain?") &&
    new URL(response.url()).searchParams.get("market") === "tsx");
  await page.reload({ waitUntil: "domcontentloaded" });
  await hydrated;
  await page.getByRole("button", { name: "Matières premières", exact: true }).click();
  await expect(page.getByRole("heading", { name: "RB · RBOB Gasoline" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Vue compacte" })).toHaveAttribute("aria-pressed", "true");
  await page.getByText("Filtres de chaîne").click();
  await expect(page.getByLabel("Volume minimum")).toHaveValue("1");
  await expect(page.getByRole("button", { name: /CALL 2,5/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /PUT 2,5/ })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("options-rb-synthetic.png"), fullPage: true });
});

test("an options universe error remains visible when the chain succeeds", async ({ page }) => {
  await page.route("**/api/anatole/api/v1/options/universe?**", (route) =>
    route.fulfill({ status: 503, json: { detail: "Univers temporairement indisponible" } }));
  await page.route("**/api/anatole/api/v1/options/chain?**", (route) => route.fulfill({ json: {
    market: "tsx", symbol: "RY", provider_symbol: "RY", name: "Royal Bank", category: "Banks", exchange: "TEST",
    underlying_price: null, requested_expiration: null, expirations: [], contracts: [], analytics: null,
    source_statuses: [], generated_at: "2026-10-27T12:00:00Z", refresh_after_seconds: 21600, stale: false,
  } }));
  await page.goto("/options");
  await expect(page.getByRole("heading", { name: "RY · Royal Bank" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Univers temporairement indisponible");
});

for (const language of ["fr", "en"]) {
  test("TSX chain retry, provenance, strict scope and expiry · " + language, async ({ page }, info) => {
    const fr = language === "fr";
    const unknown = fr ? "N/D" : "N/A";
    const issued = "2026-12-27T16:44:00Z";
    const expirations = ["2027-01-15", "2027-02-19"];
    const requests: string[] = [];
    let mode: "unavailable" | "partial" | "stale" | "wrong" | "slow" = "unavailable";
    let release!: () => void;
    const slow = new Promise<void>(resolve => { release = resolve; });
    await page.clock.install({ time: new Date(issued) });
    await page.addInitScript(language => {
      localStorage.setItem("anatole.preferences.v0.4", JSON.stringify({
        theme: "blue", language, density: "comfortable", decimals: 2, defaultRange: "1y", defaultUniverse: "tsx60",
      }));
    }, language);
    await page.route("**/api/anatole/api/v1/options/universe?**", route =>
      route.fulfill({ json: { market: "tsx", items: [], source_statuses: [], generated_at: issued } }));
    await page.route("**/api/anatole/api/v1/options/chain?**", async route => {
      const params = new URL(route.request().url()).searchParams;
      const symbol = params.get("symbol");
      const expiration = params.get("expiration");
      const state = mode;
      requests.push(symbol + "/" + (expiration ?? "-"));
      if (state === "slow") await slow;
      const contracts = state === "unavailable" ? [] : [{
        symbol: symbol + "-C", underlying: symbol, market: "tsx", side: "call", strike: 100, contract: null,
        expiration: state === "wrong" ? expirations[1] : expiration ?? expirations[0],
        last: 1, bid: 1, ask: 2, volume: 0, open_interest: 0, source: "Fixture", delayed: true,
      }];
      await route.fulfill({ json: {
        symbol, provider_symbol: symbol, name: "Synthetic", market: "tsx", exchange: "Fixture",
        requested_expiration: expiration, expirations, contracts, analytics: { contract_count: contracts.length || null },
        underlying_price: null, status: state === "stale" ? "stale" : contracts.length ? "partial" : "unavailable",
        stale: state === "stale", stale_reason: state === "stale" ? "refresh_unavailable" : null,
        source_statuses: [{ source: "Fixture", status: "partial" }], generated_at: issued,
        checked_at: "2026-12-27T16:44:05Z", source_observation_date: contracts.length ? "2026-12-24" : null,
      } }).catch(() => undefined);
    });
    await page.goto("/options?symbol=MDA.TO", { waitUntil: "domcontentloaded" });
    const note = page.locator(".op-terminalQuote small");
    const count = page.locator(".op-chainMeta strong");
    const input = page.locator(".op-symbolForm input");
    const load = page.locator(".op-symbolForm button");
    const refresh = page.locator(".op-refreshButton");
    await expect(note).toContainText(fr ? "indisponible" : "unavailable");
    await expect(note).toContainText(fr ? "Contrôle" : "Checked");
    await expect(count).toHaveText(unknown);
    expect(requests).toEqual(["MDA/-"]);
    await page.locator(".op-terminalHeader").screenshot({ path: info.outputPath(language + "-unavailable.png") });
    if (await page.locator(".op-mobileFilterToggle").isVisible()) await page.locator(".op-mobileFilterToggle").click();
    mode = "partial";
    await input.fill("mda.to");
    await load.click();
    await expect(count).toHaveText("1");
    await expect(note).toContainText("Fixture");
    await expect(note).toContainText("2026-12-24");
    await expect(page.locator(".op-terminalQuote strong")).toHaveText(unknown);
    expect(requests).toEqual(["MDA/-", "MDA/-"]);
    mode = "stale";
    await refresh.click();
    await expect(note).toContainText(fr ? "Repli après échec" : "Refresh failed");
    await expect(page.locator(".op-chain")).toContainText("OI 0");
    await page.locator(".op-terminalHeader").screenshot({ path: info.outputPath(language + "-stale.png") });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy();
    mode = "wrong";
    await page.locator(".op-controls select").nth(1).selectOption(expirations[0]!);
    await expect(note).toContainText(fr ? "indisponible" : "unavailable");
    await expect(count).toHaveText(unknown);
    await input.fill("MDA.V");
    await load.click();
    await expect(page.locator(".op-error")).toContainText(fr ? "Symbole" : "symbol");
    expect(requests).toHaveLength(4);
    mode = "slow";
    await input.fill("MDA.TO");
    await load.click();
    await expect.poll(() => requests.length).toBe(5);
    mode = "partial";
    await input.fill("RY");
    await input.press("Enter");
    await expect(page.locator(".op-terminalIdentity h1")).toHaveText("RY · Synthetic");
    release();
    await expect(count).toHaveText("1");
    expect(requests.slice(-2)).toEqual(["MDA/2027-01-15", "RY/-"]);
    await page.clock.fastForward(901000);
    await expect(count).toHaveText(unknown);
    await expect(page.locator(".op-chain")).toHaveCount(0);
    expect(requests).toHaveLength(6);
  });
}

test("a listed unit and its distinct MX class keep open interest without inventing a two-sided price", async ({ page }, info) => {
  const issued = "2026-12-27T16:44:00Z";
  const expiry = "2027-01-15";
  const item = {
    market: "tsx", symbol: "AD.UN", provider_symbol: "AD", name: "Synthetic units",
    category: "Canadian option", exchange: "TEST", source_url: null,
  };
  const requests: string[] = [];
  await page.clock.install({ time: new Date(issued) });
  await page.route("**/api/anatole/api/v1/options/universe?**", route => route.fulfill({ json: {
    market: "tsx", items: [item], source_statuses: [], generated_at: issued,
  } }));
  await page.route("**/api/anatole/api/v1/options/chain?**", route => {
    const key = new URL(route.request().url()).searchParams.get("symbol") ?? "";
    requests.push(key);
    if (!["AD.UN", "AD"].includes(key)) return route.fulfill({ status: 400, json: {} });
    return route.fulfill({ json: {
      ...item, underlying_price: 100, status: "partial", stale: false, checked_at: issued,
      generated_at: issued, requested_expiration: null, expirations: [expiry], source_statuses: [],
      analytics: { contract_count: 1 }, contracts: [{
        market: "tsx", symbol: "AD|" + expiry + "|100C", underlying: item.symbol, contract: null,
        side: "call", strike: 100, expiration: expiry, last: null, volume: 0, open_interest: 87,
        bid: 0, ask: 0, source: "Fixture", delayed: true,
      }],
    } });
  });
  const listed = page.getByRole("button", { name: /CALL 100/ });
  for (const input of ["AD.UN", "AD.UN.TO", "AD"]) {
    await page.goto("/options?symbol=" + input, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "AD.UN · Synthetic units" })).toBeVisible();
    await expect(listed).toContainText("OI 87");
  }
  const toggle = page.locator(".op-mobileFilterToggle");
  if (await toggle.isVisible()) await toggle.click();
  await page.locator(".op-symbolForm input").fill("AD.");
  await page.locator(".op-symbolResults button").filter({ hasText: item.name }).click();
  await expect.poll(() => requests).toEqual(["AD.UN", "AD.UN", "AD", "AD.UN"]);
  await expect(listed).toContainText("OI 87");
  await page.locator(".op-chain summary").click();
  const availability = page.locator(".op-chain select:has(option[value=quoted])");
  await availability.selectOption("quoted");
  await expect(listed).toHaveCount(0);
  await expect(page.locator(".op-chainMeta strong")).toHaveText("1");
  await availability.selectOption("missing");
  await expect(listed).toContainText("OI 87");
  await page.locator(".op-chain").screenshot({ path: info.outputPath("listed-without-quote.png") });
});
