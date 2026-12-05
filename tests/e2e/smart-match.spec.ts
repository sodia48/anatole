import { expect, test } from "@playwright/test";

test("Smart Match proxy reaches the branch API instead of returning HTTP 404", async ({ request }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium", "One real proxy request is sufficient; visual journeys run on all devices.");
  // No page.route mock: this checks the deployed Next proxy and FastAPI route together.
  const response = await request.get("/api/anatole/api/v1/shopping/mortgages", { timeout: 30_000 });
  expect(response.status(), "The preview backend must include the Smart Match route").toBe(200);
  const payload = await response.json();
  expect(Array.isArray(payload.offers)).toBe(true);
  expect(payload.sources).toEqual(expect.objectContaining({
    rbc: expect.stringMatching(/^(current|stale|unavailable)$/),
    desjardins: expect.stringMatching(/^(current|stale|unavailable)$/),
  }));
});

const now = new Date().toISOString();
const common = {
  institution: "RBC", name_fr: "RBC 5 ans fixe fermé", name_en: "RBC 5-year fixed closed",
  apr: 5.17, rate_type: "fixed", term_months: 60, max_amortization_years: 25,
  insured_only: false, provinces: null, stages: ["purchase", "renewal"],
  eligibility_fr: "Admissibilité à confirmer.", eligibility_en: "Eligibility requires confirmation.",
  fees_fr: "Frais réels à confirmer.", fees_en: "Actual fees require confirmation.",
  prepayment_fr: null, prepayment_en: null,
  source_url: "https://www.rbcroyalbank.com/mortgages/mortgage-rates.html",
  fetched_at: now, status: "current",
};
const mockOffers = [
  { ...common, id: "rbc-60-fixed-standard", nominal_rate: 5.14 },
  { ...common, id: "desjardins-60-fixed-standard", institution: "Desjardins",
    name_fr: "Desjardins prêt fermé à taux fixe sur 5 ans", name_en: "Desjardins 5-year fixed closed mortgage",
    nominal_rate: 5.09, apr: null, provinces: ["QC"],
    source_url: "https://www.desjardins.com/fr/hypotheque/taux-hypothecaires.html" },
];

async function setup(page: import("@playwright/test").Page) {
  await page.addInitScript(() => localStorage.setItem("anatole:shopping-draft:v1", JSON.stringify({
    version: 1, selectedCategory: "mortgage", entries: { mortgage: { stage: "results", questionIndex: 0,
      answers: { province: "QC", mortgage_stage: "purchase", loan_amount: 300000, amortization: "25",
        rate_comfort: "certainty", change_horizon: "long", payment_buffer: "some" } } },
  })));
  await page.route("**/api/anatole/api/v1/shopping/mortgages", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      offers: mockOffers, sources: { rbc: "current", desjardins: "current" },
    }) });
  });
}

test("Smart Match compares actual-rate products, preserves choices and labels missing costs", async ({ page }, testInfo) => {
  await setup(page);
  await page.goto("/assistant/magasiner?category=mortgage", { waitUntil: "domcontentloaded" });
  const match = page.getByTestId("smart-match-mortgage");
  await expect(match).toBeVisible();
  await expect(match).toContainText("Informations utilisateur manquantes");
  await match.getByLabel("Mise de fonds").selectOption("atleast20");
  await expect(match).toContainText("Taux publié le plus bas parmi les offres comparables");
  await expect(match.locator(".smartMatchWinner")).toContainText("Desjardins");
  await expect(match.locator(".smartMatchGrid article")).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath(`smart-match-winner-${testInfo.project.name}.png`), fullPage: true });
  await match.getByRole("button", { name: "Comparer" }).first().click();
  await match.getByRole("button", { name: "Comparer" }).last().click();
  await expect(match).toContainText("Résumé de vos choix");
  await match.getByLabel("Priorité").selectOption("cost");
  await expect(match).toContainText("Les frais, primes d’assurance et pénalités ne sont pas assez documentés");
  await expect(match.locator(".smartMatchWinner")).toHaveCount(0);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(match.getByLabel("Priorité")).toHaveValue("cost");
  await expect(match.getByLabel("Mise de fonds")).toHaveValue("atleast20");
  await expect(match).toContainText("Résumé de vos choix");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  const capture = await page.screenshot({ path: testInfo.outputPath(`smart-match-after-${testInfo.project.name}.png`), fullPage: true });
  await testInfo.attach(`smart-match-${testInfo.project.name}`, { body: capture, contentType: "image/png" });
});

test("Smart Match explains missing rates in English without a false winner", async ({ page }) => {
  await setup(page);
  await page.addInitScript(() => localStorage.setItem("anatole.preferences.v0.4", JSON.stringify({ language: "en", theme: "blue" })));
  await page.route("**/api/anatole/api/v1/shopping/mortgages", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      offers: [], sources: { rbc: "unavailable", desjardins: "unavailable" },
    }) });
  });
  await page.goto("/assistant/magasiner?category=mortgage", { waitUntil: "domcontentloaded" });
  const match = page.getByTestId("smart-match-mortgage");
  await expect(match.getByTestId("smart-match-sources-unavailable")).toContainText("Bank sources are unavailable", { timeout: 30_000 });
  await expect(match.locator(".smartMatchWinner")).toHaveCount(0);
});

