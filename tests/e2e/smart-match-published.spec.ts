import { test, expect, type Page } from "@playwright/test";

test("all published-category proxies reach the real API, never a silent 404", async ({ request }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium", "Real routes once; visual journeys on every device.");
  for (const category of ["credit_card", "gic", "personal_loan", "credit_line"]) {
    const response = await request.get(`/api/anatole/api/v1/shopping/products/${category}`, { timeout: 30_000 });
    expect(response.status(), category).toBe(200);
    const data = await response.json();
    expect(Array.isArray(data.offers)).toBe(true);
    expect(Object.keys(data.sources).length).toBeGreaterThan(0);
  }
  // Unknown categories remain rejected by the legacy proxy/API allowlist.
  expect([404, 422]).toContain((await request.get("/api/anatole/api/v1/shopping/products/arbitrary")).status());
});

async function draft(page: Page, category: string, answers: Record<string, string | number>) {
  await page.addInitScript(({ category, answers }) => localStorage.setItem("anatole:shopping-draft:v1", JSON.stringify({ version: 1, selectedCategory: category, entries: { [category]: { stage: "results", questionIndex: 0, answers: { province: "QC", ...answers } } } })), { category, answers });
}

const card = { id: "fixture-a", category: "credit_card", institution: "Tangerine", name: "Money-Back — fixture", annual_fee: 0, annual_rate: 20.95, term_months: null, conditions_fr: "Fixture : promotions et remises exclues.", conditions_en: "Fixture: rewards and promotions excluded.", source_url: "https://www.tangerine.ca/en/personal/spend/credit-cards/money-back-credit-card", fetched_at: new Date().toISOString(), status: "current", pricing: "published" };

