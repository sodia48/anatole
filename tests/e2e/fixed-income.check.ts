import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

test.beforeEach(({ page }) => {
  page.on("console", message => {
    if (message.type() === "error") expect.soft(message.text()).not.toMatch(/hydration|hydrating|React error #418/i);
  });
  page.on("response", response => {
    const path = new URL(response.url()).pathname;
    if (path === "/taux-obligations" || path === "/anatole-bonds.mjs") {
      expect.soft(response.status(), path).toBeLessThan(400);
    }
  });
});

test.afterEach(async ({ page }) => {
  expect((await page.pageErrors()).map(error => error.message)).toEqual([]);
});

async function checkWidth(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth
    - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
}

test("Courbes, comparaison, dates manquantes et export CSV", async ({ page, isMobile }) => {
  await page.goto("/taux-obligations");
  const tabs = page.getByRole("navigation", { name: "Rates and bonds sections" });
  await expect(tabs.getByRole("link")).toHaveCount(5);
  const periods = page.locator("[data-ranges]:visible");
  await expect(periods.locator("a:visible")).toHaveText(
    ["1J", "1S", "1M", "3M", "1A", "5A", "10A"], { useInnerText: true },
  );
  await periods.locator('[data-period="1W"]').click();
  await page.waitForURL(/period=1W.*#courbe/);
  await expect(periods.locator("[aria-current]")).toHaveAttribute("data-period", "1W");
  await expect(page.locator("#courbe svg path")).toHaveCount(2);
  await expect(page.locator("#courbe")).toContainText("2024-03-11");
  await expect(page.locator("#courbe")).toContainText("2024-03-14");
  await expect(page.getByText("périmée", { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await page.locator('#courbe a[aria-label^="5Y"]').click();
  await page.waitForURL(/period=1W.*tenor=5Y.*#historique/);
  const history = page.locator("#historique:visible");
  const plot = history.locator("[data-timeplot]");
  await expect(plot).toHaveAccessibleName(/5Y.*2Y/);
  await expect(plot.locator("svg path")).toHaveCount(2);
  await expect(history.locator("tbody tr")).toHaveCount(4);
  await expect(history.getByText("3,40 %", { exact: true }).first()).toBeVisible();
  await expect(history.getByText("3,55 %", { exact: true }).first()).toBeVisible();
  await expect(history.getByText("+15 pb", { exact: true })).toBeVisible();
  const slider = history.locator("[data-scrub]");
  const start = { position: { x: 8, y: 40 } };
  if (isMobile) await plot.tap(start);
  else await plot.click(start);
  await expect(slider).toHaveValue("0");
  await expect(plot.locator("[data-cursor]")).toBeVisible();
  await expect(slider).toHaveAttribute("aria-valuetext", /2024-03-11.*3,40 %.*3,00 %.*40 pb/s);
  await slider.press("ArrowRight");
  await expect(slider).toHaveAttribute("aria-valuetext", /2024-03-12.*35 pb/s);
  await slider.press("ArrowRight");
  await expect(slider).toHaveAttribute("aria-valuetext", /2024-03-13.*3,50 %.*—$/s);
  await checkWidth(page);

  const [file] = await Promise.all([
    page.waitForEvent("download"), history.locator("[data-csv]").click(),
  ]);
  expect(file.suggestedFilename()).toBe("Anatole-Canada-2024-03-11-2024-03-14.csv");
  expect((await readFile(await file.path(), "utf8")).split(/\r?\n/)).toEqual([
    "Date,2Y (%),3Y (%),5Y (%),7Y (%),10Y (%),Long (%),10Y-2Y (bp),5Y-2Y (bp)",
    "2024-03-11,3,3.2,3.4,3.5,3.8,3.9,80,40",
    "2024-03-12,3.1,3.2,3.45,3.6,3.85,4,75,35",
    "2024-03-13,,3.2,3.5,3.6,3.9,4,,",
    "2024-03-14,3.15,3.3,3.55,3.7,4,4.1,85,40",
  ]);
  await history.getByRole("link", { name: "Aucun" }).click();
  await page.waitForURL(/compare=off.*#historique/);
  await expect(plot.locator("svg path")).toHaveCount(1);
  await periods.locator('[data-period="1D"]').click();
  await page.waitForURL(/period=1D.*#courbe/);
  await expect(history.locator("tbody tr")).toHaveCount(2);
  await expect(page).toHaveURL(/period=1D.*tenor=5Y.*compare=off/);
});

test("Filtres cumulés, coupon et rendement publié distincts du rendement marché", async ({ page, isMobile }) => {
  await page.goto("/taux-obligations?tab=issues");
  const hub = page.locator('main[class*="FixedIncomeClient"]:visible');
  await expect(hub).toHaveCount(1);
  const rows = hub.locator("[data-issues] tbody tr");
  await expect(rows).toHaveCount(2);
  // The second issuer record has a numeric yield but no supporting source.
  await expect(rows.filter({ hasText: "FIX000102" }).locator("td").nth(7)).toHaveText("—");
  const form = hub.locator('form[action="/taux-obligations"]');
  await form.locator("[name=query]").fill("FIX000101");
  await form.locator("[name=province]").selectOption("ON");
  await form.locator("[name=city]").fill("Toronto");
  await form.locator("[name=maturity_year]").fill("2036");
  await form.locator("[name=currency]").selectOption("CAD");
  await form.locator("[name=type]").selectOption("green");
  await form.getByRole("button", { name: "Filtrer" }).click();
  await page.waitForURL(/currency=CAD/);
  await expect(rows).toHaveCount(1);
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject({
    tab: "issues", query: "FIX000101", province: "ON", city: "Toronto",
    maturity_year: "2036", currency: "CAD", type: "green",
  });
  const cells = rows.locator("td");
  await expect(cells.nth(3)).toContainText("3,50 %");
  await expect(cells.nth(6)).toHaveText("FIX000101");
  const toggle = hub.getByRole("checkbox", { name: "Valeurs exactes", exact:true });
  const reported = isMobile ? hub.locator("p b") : cells.nth(7);
  await expect(toggle).not.toBeChecked();
  await expect(reported.getByText("3,86 %", { exact:true })).toBeVisible();
  await expect(reported.getByText("3,862 %", { exact:true })).toBeHidden();
  if (isMobile) await toggle.tap();
  else await toggle.press("Space");
  await expect(toggle).toBeChecked();
  await expect(reported.getByText("3,86 %", { exact:true })).toBeHidden();
  await expect(reported.getByText("3,862 %", { exact:true })).toBeVisible();
  await expect(cells.nth(7)).toContainText("3,862 %");
  await expect(cells.nth(8)).toHaveText("—");
  if (isMobile) {
    await expect(page.getByRole("heading", { name: "Synthetic issuer" })).toBeVisible();
    await expect(hub.locator("p b").getByText("3,862 %", { exact: true })).toBeVisible();
  }
  await checkWidth(page);
  await form.locator("[name=currency]").selectOption("USD");
  await form.getByRole("button", { name: "Filtrer" }).click();
  await page.waitForURL(/currency=USD/);
  await expect(hub).toHaveCount(1);
  await expect(hub.getByRole("status")).toContainText("Aucune émission trouvée");
  await expect(hub.getByRole("status")).toBeVisible();
  await expect(rows).toHaveCount(0);
  await form.getByRole("link", { name: "Réinitialiser" }).click();
  await expect(rows).toHaveCount(2);
});

test("Simulator uses two discounted payments and seven independently priced shocks", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("anatole.preferences.v0.4",
    JSON.stringify({ language: "en", theme: "dark" })));
  await page.goto("/taux-obligations");
  await expect(page.locator("[data-ranges] a:visible")).toHaveText(
    ["1D", "1W", "1M", "3M", "1Y", "5Y", "10Y"], { useInnerText: true },
  );
  await page.getByRole("navigation", { name: "Rates and bonds sections" })
    .getByRole("link", { name: "Simulator" }).click();
  await page.waitForURL(/tab=simulator/);
  const form = page.locator("form[data-bond]:visible");
  const result = (key: string) => form.locator(`[data-result="${key}"] > span:visible`);
  const value = async (key: string) => Number((await result(key).innerText()).replace(/[$,%\s]/g, ""));
  await expect(result("price")).toContainText("10,000.00");
  for (const [key, n] of Object.entries({ face: 2000, coupon: 6, years: 1, yield: 6, shock: 100 })) {
    await form.locator(`[name="${key}"]`).fill(String(n));
  }
  await form.getByRole("button", { name: "Calculate" }).click();
  // Closed-form valuation of exactly two payments, independent of the runtime module.
  const price = (shift: number) => {
    const factor = 1.03 + shift / 20_000;
    return 60 / factor + 2060 / factor ** 2;
  };
  expect(await value("price")).toBe(2000);
  expect(await value("interest")).toBe(60);
  expect(await value("rate")).toBe(7);
  expect(await value("scenario")).toBeCloseTo(price(100), 2);
  expect(await value("gain")).toBeCloseTo(price(100) - 2000, 2);
  expect(await value("change")).toBeCloseTo((price(100) - 2000) / 20, 2);
  expect(await value("duration")).toBeCloseTo((30 / 1.03 + 2060 / 1.03 ** 2) / 2060, 2);
  await expect(form.locator("[data-shift]")).toHaveCount(7);
  for (const bp of [-100, -50, -25, 0, 25, 50, 100]) {
    expect(await value("move" + bp)).toBeCloseTo(price(bp) - 2000, 2);
    const width = await form.locator(`[data-shift="${bp}"]`).evaluate(el => el.getBoundingClientRect().width);
    expect(width > 0).toBe(bp !== 0);
  }
  await checkWidth(page);
  await form.locator("[name=yield]").fill("3.101");
  await form.locator("[name=shock]").fill("50");
  const toggle = form.getByRole("checkbox", { name: "Exact values", exact:true });
  await expect(result("rate")).toHaveText("3.60 %");
  await toggle.press("Space");
  await expect(result("rate")).toHaveText("3.601 %");
  await expect(form.locator("[name=yield]")).toHaveValue("3.101");
  await checkWidth(page);
  await form.locator("[name=years]").fill("1.25");
  await expect(form.locator("[data-warning]")).toBeVisible();
  await expect(form.locator("[data-results]")).toBeHidden();
  await form.getByRole("button", { name: "Reset" }).click();
  await expect(form.locator("[data-warning]")).toBeHidden();
  await expect(toggle).not.toBeChecked();
  await expect(result("price")).toContainText("10,000.00");
});
