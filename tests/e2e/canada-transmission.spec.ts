import { expect, test } from "@playwright/test";

test("Canada 360 renders both charts when overlapping monthly observations exist",async({page})=>{
  const series = (factor: number)=>({
    frequency:"monthly", unit:"%", source:"playwright",
    history:Array.from({length:36},(_,n)=>[new Date(Date.UTC(2022,n,1)).toISOString().slice(0,10),factor*(1+n%7)])
  });
  for(const [path,result] of Object.entries({
    "fixed-income/references":{series:{Policy:series(2)}},
    "canada/economic-series":{series:{CPI:series(1),Unemployment:series(-1)}},
    "fixed-income/spreads":{series:{}},
    "fixed-income/decisions":{decisions:[{date:"2023-03-01"}]}
  })){
    await page.route("**/api/v1/"+path,r=>r.fulfill({json:result}));
  }
  await page.goto("/canada/observatoire?view=transmission");
  const panel=page.locator("[data-lab-panel]");
  await expect(panel.locator("[data-plots] .viz svg")).toHaveCount(2);
  await panel.locator("select[name=pair]").selectOption("1");
  await expect(panel.locator("[data-plots] .viz svg")).toHaveCount(2);
  await expect(panel.locator("[data-plots] .stats")).toContainText("-1");
  await expect(panel.locator("[role=alert]")).toHaveCount(0);
});
