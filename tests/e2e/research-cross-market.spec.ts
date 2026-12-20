import { expect, test } from "@playwright/test";

test.beforeEach(async ({page})=>{
  await page.addInitScript(()=>{
    localStorage.setItem("anatole.preferences.v0.4",JSON.stringify({theme:"blue",language:"fr"}));
    localStorage.setItem("anatole.appearance-choice.v1","1");
  });
});

test("contextual routes keep the selected security, peers, province and period",async({page})=>{
  await page.goto("/comparateur?symbols=NA,RY,TD&period=3mo&security=NA.TO");
  const nav=page.locator("nav.pro-bar");
  await expect(nav.locator(".pro-name")).toContainText("NA.TO");
  const anchor=nav.getByRole("link",{name:"Canada 360"});
  await expect(anchor).toHaveAttribute("href",/region=QC/);
  await expect(anchor).toHaveAttribute("href",/period=3mo/);
  await expect(nav.getByRole("link",{name:"Fondamentaux"})).toHaveAttribute("href",/^\/focus\/NA\.TO\?security=NA\.TO&view=financials/);
  await expect(nav.getByRole("link",{name:"Institutions"})).toHaveAttribute("href",/^\/institutions\?security=NA\.TO/);
  await nav.getByRole("button",{name:"Épingler"}).click();
  await page.reload();
  await expect(nav.getByRole("button",{name:"Épinglé"})).toBeVisible();
  await page.goto("/comparateur?security=US%3AAAPL&symbols=US%3AAAPL,US%3AMSFT");
  await expect(nav.locator(".pro-name")).toContainText("US:AAPL");
  await expect(nav).toContainText("Titre épinglé conservé");
  await page.goBack();
  await expect(nav.locator(".pro-name")).toContainText("NA.TO");
});

test("common dates, local favorites and source failure retain the last calculation",async({page})=>{
  let error=false;
  const series=["NA.TO","^GSPTSE","BOC:10Y"].map((symbol,i)=>({
    symbol,rate:i===2,source:"Fixture",as_of:"2025-01-03",first:"2025-01-02",last:"2025-01-03",unit:["CAD","points","%"][i],
    change:0,drawdown:0,vol:null,stale:false,points:[["2025-01-02",1,100],["2025-01-03",1,100]],
  }));
  await page.route("**/api/v1/analysis/cross-market",async route=>{
    const body=route.request().postDataJSON();
    if(error||body.symbols.join(",")!=="NA.TO,^GSPTSE,BOC:10Y")return route.fulfill({status:503,json:{}});
    return route.fulfill({json:{missing:[],result:{series,matrix:series.map(()=>[null,null,null]),samples:1,frequency:"daily",observations:2,periods:["2025-01-02","2025-01-03"]}}});
  });
  await page.goto("/comparateur?symbols=NA,RY&security=NA.TO");
  await expect.poll(()=>page.evaluate(()=>localStorage.getItem("anatole:comparison-symbols:v1"))).toBe('["NA","RY"]');
  const panel=page.locator("[data-cross-market]");
  const open=page.locator("summary").filter({hasText:"Comparer avec un indice"});
  await open.click();
  const run=panel.getByRole("button",{name:"Comparer les séries"});
  await run.click();
  await expect(panel.getByRole("img")).toBeVisible();
  await expect(panel).toContainText("2025-01-03");
  await panel.getByRole("slider").press("Home");
  await expect(panel.locator("strong").last()).toContainText("2025-01-02");
  await panel.getByRole("button",{name:"Enregistrer"}).click();
  error=true;
  await run.click();
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(panel.getByRole("img")).toBeVisible();
  await page.reload();
  await open.click();
  await expect(panel.getByLabel("Favoris locaux")).toContainText("BOC:10Y");
});
