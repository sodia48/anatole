import { expect, test, type Page } from "@playwright/test";

const institution = {
  cik: "0001234567",
  name: "NORTH STAR ASSET MANAGEMENT",
  country: "Canada",
  report_period: "2026-06-30",
  filed_at: "2026-08-12",
  filing_url: "https://www.sec.gov/Archives/edgar/data/1234567/example-index.html",
  total_13f_value: 125_000_000_000,
  holdings_count: 320,
  previous_total_13f_value: 118_000_000_000,
  top10_concentration_percent: 31.4,
  new_positions_count: 12,
  increased_positions_count: 81,
  reduced_positions_count: 54,
  closed_positions_count: 8,
  comparison_available: true,
};

const source = {
  source: "SEC EDGAR — Form 13F-HR",
  status: "available",
  detail: "Official SEC filing and information table.",
  url: institution.filing_url,
  updated_at: "2026-08-12T16:00:00Z",
};

const flow = {
  ticker: "AAPL",
  cusip: "037833100",
  issuer: "APPLE INC",
  institutions_holding: 18,
  institutions_increased: 11,
  institutions_reduced: 4,
  institutions_new: 3,
  institutions_closed: 1,
  aggregate_share_change: 2_400_000,
  current_reported_value: 8_900_000_000,
  institution_names: [institution.name, "EXAMPLE CAPITAL"],
};

const snapshot = {
  institutions: [
    institution,
    {
      ...institution,
      cik: "0007654321",
      name: "EXAMPLE CAPITAL PARTNERS",
      country: "États-Unis",
      total_13f_value: 85_000_000_000,
      new_positions_count: 6,
    },
  ],
  top_increased: [flow],
  top_new: [flow],
  top_reduced: [flow],
  top_closed: [flow],
  report_period: "2026-06-30",
  previous_report_period: "2026-03-31",
  generated_at: "2026-08-12T16:00:00Z",
  extracted_at: "2026-08-12T15:00:00Z",
  validated_at: "2026-08-12T16:00:00Z",
  period_status: "published_dataset",
  institutions_reporting: 2,
  institutions_comparable: 1,
  sources: [source],
  stale: false,
  message: null,
};

const detail = {
  institution,
  holdings: [
    {
      cusip: "037833100",
      ticker: "AAPL",
      issuer: "APPLE INC",
      security_class: "COM",
      shares: 12_000_000,
      previous_shares: 10_000_000,
      share_change: 2_000_000,
      share_change_percent: 20,
      value: 2_250_000_000,
      portfolio_weight_percent: 18,
      previous_value: 1_800_000_000,
      put_call: null,
      status: "increased",
    },
    {
      cusip: "594918104",
      ticker: "MSFT",
      issuer: "MICROSOFT CORP",
      security_class: "COM",
      shares: 4_000_000,
      previous_shares: 0,
      share_change: 4_000_000,
      share_change_percent: null,
      value: 1_700_000_000,
      portfolio_weight_percent: 13.6,
      previous_value: 0,
      put_call: null,
      status: "new",
    },
  ],
  previous_report_period: "2026-03-31",
  source_statuses: [source],
  generated_at: "2026-08-12T16:00:00Z",
  stale: false,
  message: null,
};

const securityHoldings = {
  query: "037833100",
  report_period: "2026-06-30",
  total: 1,
  limit: 20,
  offset: 0,
  results: [{
    cik: institution.cik,
    institution_name: institution.name,
    filing_url: institution.filing_url,
    cusip: flow.cusip,
    ticker: flow.ticker,
    issuer: flow.issuer,
    security_class: "COM",
    put_call: null,
    shares: 12_000_000,
    previous_shares: 10_000_000,
    share_change: 2_000_000,
    value: 2_250_000_000,
    status: "increased",
  }],
};

async function mockInstitutionApi(page: Page): Promise<void> {
  await page.route("**/api/anatole/api/v1/discovery/institutions**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/security/activity")) {
      await route.fulfill({ json: flow });
      return;
    }
    if (url.pathname.endsWith("/security/holdings")) {
      await route.fulfill({ json: securityHoldings });
      return;
    }
    if (url.pathname.endsWith(`/${institution.cik}`)) {
      await route.fulfill({ json: detail });
      return;
    }
    await route.fulfill({ json: snapshot });
  });
}