test("cards explain borrowing costs, limit comparison to three and preserve choices", async ({ page }, testInfo) => {
  await draft(page, "credit_card", { balance_behavior: "carry", carried_balance: 2000, monthly_spend: 1000 });
  let requests = 0;
  await page.route("**/shopping/products/credit_card", async route => {
    requests++;
    await route.fulfill({ json: { offers: [card, { ...card, id: "fixture-b", institution: "TD", name: "TD — fixture", annual_rate: 21.99 }, { ...card, id: "fixture-c", institution: "Test C", name: "C — fixture", annual_fee: null }, { ...card, id: "fixture-d", institution: "Test D", name: "D — fixture", status: "stale" }], sources: { a: "current", b: "current", c: "current", d: "stale" } } });
  });
  await page.goto("/assistant/magasiner?category=credit_card");
  const match = page.getByTestId("smart-match-credit_card");
  await expect(match.locator("article")).toHaveCount(3);
  await expect(match.locator("article").first()).toContainText("100/100");
  await expect(page.getByText("Non, je reporte régulièrement un solde", { exact: true })).toBeVisible();
  await match.getByText("Voir les conditions", { exact: true }).first().click();
  await expect(match.locator("article").first()).toContainText("419,00");
  await match.getByRole("button", { name: "Voir toutes les offres", exact: true }).click();
  await expect(match.locator("article")).toHaveCount(4);
  for (const button of await match.getByRole("button", { name: "Comparer", exact: true }).all()) await button.click();
  await expect(match.locator('button[aria-pressed="true"]')).toHaveCount(3);
  await match.getByLabel("Priorité", { exact: true }).selectOption("rate");
  expect(requests).toBe(1);
  await page.reload();
  await expect(match.getByLabel("Priorité", { exact: true })).toHaveValue("rate");
  await match.getByRole("button", { name: "Voir toutes les offres", exact: true }).click();
  await expect(match.locator('button[aria-pressed="true"]')).toHaveCount(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await testInfo.attach(`cards-${testInfo.project.name}`, { body: await page.screenshot({ path: testInfo.outputPath(`smart-match-cards-${testInfo.project.name}.png`), fullPage: true }), contentType: "image/png" });
});

test("GICs load only on request and never compare different maturities as peers", async ({ page }, testInfo) => {
  await draft(page, "banking", { banking_goal: "savings", average_balance: 10000, branch_need: "never" });
  await page.route("**/shopping/bank-products", route => route.fulfill({ json: { offers: [], sources: { eq: "unavailable" } } }));
  let requests = 0;
  await page.route("**/shopping/products/gic", async route => {
    requests++;
    await route.fulfill({ json: { offers: [12,24,36,48,60].map(term => ({ ...card, id: `fixture-eq-${term}`, institution: "EQ Bank", category: "gic", name: `EQ GIC ${term} — fixture`, annual_fee: null, annual_rate: term === 12 ? 3.7 : 4.05, term_months: term, source_url: "https://www.eqbank.ca/rates" })), sources: { eq_gic: "current" } } });
  });
  await page.goto("/assistant/magasiner?category=banking");
  await expect(page.getByRole("button", { name: "Explorer les CPG" })).toBeVisible();
  expect(requests).toBe(0);
  await page.getByRole("button", { name: "Explorer les CPG" }).click();
  const match = page.getByTestId("smart-match-gic");
  await expect(match.locator("article")).toHaveCount(1);
  await expect(match).toContainText("Score non calculable");
  await match.getByLabel("Durée du CPG").selectOption("24");
  await expect(match.locator("article")).toContainText("EQ GIC 24");
  expect(requests).toBe(1);
  await match.getByText("Voir les conditions").click();
  await expect(match).toContainText("405,00");
  await page.getByRole("button", { name: "Explorer les CPG" }).click();
  await page.getByRole("button", { name: "Explorer les CPG" }).click();
  await expect(match.getByLabel("Durée du CPG")).toHaveValue("24");
  await testInfo.attach(`gics-${testInfo.project.name}`, { body: await page.screenshot({ path: testInfo.outputPath(`smart-match-gics-${testInfo.project.name}.png`), fullPage: true }), contentType: "image/png" });
});

test("personal loans and lines remain quotes and retain the requested principal", async ({ page }, testInfo) => {
  await draft(page, "personal_loan", { province: "ON", loan_amount: 25000, repayment_style: "fixed" });
  await page.route("**/shopping/products/*", route => {
    const category = route.request().url().split("/").at(-1);
    return route.fulfill({ json: { offers: [{ ...card, id: "quote-fixture", category, institution: "Simplii", name: "Quote — fixture", annual_fee: null, annual_rate: null, pricing: "quote", excluded_provinces: ["QC"], source_url: "https://www.simplii.com/en/rates/loan-rates.html" }], sources: { simplii: "current" } } });
  });
  await page.goto("/assistant/magasiner?category=personal_loan");
  await expect(page.getByTestId("smart-match-personal_loan")).toContainText("Sur soumission — taux personnel inconnu");
  await page.getByLabel("Type de financement").selectOption("revolving");
  const match = page.getByTestId("smart-match-credit_line");
  await expect(match).toContainText("Sur soumission — taux personnel inconnu");
  await expect(match).not.toContainText("/100");
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("anatole:shopping-draft:v1")!).entries.personal_loan.answers)).toMatchObject({ loan_amount: 25000, repayment_style: "revolving" });
  await testInfo.attach(`loans-${testInfo.project.name}`, { body: await page.screenshot({ path: testInfo.outputPath(`smart-match-loans-${testInfo.project.name}.png`), fullPage: true }), contentType: "image/png" });
});

test("Quebec excludes unavailable provincial products and English errors remain explicit", async ({ page }) => {
  await draft(page, "personal_loan", { province: "QC", loan_amount: 25000, repayment_style: "fixed" });
  await page.addInitScript(() => localStorage.setItem("anatole.preferences.v0.4", JSON.stringify({ language: "en", theme: "blue" })));
  let failed = true;
  await page.route("**/shopping/products/personal_loan", route => failed
    ? route.fulfill({ status: 404, json: { detail: "Not Found" } })
    : route.fulfill({ json: { offers: [{ ...card, category: "personal_loan", institution: "Simplii", pricing: "quote", annual_rate: null, excluded_provinces: ["QC"], eligibility_source_url: "https://www.simplii.com/en/faq.html" }], sources: { simplii: "current" } } }));
  await page.goto("/assistant/magasiner?category=personal_loan");
  const match = page.getByTestId("smart-match-personal_loan");
  await expect(match.getByRole("alert")).toContainText("Product comparison is temporarily unavailable");
  failed = false;
  await match.getByRole("button", { name: "Retry" }).click();
  await expect(match).toContainText("Offers excluded in your province");
  await expect(match.locator("article")).toHaveCount(0);
  await expect(match.getByRole("link", { name: /Simplii/ })).toHaveAttribute("href", "https://www.simplii.com/en/faq.html");
});
