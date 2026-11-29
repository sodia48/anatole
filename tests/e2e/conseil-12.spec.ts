import { expect, test } from "@playwright/test";

const profile = {
  currency: "CAD", goal_type: "home", goal_name: "Maison", horizon_years: 5,
  target_amount: 100000, current_savings: 25000, monthly_contribution: 500,
  essential_monthly_expenses: 2500, liquid_reserve: 10000, high_interest_debt: false,
  income_stability: "high", liquidity_need: "medium", loss_comfort: "medium", experience: "intermediate",
};

test("Conseil 12 Pulse explique trois chiffres sans inventer les données absentes", async ({ page }, testInfo) => {
  await page.goto("/assistant", { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("conseil-priority-metrics")).toHaveCount(0);
  await expect(page.getByTestId("conseil-next-action")).toHaveCount(1);
  await expect(page.getByTestId("conseil-mode-simple")).toHaveAttribute("aria-pressed", "true");
  await page.addInitScript((value) => window.localStorage.setItem("anatole:advisor-profile:v1", JSON.stringify(value)), profile);
  await page.reload({ waitUntil: "domcontentloaded" });
  const metrics = page.getByTestId("conseil-priority-metrics");
  await expect(metrics.locator("article")).toHaveCount(3);
  await metrics.locator("summary").first().click();
  await expect(metrics).toContainText(/Montant d’épargne|Savings amount/);
  await testInfo.attach("conseil12-pulse", { body: await page.screenshot(), contentType: "image/png" });
});

test("Conseil 12 simule, garde un scénario et restaure le mode Explorer", async ({ page }, testInfo) => {
  await page.addInitScript((value) => window.localStorage.setItem("anatole:advisor-profile:v1", JSON.stringify(value)), profile);
  await page.goto("/assistant", { waitUntil: "domcontentloaded" });
  await page.getByTestId("conseil-space-projects").click();
  const sim = page.getByTestId("conseil-simulator");
  await expect(sim).toBeVisible();
  await expect(page.getByTestId("advisor-scenario-lab")).toBeVisible();
  const monthly = page.getByTestId("advisor-monthly-delta");
  await monthly.focus();
  await monthly.press("ArrowRight");
  await monthly.press("ArrowRight");
  await page.getByPlaceholder(/Nom du scénario|Scenario name/).fill("Conseil 12 test");
  await page.getByTestId("advisor-scenario-lab").getByRole("button", { name: /Enregistrer|Save/ }).click();
  await expect(page.getByTestId("advisor-scenario-lab")).toContainText("Conseil 12 test");
  await testInfo.attach("conseil12-simulation", { body: await page.screenshot(), contentType: "image/png" });
  await sim.getByRole("button", { name: /Rembourser une dette|Repay debt/ }).click();
  await page.getByTestId("conseil-debt-simulator").getByLabel(/Solde de la dette|Debt balance/).fill("10000");
  await page.getByTestId("conseil-debt-simulator").getByLabel(/Taux annuel déclaré|Stated annual rate/).fill("12");
  await page.getByTestId("conseil-debt-simulator").getByLabel(/Paiement mensuel|Monthly payment/).fill("500");
  await page.getByTestId("conseil-debt-simulator").getByLabel(/Remboursement anticipé unique|One-time prepayment/).fill("2000");
  await expect(page.getByTestId("conseil-debt-result")).toBeVisible();
  await page.getByTestId("conseil-mode-explorer").click();
  await expect(page.getByTestId("advisor-command-center")).toBeVisible();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("conseil-mode-explorer")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("advisor-tab-scenarios").click();
  await expect(page.getByTestId("advisor-scenario-lab")).toContainText("Conseil 12 test");
});

test("Conseil 12 contextualise l’assistant et exige le consentement pour le profil", async ({ page }) => {
  await page.addInitScript((value) => window.localStorage.setItem("anatole:advisor-profile:v1", JSON.stringify(value)), profile);
  const bodies: Array<Record<string, unknown>> = [];
  await page.route("**/api/anatole/api/v1/workspace/assistant", async (route) => {
    bodies.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      intent: "advisor", title: "Explication", answer: "Réponse éducative.", facts: [], links: [], sources: [],
      suggestions: [], confidence: "limitée", disclaimer: "Information éducative.", guardrail_triggered: false,
      plan: null, generated_at: "2026-11-26T00:00:00Z",
    }) });
  });
  await page.goto("/assistant", { waitUntil: "domcontentloaded" });
  await page.getByTestId("conseil-space-projects").click();
  const assistant = page.getByTestId("conseil-context-assistant");
  await assistant.getByRole("button", { name: /Demander à Anatole|Ask Anatole/ }).click();
  await assistant.getByLabel(/Votre question|Your question/).fill("Que dois-je regarder ?");
  await assistant.getByRole("button", { name: /Envoyer|Send/ }).click();
  await expect(page.getByTestId("conseil-context-answer")).toBeVisible();
  expect(bodies[0].advisor_profile).toBeNull();
  expect(bodies[0].portfolio_positions).toEqual([]);
  expect(bodies[0].advisor_context).toEqual({ space: "projects" });
  await assistant.getByRole("checkbox").check();
  await assistant.getByLabel(/Votre question|Your question/).fill("Que dois-je regarder ?");
  await assistant.getByRole("button", { name: /Envoyer|Send/ }).click();
  await expect.poll(() => bodies.length).toBe(2);
  expect(bodies[1].advisor_profile).toMatchObject({ goal_name: "Maison" });
  expect(bodies[1].advisor_context).toMatchObject({ space: "projects", scenario_kind: "savings" });
});

test("Conseil 12 conserve quatre espaces sans débordement mobile", async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith("mobile"));
  await page.goto("/assistant", { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("conseil-spaces").getByRole("button")).toHaveCount(4);
  for (const space of ["today", "projects", "shop", "dossier"] as const) {
    await page.getByTestId(`conseil-space-${space}`).click();
    await expect(page.getByTestId(`conseil-${space}`)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  }
  await testInfo.attach("conseil12-mobile", { body: await page.screenshot(), contentType: "image/png" });
});