test.beforeEach(async ({ page }) => {
  await mockInstitutionApi(page);
});

test("marchés, avis et déclarations canadiennes distinctes", async ({ page }, testInfo) => {
  await page.route("**/discovery/institutions?**", route => route.fulfill({ json: {
    ...snapshot, reporting_exceptions: [{ name: "Notice Capital", cik: "0000000002",
      status: "third_party", reporters: [{ name: "Reporting Capital" }] }],
  } }));
  await page.route("**/discovery/institutions/markets?**", route => {
    const params = new URL(route.request().url()).searchParams;
    const security = { issuer: "Royal Bank of Canada", ticker: "RY",
      exchanges: ["TSX","NYSE"], isin: "CA7800871021", source: "https://www.rbc.com/" };
    return route.fulfill({ json: {
      periods: ["2026-06-30"], period: "2026-06-30", more: false,
      results: params.get("market") === "CA" && params.get("status") !== "closed" ? [{
        cik: institution.cik, manager: institution.name, source: institution.filing_url,
        cusip: "780087102", shares: 100, share_change: 12, value: 12500, status: "increased",
        filed_at: institution.filed_at, security_class: "COM", amount_type: "SH", security, comparable: true,
      }] : [],
      disclosures: params.has("status") ? [] : [{ kind: "fund", manager: "Fonds test",
        observed: "2026-06-30", weight: 3, source: "https://www.blackrock.com/", security }],
    } });
  });
  await page.goto("/institutions");
  await page.getByText("Détail de la couverture").click();
  await expect(page.getByText(/Reporting Capital/)).toBeVisible();
  await page.getByRole("button", { name: "Titres", exact: true }).click();
  const canada = page.getByRole("button", { name: "Canada", exact: true });
  await canada.click();
  await expect(canada).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("RY · Royal Bank of Canada")).toBeVisible();
  await page.getByText(/Publications canadiennes hors/).click();
  await expect(page.getByText(/Fonds test/)).toBeVisible();
  await expect(page.getByText(/TSX \/ NYSE/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("institutions-markets.png"), fullPage: true });
  await page.getByRole("combobox", { name: "Variation", exact: true }).selectOption("closed");
  await expect(page.getByText(/Aucune position 13F vérifiée/)).toBeVisible();
  await expect(page.getByText(/Fonds test/)).toHaveCount(0);
});

test("le trimestre partiel garde le classement validé et indique la collecte", async ({ page }) => {
  await page.route("**/api/anatole/api/v1/discovery/institutions?**", async (route) => {
    await route.fulfill({ json: {
      ...snapshot,
      partial_report_period: "2026-09-30",
      partial_institutions_reporting: 1,
      last_sync_at: "2026-11-23T09:17:00Z",
      next_check_at: "2026-11-24T09:17:00Z",
    } });
  });
  await page.goto("/institutions");
  await expect(page.getByText(/Dernier trimestre complet : T2 2026/)).toBeVisible();
  await expect(page.getByText(/Trimestre en cours de collecte : T3 2026/)).toBeVisible();
  await expect(page.getByText(/1 gestionnaire a publié, autres en attente/)).toBeVisible();
  await expect(page.getByText(/Dernière synchronisation réussie/)).toBeVisible();
  await expect(page.getByText(/Prochain contrôle/)).toBeVisible();
});

