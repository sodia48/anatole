import { expect, test } from "@playwright/test";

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
  await expect(match).toContainText("Comparaison insuffisante");
  await match.getByLabel("Mise de fonds").selectOption("atleast20");
  await expect(match).toContainText("Taux publié le plus bas parmi les offres comparables");
  await expect(match.locator(".smartMatchWinner")).toContainText("Desjardins");
  await expect(match.locator(".smartMatchGrid article")).toHaveCount(2);
  await page.screenshot({ path: `docs/smart-match-winner-${testInfo.project.name}.png`, fullPage: true });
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
  const capture = await page.screenshot({ path: `docs/smart-match-after-${testInfo.project.name}.png`, fullPage: true });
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
  await expect(match).toContainText("Insufficient comparison");
  await expect(match).toContainText("Rates temporarily unavailable");
  await expect(match.locator(".smartMatchWinner")).toHaveCount(0);
});