test("Smart Match identifies a missing API route instead of blaming bank sources", async ({ page }) => {
  await setup(page);
  await page.route("**/api/anatole/api/v1/shopping/mortgages", async (route) => {
    await route.fulfill({ status: 404, contentType: "application/json", body: '{"detail":"Not Found"}' });
  });
  await page.goto("/assistant/magasiner?category=mortgage", { waitUntil: "domcontentloaded" });
  const match = page.getByTestId("smart-match-mortgage");
  await expect(match.getByTestId("smart-match-api-error")).toContainText("La comparaison hypothécaire n’est pas encore disponible dans cette prévisualisation");
  await expect(match.getByTestId("smart-match-sources-unavailable")).toHaveCount(0);
  await expect(match.locator(".smartMatchWinner")).toHaveCount(0);
});

test("Smart Match labels stale rates and insufficient comparables separately", async ({ page }) => {
  await setup(page);
  await page.route("**/api/anatole/api/v1/shopping/mortgages", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      offers: [{ ...mockOffers[0], status: "stale" }], sources: { rbc: "stale", desjardins: "unavailable" },
    }) });
  });
  await page.goto("/assistant/magasiner?category=mortgage", { waitUntil: "domcontentloaded" });
  const match = page.getByTestId("smart-match-mortgage");
  await expect(match.getByTestId("smart-match-stale")).toContainText("Données périmées");
  await expect(match.locator(".smartMatchDecision")).toContainText("Données périmées");
  await expect(match.locator(".smartMatchWinner")).toHaveCount(0);

  await page.route("**/api/anatole/api/v1/shopping/mortgages", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      offers: [mockOffers[0]], sources: { rbc: "current", desjardins: "unavailable" },
    }) });
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await match.getByLabel("Mise de fonds").selectOption("atleast20");
  await expect(match.locator(".smartMatchDecision")).toContainText("Comparaison insuffisante");
  await expect(match.getByTestId("smart-match-partial-source")).toBeVisible();
});

test("Smart Match explains documented fit and reveals remaining offers without a new API call", async ({ page }) => {
  await setup(page);
  let requests = 0;
  await page.route("**/api/anatole/api/v1/shopping/mortgages", async (route) => {
    requests += 1;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      offers: [
        { ...mockOffers[0], prepayment_percent: 10, prepayment_source_url: "https://www.rbcroyalbank.com/mortgages/product-advice/what-is-a-mortgage-and-how-it-works.html" },
        mockOffers[1],
        { ...mockOffers[0], id: "bmo-fixed", institution: "BMO", name_fr: "BMO fixe — fixture", name_en: "BMO fixed — fixture", nominal_rate: 5.2 },
        { ...mockOffers[0], id: "td-fixed", institution: "TD", name_fr: "TD fixe — fixture", name_en: "TD fixed — fixture", nominal_rate: 5.3 },
      ], sources: { rbc: "current", desjardins: "current", bmo: "current", td: "current" },
    }) });
  });
  await page.goto("/assistant/magasiner?category=mortgage", { waitUntil: "domcontentloaded" });
  const match = page.getByTestId("smart-match-mortgage");
  await expect(match.locator(".smartMatchGrid article")).toHaveCount(3);
  await match.getByLabel("Mise de fonds").selectOption("atleast20");
  await expect(match.locator(".smartMatchGrid article").filter({ hasText: "RBC" }).locator(".smartMatchScore")).toContainText("/ 100");
  await match.getByText("Pourquoi ce classement ?").first().click();
  await expect(match).toContainText("Score indicatif");
  await match.getByRole("button", { name: /Voir toutes les offres/ }).click();
  await expect(match.locator(".smartMatchGrid article")).toHaveCount(4);
  expect(requests).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});


test("refinance never displays purchase offers and preserves project calculations", async ({ page }) => {
  await setup(page);
  await page.addInitScript(() => localStorage.setItem("anatole:shopping-draft:v1", JSON.stringify({
    version: 1, selectedCategory: "mortgage", entries: { mortgage: { stage: "results", questionIndex: 0,
      answers: { province: "QC", mortgage_stage: "refinance", loan_amount: 999999, current_balance: 200000,
        additional_amount: 50000, other_secured_debt: 10000, property_value: 400000, amortization: "25",
        refinance_costs_known: "no", rate_comfort: "certainty" } } },
  })));
  await page.goto("/assistant/magasiner?category=mortgage", { waitUntil: "domcontentloaded" });
  const match = page.getByTestId("smart-match-mortgage");
  await expect(match.getByTestId("smart-match-project-empty")).toBeVisible();
  await expect(match.locator(".smartMatchGrid article")).toHaveCount(0);
  await expect(match.getByTestId("refinance-summary")).toContainText("65.0");
  await expect(match.getByLabel("Mise de fonds")).toHaveCount(0);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(match.getByTestId("refinance-summary")).toContainText("65.0");
});