test("classement, recherche, tri et radar Institutions", async ({ page }, testInfo) => {
  await page.goto("/institutions");
  await expect(page.getByRole("heading", { name: "Intelligence institutionnelle" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("institutions-overview.png"), fullPage: true });
  await expect(page.getByText(/Dernier trimestre complet : T2 2026/)).toBeVisible();
  await expect(page.getByText("1 comparables")).toBeVisible();
  await expect(page.getByText(/Données extraites le 12 août 2026/)).toBeVisible();
  await page.getByRole("button", { name: "Gestionnaires", exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath("institutions-managers.png"), fullPage: true });
  await expect(page.locator('a[href="/institutions/0001234567"]:visible').first()).toBeVisible();
  await page.getByLabel("Rechercher une institution").fill("North Star");
  await expect(page.locator('a[href="/institutions/0001234567"]:visible').first()).toBeVisible();
  await expect(page.locator('a[href="/institutions/0007654321"]:visible')).toHaveCount(0);
  await page.getByLabel("Trier les institutions").selectOption("new");
  await page.getByRole("button", { name: "Radar", exact: true }).click();
  await page.getByRole("tab", { name: "Nouvelles positions" }).click();
  await expect(page.getByText("APPLE INC", { exact: true }).last()).toBeVisible();
  await page.getByRole("button", { name: "Voir les déclarants" }).click();
  await expect(page.getByLabel("Ticker ou CUSIP")).toHaveValue("037833100");
  await page.getByRole("button", { name: "Consulter les déclarants" }).click();
  await expect(page.getByText("Positions déclarées")).toBeVisible();
  await expect(page.locator('a[href="/institutions/0001234567"]:visible')).toHaveCount(1);
  const width = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  expect(width.scroll).toBeLessThanOrEqual(width.client + 1);
});

test("activité par titre et détail des positions", async ({ page }) => {
  await page.goto("/institutions");
  await page.getByRole("button", { name: "Titres", exact: true }).click();
  await page.getByLabel("Ticker ou CUSIP").fill("AAPL");
  await page.getByRole("button", { name: "Rechercher", exact: true }).click();
  await expect(page.getByText("Principaux déclarants :")).toBeVisible();
  await expect(page.getByRole("link", { name: /Ouvrir Focus/ })).toHaveAttribute("href", "/focus/AAPL");
  await page.getByRole("button", { name: "Consulter les déclarants" }).click();
  await page.locator('a[href="/institutions/0001234567"]:visible').first().click();
  await expect(page).toHaveURL(/\/institutions\/0001234567$/);
  await expect(page.getByRole("heading", { name: institution.name })).toBeVisible();
  await expect(page.getByText("APPLE INC").filter({ visible: true }).first()).toBeVisible();
  await page.getByRole("tab", { name: "Nouvelle position" }).click();
  await expect(page.getByText("MICROSOFT CORP").filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText("APPLE INC").filter({ visible: true })).toHaveCount(0);
  const width = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  expect(width.scroll).toBeLessThanOrEqual(width.client + 1);
});

test("détail gestionnaire paginé et filtré sur le serveur", async ({ page }, testInfo) => {
  const allHoldings = Array.from({ length: 205 }, (_, index) => ({
    ...detail.holdings[0],
    cusip: String(index).padStart(9, "0"),
    ticker: null,
    issuer: `POSITION ${String(index).padStart(3, "0")}`,
    value: 205 - index,
    portfolio_weight_percent: (205 - index) / 205,
    status: index === 202 ? "new" : "increased",
  }));
  await page.route(/\/api\/anatole\/api\/v1\/discovery\/institutions\/0001234567(?:\?|$)/, async (route) => {
    const url = new URL(route.request().url());
    const limit = Number(url.searchParams.get("limit") ?? 100);
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const status = url.searchParams.get("status") ?? "all";
    const query = (url.searchParams.get("q") ?? "").toLowerCase();
    const filtered = allHoldings.filter((holding) =>
      (status === "all" || holding.status === status)
      && (!query || holding.issuer.toLowerCase().includes(query)),
    );
    await route.fulfill({ json: {
      ...detail, holdings: filtered.slice(offset, offset + limit),
      holdings_total: filtered.length, holdings_limit: limit, holdings_offset: offset,
    } });
  });
  await page.goto("/institutions/0001234567");
  await expect(page.getByRole("heading", { name: institution.name })).toBeVisible();
  await expect(page.getByText("POSITION 000").filter({ visible: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Suivant", exact: true }).click();
  await expect(page.getByText("POSITION 100").filter({ visible: true }).first()).toBeVisible();
  await page.getByRole("tab", { name: "Nouvelle position" }).click();
  await expect(page.getByText("POSITION 202").filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Suivant", exact: true })).toHaveCount(0);
  await page.getByRole("tab", { name: "Toutes" }).click();
  await page.getByLabel("Rechercher une position").fill("POSITION 150");
  await expect(page.getByText("POSITION 150").filter({ visible: true }).first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("institution-paginated-detail.png"), fullPage: true });
});

test("classement complet paginé sur mobile et ordinateur", async ({ page }) => {
  const managers = Array.from({ length: 25 }, (_, index) => ({
    ...institution,
    cik: String(index + 1).padStart(10, "0"),
    name: `GESTIONNAIRE ${String(index + 1).padStart(2, "0")}`,
    total_13f_value: 125_000_000_000 - index * 1_000_000_000,
  }));
  await page.route("**/api/anatole/api/v1/discovery/institutions?**", async (route) => {
    await route.fulfill({ json: { ...snapshot, institutions: managers, institutions_reporting: 25 } });
  });
  await page.goto("/institutions");
  await page.getByRole("button", { name: "Gestionnaires", exact: true }).click();
  await expect(page.getByText("GESTIONNAIRE 01", { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(page.getByText("GESTIONNAIRE 25", { exact: true }).filter({ visible: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Suivant", exact: true }).click();
  await expect(page.getByText("GESTIONNAIRE 25", { exact: true }).filter({ visible: true })).toBeVisible();
  await page.getByLabel("Rechercher une institution").fill("GESTIONNAIRE 01");
  await expect(page.getByText("GESTIONNAIRE 01", { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Précédent", exact: true })).toHaveCount(0);
});

test("la section Institutions suit la préférence anglaise", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("anatole.preferences.v0.4", JSON.stringify({
      theme: "dark",
      density: "comfortable",
      decimals: 2,
      defaultRange: "1y",
      defaultUniverse: "tsx60",
      language: "en",
    }));
  });
  await page.goto("/institutions");
  await expect(page.locator("html")).toHaveAttribute("lang", "en-CA");
  await expect(page.getByRole("heading", { name: "Institutional intelligence" })).toBeVisible();
  await expect(page.getByText(/Share changes compare two 13F filings/)).toBeVisible();
});

test("historique accessible sur ordinateur et mobile sans inventer de périodes", async ({ page }, testInfo) => {
  await page.goto("/institutions/0001234567");
  await page.getByRole("link", { name: "Historique trimestriel" }).click();
  await expect(page).toHaveURL(/\/institutions\/0001234567\/history$/);
  await expect(page.getByRole("heading", { name: /Historique trimestriel/ })).toBeVisible();
  await expect(page.getByText("Aucun trimestre publié pour ce gestionnaire.")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("institutions-history.png"), fullPage: true });
  const width = await page.evaluate(() => ({ client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
  expect(width.scroll).toBeLessThanOrEqual(width.client + 1);

  await page.goto("/institutions");
  await page.getByRole("button", { name: "Titres", exact: true }).click();
  await page.getByLabel("Ticker ou CUSIP").fill("AAPL");
  await page.getByRole("button", { name: "Rechercher", exact: true }).click();
  await page.getByRole("link", { name: "Historique de la position" }).click();
  await expect(page).toHaveURL(/\/institutions\/security\/history\?q=AAPL$/);
  await expect(page.getByRole("heading", { name: /Historique d’une position/ })).toBeVisible();
  const emptyPosition = page.getByText("Aucune période publiée pour ce titre.");
  await expect(emptyPosition).toBeVisible();
  await emptyPosition.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("institution-position-history.png"), fullPage: true });
  await page.goto("/institutions/security/history?q=AAPL&q=MSFT");
  await expect(page.getByRole("heading", { name: /Historique d’une position/ })).toBeVisible();
  await expect(page.getByLabel("Ticker vérifié ou CUSIP")).toHaveValue("");
});

test("la page Institutions conserve un contraste lisible avec Anatole Blanc", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("anatole.preferences.v0.4", JSON.stringify({
      theme: "blue",
      density: "comfortable",
      decimals: 2,
      defaultRange: "1y",
      defaultUniverse: "tsx60",
      language: "fr",
    }));
    localStorage.setItem("anatole.appearance-choice.v1", "1");
  });

  await page.goto("/institutions");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "blue");

  const heading = page.getByRole("heading", { name: "Intelligence institutionnelle" });
  const metric = page.getByText("Valeur 13F déclarée", { exact: true }).locator("..").locator("strong");
  await page.getByRole("button", { name: "Gestionnaires", exact: true }).click();
  const ranking = page.getByRole("heading", { name: "Gestionnaires 13F" });

  await expect(heading).toHaveCSS("color", "rgb(8, 32, 51)");
  await expect(metric).toHaveCSS("color", "rgb(8, 32, 51)");
  await expect(ranking).toHaveCSS("color", "rgb(8, 32, 51)");
});

test("le tableau de qualité distingue visiteur, utilisateur et administrateur", async ({ context, page }, testInfo) => {
  const api = context.request;
  const password = "InstitutionsE2E-2026!";
  const path = "/api/admin/institutions/quality";
  const notice = page.getByText("Connexion administrateur requise ou suivi temporairement indisponible.");

  await page.goto("/admin/institutions");
  await expect(notice.first()).toBeVisible();
  expect((await api.get(path)).status()).toBe(401);

  const regularEmail = `regular-institutions-${testInfo.project.name}-${Date.now()}@example.com`;
  expect((await api.post("/api/account/register", { data: {
    email: regularEmail, password, accepted_terms: true, accepted_privacy: true,
  } })).status()).toBe(201);
  expect((await api.get(path)).status()).toBe(403);
  await page.reload();
  await expect(notice.first()).toBeVisible();
  expect((await api.delete("/api/account/delete", { data: {
    password, confirmation: "SUPPRIMER",
  } })).status()).toBe(204);

  const adminEmail = `admin-institutions-e2e-${testInfo.project.name}@example.com`;
  expect((await api.post("/api/account/register", { data: {
    email: adminEmail, password, accepted_terms: true, accepted_privacy: true,
  } })).status()).toBe(201);
  const qualityResponse = await api.get(path);
  expect(qualityResponse.status()).toBe(200);
  const quality = await qualityResponse.json();
  expect(quality.latest_period).toBeNull();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Qualité des données institutionnelles" })).toBeVisible();
  await expect(page.getByText("Collecte et période")).toBeVisible();
  await expect(page.getByText("Couverture et cohérence")).toBeVisible();
  await expect(page.getByText("Sources et erreurs")).toBeVisible();
  await expect(notice).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("institutions-admin-empty.png"), fullPage: true });

  expect((await api.delete("/api/account/delete", { data: {
    password, confirmation: "SUPPRIMER",
  } })).status()).toBe(204);
});

test("5N Plus · fonds séparés et précision au clavier", async ({ page }) => {
  await page.route("**/discovery/institutions/markets?**", route => {
    const q = new URL(route.request().url()).searchParams.get("q");
    return route.fulfill({json:{
      period:"2026-09-30", periods:["2026-09-30"], disclosures:[], more:false, results:[],
      funds:q === "5N+" ? [{
        manager:"Tema Space Innovators ETF", series:"S000102192", issuer:"5N Plus Inc", cusip:"33833X101",
        shares:"1744151.000000000000", usd:"32090515.890000000000", observed:"2026-08-31",
        filed:"2026-10-30", source:"https://www.sec.gov/Archives/edgar/data/1944285/000119312526441388/primary_doc.xml",
      }] : [],
    }});
  });
  await page.goto("/institutions");
  await page.getByRole("button",{name:"Titres",exact:true}).click();
  await page.getByLabel("Ticker ou CUSIP").fill("5N+");
  const card = page.locator("article").filter({hasText:"Tema Space Innovators ETF"});
  await expect(card).toContainText("32,09 M$ US");
  await expect(card).toContainText("1,74 M");
  const value = card.locator("b [data-full]");
  await value.focus();
  await expect(value).toHaveAttribute("data-full", /32\s090\s515,89/);
  await expect(card.getByRole("link")).toContainText("2026-10-30");
  await expect(card).toContainText("2026-08-31");
});

for (const language of ["fr", "en"]) {
  test(`Institutions · same-query revalidation and missing coverage (${language})`, async ({page}) => {
    await page.addInitScript(lang => {
      localStorage.setItem("anatole.appearance-choice.v1", "1");
      localStorage.setItem("anatole.preferences.v0.4", JSON.stringify({
        theme: lang === "fr" ? "dark" : "blue", density: "comfortable", decimals: 2,
        defaultRange: "1y", defaultUniverse: "tsx60", language: lang,
      }));
    }, language);
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    let attempts = 0;
    await page.route("**/discovery/institutions/markets?**", async route => {
      const q = new URL(route.request().url()).searchParams.get("q");
      if (q === "VNP.TO" && ++attempts > 1) {
        await pending;
        return route.fulfill({status: 503, json: {}});
      }
      if (q === "TOI.V") return route.fulfill({status: 503, json: {}});
      return route.fulfill({json:{
        period: "2026-06-30", periods: ["2026-06-30"], disclosures: [], more: false,
        results: [], series: 7, quarter_stale: true,
        nport_state: q === "ARTG.V" ? "unavailable" : "available",
        suggestions: q === "ARTG.V" ? [{issuer: "Fixture", ticker: "ARTG", exchanges: ["TSXV"]}] : [],
        funds: q === "VNP.TO" ? [{
          manager: "Synthetic fund", series: "S1", issuer: "5N Plus Inc", cusip: "33833X101",
          shares: "1.020", usd: "0", observed: "2026-08-31", filed: "2026-10-30",
          source: "https://example.invalid/fixture", stale: true,
        }] : [],
      }});
    });
    await page.goto("/institutions");
    await page.getByRole("button", {name: language === "fr" ? "Titres" : "Securities", exact: true}).click();
    const box = page.getByLabel(/Ticker (ou|or) CUSIP/);
    const panel = page.getByRole("heading", {name: /Positions (par marché|by market)/}).locator("..");
    const card = panel.locator("article").filter({hasText: "Synthetic fund"});
    await box.fill("VNP.TO");
    await expect(card).toContainText("2026-08-31");
    await expect(card.locator("b")).toContainText("0");
    await expect(card).toContainText(/180 (jours|days)/);
    await expect(panel).toContainText("13F · 2026-06-30");
    await expect(panel).toContainText("N-PORT · 1 / 7");
    await box.press("Enter");
    try {
      await expect.poll(() => attempts).toBe(2);
      await expect(panel).toContainText(/Actualisation en cours|Updating/);
      await expect(card).toBeVisible();
    } finally {
      release();
    }
    await expect(panel).toContainText(/Actualisation indisponible|Refresh unavailable/);
    await expect(card).toContainText("2026-08-31");
    await box.fill("TOI.V");
    await expect(card).toHaveCount(0);
    await expect(panel).toContainText(/Index indisponible|Index unavailable/);
    await expect(panel).not.toContainText("33833X101");
    await box.fill("ARTG.V");
    await expect(panel).toContainText(/Annuaire uniquement|Directory only/);
    await expect(panel).toContainText(/N-PORT (indisponible|unavailable)/);
    await expect(panel).not.toContainText("N-PORT · 0");
    await box.fill("ZZZINCONNU");
    await expect(panel).toContainText(/Aucun titre reconnu|No security recognised/);
    await expect(panel).toContainText(/Aucune position 13F vérifiée|No verified 13F/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  });
}

test("le reçu et l’action sous-jacente restent deux titres distincts", async ({ page }) => {
  const receipt = {code:"MU.TO", venue:"TSX", currency:"CAD", issuer:"CIBC", kind:"CDR", cusip:null,
    underlying:"US:MU", since:"2025-12-19", source:"https://example.invalid/receipt"};
  const stock = {code:"US:MU", venue:"NASDAQ", currency:"USD", issuer:"Micron", kind:"COM",
    cusip:"595112103", source:"https://example.invalid/stock"};
  const requests: string[] = [];
  await page.route("**/institutions/security/activity?**", async route => {
    const params = new URL(route.request().url()).searchParams;
    const q = params.get("q");
    requests.push(q + "/" + params.get("scope"));
    await route.fulfill({json:q === "MU.TO" ? {state:"unlinked",choices:[receipt]}
      : q === "US:MU" ? {state:"linked",choices:[stock], report_period:"2025-09-30",stale:true,
        flow:{...flow,cusip:stock.cusip,issuer:"Micron",ticker:"MU",shares:100}}
      : {state:"choose",choices:[receipt,stock]}});
  });
  await page.goto("/institutions?security=MU.TO");
  const input=page.locator("#institution-security-search");
  await expect(input).toHaveValue("MU.TO");
  await expect(page.getByText(/Détenteurs inconnus/)).toBeVisible();
  expect(requests).toEqual(["MU.TO/shares"]);
  await page.getByRole("link",{name:/sous-jacente Micron/}).click();
  await expect(input).toHaveValue("US:MU");
  await expect(page.getByText(/données antérieures/)).toBeVisible();
  await expect(page.getByRole("link",{name:/Ouvrir Focus/})).toHaveAttribute("href","/focus/US%3AMU");
  await input.fill("MU");
  await input.press("Enter");
  await expect(page.getByText(/Plusieurs cotations/)).toBeVisible();
  await expect(page.getByRole("link",{name:/Ouvrir Focus/})).toHaveCount(0);
  expect(requests).toEqual(["MU.TO/shares","US:MU/shares","MU/shares"]);
});
