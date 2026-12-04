import { expect, test } from "@playwright/test";

test("Conseil 13 part d'une intention et reprend Magasiner après actualisation", async ({ page }, testInfo) => {
  await page.goto("/assistant", { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("conseil-spaces").getByRole("button")).toHaveCount(4);
  await expect(page.getByTestId("conseil-next-action")).toContainText(/Acheter une maison|Buy a home/);
  if (testInfo.project.name.startsWith("mobile")) {
    await expect(page.getByRole("button", { name: "Ouvrir Anatole Assistant" })).toBeHidden();
    const overlapsFeedback = await page.evaluate(() => {
      const action = document.querySelector('[data-testid="conseil-next-action"] .anatole-ws_primaryButton__')?.getBoundingClientRect();
      const feedback = document.querySelector('button[aria-label="Signaler un problème"]')?.getBoundingClientRect();
      return Boolean(action && feedback && action.left < feedback.right && action.right > feedback.left && action.top < feedback.bottom && action.bottom > feedback.top);
    });
    expect(overlapsFeedback).toBe(false);
  }
  await page.getByTestId("conseil-next-action").getByRole("button", { name: /Acheter une maison|Buy a home/ }).click();
  await expect(page.getByTestId("conseil-projects")).toBeVisible();
  await expect(page.getByTestId("conseil-projects")).toContainText(/Compléter ces données|Add these details/);
  await page.getByTestId("conseil-projects").getByRole("button", { name: /Comparer des hypothèques|Compare mortgages/ }).click();
  await expect(page.getByTestId("conseil-shop")).toBeVisible();
  await expect(page.getByTestId("shopping-question-province")).toBeVisible();
  await page.getByTestId("shopping-question-province").getByRole("combobox").selectOption("QC");
  await expect(page.getByTestId("shopping-question-loan_amount")).toBeVisible();
  await page.getByTestId("shopping-question-loan_amount").getByRole("spinbutton").fill("350000");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("conseil-shop")).toBeVisible();
  await expect(page.getByTestId("shopping-question-loan_amount").getByRole("spinbutton")).toHaveValue("350000");
  await page.getByTestId("shopping-continue").click();
  await page.getByTestId("shopping-question-amortization").getByRole("button", { name: /25 ans|25 years/ }).click();
  await page.getByTestId("shopping-question-rate_comfort").getByRole("button", { name: /Paiement prévisible|Predictable payment/ }).click();
  await page.getByTestId("shopping-question-change_horizon").getByRole("button", { name: /5\+ ans|stay 5\+ years/ }).click();
  await page.getByTestId("shopping-question-payment_buffer").getByRole("button", { name: /Une certaine marge|Some room/ }).click();
  await expect(page.getByTestId("smart-match-mortgage")).toBeVisible();
  await expect(page.getByTestId("smart-match-mortgage")).toContainText(/Comparer des hypothèques publiées|Compare published mortgages/);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("anatole:shopping-draft:v1") ?? "{}"));
  expect(saved.entries.mortgage.answers).toMatchObject({ province: "QC", mortgage_stage: "purchase", loan_amount: 350000 });
  if (testInfo.project.name.startsWith("mobile")) {
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await testInfo.attach("conseil13-home-mobile", { body: await page.screenshot(), contentType: "image/png" });
  }
});

test("Conseil 13 garde les données et le mode en passant d'un espace à l'autre", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("anatole:advisor-profile:v1", JSON.stringify({
    currency: "CAD", goal_type: "home", goal_name: "Maison", horizon_years: 5, target_amount: 100000,
    current_savings: 25000, monthly_contribution: 500, essential_monthly_expenses: 2500,
    liquid_reserve: 10000, high_interest_debt: false, income_stability: "high", liquidity_need: "medium",
    loss_comfort: "medium", experience: "intermediate",
  })));
  await page.goto("/assistant", { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("conseil-priority-metrics").locator("article")).toHaveCount(3);
  await page.getByTestId("conseil-mode-explorer").click();
  await page.getByTestId("conseil-space-projects").click();
  await expect(page.getByTestId("advisor-command-center")).toBeVisible();
  await page.getByTestId("conseil-space-today").click();
  await page.getByTestId("conseil-space-projects").click();
  await expect(page.getByTestId("advisor-command-center")).toBeVisible();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("conseil-mode-explorer")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("conseil-projects")).toBeVisible();
});

test("Conseil 13 conserve quatre espaces en anglais et thème clair", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("anatole.preferences.v0.4", JSON.stringify({ language: "en", theme: "blue" })));
  await page.goto("/assistant", { waitUntil: "domcontentloaded" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "blue");
  await expect(page.locator("html")).toHaveAttribute("lang", "en-CA");
  await expect(page.getByTestId("conseil-spaces").getByRole("button")).toHaveCount(4);
  await expect(page.getByTestId("conseil-next-action")).toContainText("Buy a home");
  await page.getByTestId("conseil-space-shop").click();
  await expect(page.getByTestId("conseil-shop")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});
