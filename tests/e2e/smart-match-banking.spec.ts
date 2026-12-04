import { expect, test, type Page } from "@playwright/test";

test("banking proxy reaches the real branch API, including offers and sources", async ({ request }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium", "One unmocked proxy request; journeys cover all devices.");
  const response = await request.get("/api/anatole/api/v1/shopping/bank-products", { timeout: 30_000 });
  expect(response.status(), "Missing branch endpoint must fail this integration test").toBe(200);
  const body = await response.json();
  expect(Array.isArray(body.offers)).toBe(true);
  expect(body.sources).toEqual(expect.objectContaining({ eq_savings: expect.stringMatching(/^(current|stale|unavailable)$/) }));
});

const sample = {
  id: "test-eq", institution: "EQ Bank", name: "Personal Account — test fixture",
  categories: ["chequing", "savings"], monthly_fee: null, annual_rate: 1.5,
  unlimited_transactions: null, branch_service: false, pricing: "published", status: "current",
  conditions_fr: "Fixture : taux de base, bonus exclu.", conditions_en: "Fixture: base rate, bonus excluded.",
  fetched_at: new Date().toISOString(), source_url: "https://www.eqbank.ca/rates",
};
async function setup(page: Page) {
  // A recently checked legacy product exercises its score rendering too.
  // This caught an accidental recursive formatter masked by stale fixtures.
  await page.route("**/shopping/banking.json", async route => {
    const response = await route.fetch();
    const rows = await response.json();
    await route.fulfill({ json: rows.map((row: Record<string, unknown>) => ({ ...row, dataMode: "published", verifiedAt: new Date().toISOString() })) });
  });
  await page.addInitScript(() => localStorage.setItem("anatole:shopping-draft:v1", JSON.stringify({
    version: 1, selectedCategory: "banking", entries: { banking: { stage: "results", questionIndex: 0,
      answers: { province: "QC", banking_goal: "everyday", average_balance: 10000, branch_need: "never", monthly_transactions: 30, fee_tolerance: "zero" },
    } },
  })));
}

test("banking preserves comparison choices, missing facts and mobile layout", async ({ page }, testInfo) => {
  await setup(page);
  let requests = 0;
  await page.route("**/api/anatole/api/v1/shopping/bank-products", async route => {
    requests++;
    await route.fulfill({ json: { offers: [sample, { ...sample, id: "test-tangerine", institution: "Tangerine", name: "Chequing — test fixture", monthly_fee: 0, annual_rate: null }], sources: { eq_savings: "current", tangerine_chequing: "current" } } });
  });
  await page.goto("/assistant/magasiner?category=banking");
  const match = page.getByTestId("smart-match-banking");
  await expect(match.locator("article")).toHaveCount(2);
  await expect(match.getByText("Score non calculable", { exact: false })).toHaveCount(2);
  await match.getByLabel("Priorité de comparaison").selectOption("fee");
  await expect(match.locator("article").first()).toContainText("Tangerine");
  await match.getByRole("button", { name: "Comparer", exact: true }).first().click();
  await match.getByRole("button", { name: "Comparer", exact: true }).last().click();
  await expect(match.getByRole("heading", { name: "Votre comparaison" })).toBeVisible();
  expect(requests).toBe(1);
  await page.reload();
  await expect(match.getByLabel("Priorité de comparaison")).toHaveValue("fee");
  await expect(match.getByRole("heading", { name: "Votre comparaison" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await testInfo.attach(`banking-${testInfo.project.name}`, { body: await page.screenshot({ path: `docs/smart-match-banking-${testInfo.project.name}.png`, fullPage: true }), contentType: "image/png" });
});

test("questionnaire category load can retry without erasing saved answers", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("anatole:shopping-draft:v1", JSON.stringify({
    version: 1, selectedCategory: "banking", entries: { banking: { stage: "quiz", questionIndex: 1, answers: { province: "QC", banking_goal: "savings" } } },
  })));
  let failed = false;
  await page.route("**/shopping/questions/banking.json", async route => {
    if (!failed) { failed = true; return route.fulfill({ status: 503, body: "unavailable" }); }
    return route.continue();
  });
  await page.goto("/assistant/magasiner?category=banking");
  const error = page.getByRole("alert").filter({ hasText: "Questionnaire indisponible" });
  await expect(error).toBeVisible();
  await error.getByRole("button", { name: "Réessayer" }).click();
  await expect(page.getByRole("heading", { name: "Quel est ton besoin principal ?" })).toBeVisible();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("anatole:shopping-draft:v1")!));
  expect(saved.entries.banking.answers).toMatchObject({ province: "QC", banking_goal: "savings" });
});

test("banking distinguishes missing API, unavailable source and stale facts", async ({ page }) => {
  await setup(page);
  let mode = "404";
  await page.route("**/api/anatole/api/v1/shopping/bank-products", async route => {
    if (mode === "404") return route.fulfill({ status: 404, json: { detail: "Not Found" } });
    return route.fulfill({ json: { offers: mode === "stale" ? [{ ...sample, status: "stale" }] : [], sources: { eq_savings: mode === "stale" ? "stale" : "unavailable" } } });
  });
  await page.goto("/assistant/magasiner?category=banking");
  const match = page.getByTestId("smart-match-banking");
  await expect(match.getByRole("alert")).toContainText("API des comptes indisponible");
  mode = "unavailable";
  await match.getByRole("button", { name: "Réessayer" }).click();
  await expect(match.getByTestId("bank-sources-unavailable")).toBeVisible();
  mode = "stale";
  await page.reload();
  await expect(match).toContainText("Donnée périmée — exclue du classement");
  await expect(match).toContainText("Score non calculable");
});
