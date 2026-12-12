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
  await testInfo.attach(`banking-${testInfo.project.name}`, { body: await page.screenshot({ path: testInfo.outputPath(`smart-match-banking-${testInfo.project.name}.png`), fullPage: true }), contentType: "image/png" });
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
  await expect(match.getByRole("alert")).toContainText("Le service de comparaison des comptes est momentanément indisponible");
  mode = "unavailable";
  await match.getByRole("button", { name: "Réessayer" }).click();
  await expect(match.getByTestId("bank-sources-unavailable")).toBeVisible();
  mode = "stale";
  await page.reload();
  await expect(match).toContainText("Donnée périmée — exclue du classement");
  await expect(match).toContainText("Score non calculable");
});


test("source disclosure refreshes without hiding cards or losing comparison choices", async ({ page }, testInfo) => {
  await setup(page);
  let calls = 0;
  let release: () => void = () => {};
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/shopping/bank-products", async route => {
    calls++;
    if (calls === 2) { await wait; return route.fulfill({ status: 503, json: { detail: "unavailable" } }); }
    return route.fulfill({ json: { offers: [sample], sources: { eq_savings: "current", tangerine_chequing: "unavailable", simplii_chequing: "stale" }, source_details: {
      eq_savings: { institution: "EQ Bank", source_url: sample.source_url, verified_at: "2026-12-05T12:00:00Z", checked_at: "2026-12-05T12:01:00Z", refresh_in_progress: false },
      tangerine_chequing: { institution: "Tangerine", source_url: "https://www.tangerine.ca/en/personal/spend/chequing-account", verified_at: null, checked_at: "2026-12-05T12:01:00Z", refresh_in_progress: false },
      simplii_chequing: { institution: "Simplii Financial", source_url: "https://www.simplii.com/en/bank-accounts/no-fee-chequing.html", verified_at: "2026-12-04T23:00:00Z", checked_at: "2026-12-05T12:01:00Z", refresh_in_progress: false },
    } } });
  });
  await page.goto("/assistant/magasiner?category=banking");
  const match = page.getByTestId("smart-match-banking");
  const sources = match.getByTestId("smart-match-sources");
  await expect(sources).toContainText("1 sources vérifiées et actuelles");
  await expect(sources).toContainText("1 indisponibles · 1 périmées");
  await expect(sources).toContainText("pas des taux en temps réel");
  await expect(sources.locator("li").first()).not.toBeVisible();
  await sources.getByText("Sources et fraîcheur", { exact: true }).click();
  await expect(sources.getByRole("link", { name: "Consulter la source officielle" })).toHaveCount(3);
  await expect(sources).toContainText("Dernière collecte réussie");
  await expect(sources).toContainText("Dernière tentative");
  await match.getByRole("button", { name: "Comparer", exact: true }).click();
  await sources.getByRole("button", { name: "Actualiser", exact: true }).click();
  await expect(sources.getByRole("button", { name: "Actualisation…" })).toBeDisabled();
  await expect(match.locator("article")).toBeVisible();
  release();
  await expect(match.getByRole("alert")).toContainText("momentanément indisponible");
  await expect(match.locator('button[aria-pressed="true"]')).toHaveCount(1);
  await match.getByRole("button", { name: "Réessayer" }).click();
  await expect(match.getByRole("alert")).toHaveCount(0);
  await expect(sources.getByRole("button", { name: "Actualiser", exact: true })).toBeEnabled();
  expect(calls).toBe(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await testInfo.attach("sources-after", { body: await page.screenshot({ path: testInfo.outputPath(`smart-match-sources-after-${testInfo.project.name}.png`), fullPage: true }), contentType: "image/png" });
});

test("new account connector respects provincial exclusions", async ({ page }) => {
  await setup(page);
  await page.route("**/shopping/bank-products", route => route.fulfill({ json: { offers: [{ ...sample, institution: "Simplii Financial", excluded_provinces: ["QC"] }], sources: { simplii_chequing: "current" } } }));
  await page.goto("/assistant/magasiner?category=banking");
  const match = page.getByTestId("smart-match-banking");
  await expect(match).toContainText("Certaines offres ne sont pas accessibles dans votre province");
  await expect(match.locator("article")).toHaveCount(0);
});
