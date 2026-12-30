import { expect, test } from "@playwright/test";
import { amount, delta } from "../../apps/web/components/canada/canada360-format";

test("Canada 360 keeps units, signs, precision and missing observations", () => {
  expect(amount(null, "percent", "fr")).toBe("N/D");
  expect(amount(0, "percent", "en")).toBe("0.00%");
  expect(amount(-12500000000, "currency", "fr")).toMatch(/^−12,50\sG CAD$/);
  expect(amount(583240000000, "currency", "fr", true)).toMatch(/^583\s240\s000\s000 CAD$/);
  expect(amount(9132456, "persons", "en", true)).toBe("9,132,456");
  expect(delta(0.00025, "percent", "en")).toBe("+<0.01%");
  expect(delta(0.00025, "percent", "en", "", true)).toBe("+0.00025%");
  expect(delta(-0.3, "points", "fr")).toContain("−0,3");
  expect(delta(1.25, "percent", "fr")).toMatch(/^\+1,25\s%$/);
});

test("aligned comparison retains gaps, colors and original CSV values", async ({page}) => {
  const series = ["QC","ON","BC"].map((region, i) => ({
    region, key:"net_debt_gdp", label_fr:"Dette / PIB", label_en:"Debt / GDP",
    phase:"estimate", scope:"provincial", basis:"fiscal", unit:"%",
    observations:[[2019,3+i],[2020,0],[2022,-1.2345+i]],
  }));
  await page.route("**/canada/public-finance",r=>r.fulfill({json:{series}}));
  await page.goto("/canada/observatoire?view=compare");
  const viz=page.locator("#compare-0");
  await expect(viz.locator("output")).toContainText("2022–2023");
  const stroke=viz.locator("path[stroke-linejoin]").first();
  await expect(stroke).toHaveAttribute("d",/^M.*L.*M/);
  const color=await stroke.getAttribute("stroke");
  await viz.locator("input").press("ArrowLeft");
  await expect(viz.locator("output")).toContainText("2020–2021");
  await expect(viz.locator("output")).toContainText("0 %");
  const file=page.waitForEvent("download");
  await viz.locator("[data-download]").click();
  const stream=await (await file).createReadStream();
  let csv="";
  for await(const chunk of stream)csv+=chunk.toString();
  expect(csv).toContain('"-1.2345"');
  await page.locator('[data-set=picked][value=QC]').uncheck();
  await page.locator('[data-set=picked][value=QC]').check();
  await expect(viz.locator("path[stroke-linejoin]").last()).toHaveAttribute("stroke",color!);
});
