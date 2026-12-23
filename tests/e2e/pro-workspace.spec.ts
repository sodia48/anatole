import { expect, test } from "@playwright/test";

const time = "2026-10-06T14:00:00Z";
const items = ["RY","NA"].map((symbol,i)=>({
  ticker:symbol+".TO", symbol, name:i?"Banque Nationale":"Banque Royale", sector:"Financials",
  exchange:"TSX",currency:"CAD",weight:50,price:100+i,previous_close:99,change:1+i,
  day_high:105,day_low:98,change_percent:1+i,volume:2000,timestamp:time,source:"fixture",delayed:true,
}));

test.beforeEach(async ({page})=>{
  await page.route("**/api/account/me",route=>route.fulfill({status:401,json:{detail:"Connexion requise"}}));
  await page.addInitScript(()=>{
    localStorage.setItem("anatole.preferences.v0.4",JSON.stringify({theme:"blue",language:"fr"}));
    localStorage.setItem("anatole.appearance-choice.v1","1");
    localStorage.setItem("anatole.watchlist.v1",JSON.stringify(["RY","NA"]));
    window.addEventListener("anatole:research",e=>document.body.dataset.picked=(e as CustomEvent).detail.symbol);
  });
  await page.route("**/api/v1/market/cockpit**",route=>route.fulfill({json:{
    universe:"S&P/TSX 60",universe_as_of:"2026-10-06",universe_source:"fixture",weighted_change_percent:1.5,
    breadth:{advancers:2,decliners:0,unchanged:0,advance_ratio:100},sectors:[],constituents:items,
    top_gainers:items,top_losers:[],generated_at:time,refresh_after_seconds:600,
  }}));
  await page.route("**/api/v1/market/watchlist",route=>route.fulfill({json:{
    tickers:["RY.TO","NA.TO"],items,summary:{advancers:2,decliners:0,unchanged:0,average_change_percent:1.5},
    details:{"RY.TO":{sector:"Financials",closes:[[1000,100],[87400,110]]}},
    generated_at:time,refresh_after_seconds:20,
  }}));
});

test("a duplicated Cockpit restores its selected layout, width, order and hidden widgets",async({page})=>{
  await page.goto("/cockpit");
  const selector=page.locator("[data-layout]");
  await expect(selector.locator("option")).toHaveCount(8);
  await page.locator("[data-company]").selectOption("NA");
  await expect(page.locator("body")).toHaveAttribute("data-picked","NA");
  await page.getByRole("button",{name:"Personnaliser",exact:true}).click();
  await page.locator('.pro-settings [name=title]').fill("Mon espace");
  await page.getByRole("button",{name:"Dupliquer",exact:true}).click();
  await expect(selector).toHaveValue("8");
  const breadth=page.locator('[data-block="breadth"]');
  await breadth.getByRole("button",{name:"Largeur"}).click();
  await breadth.getByRole("button",{name:"Monter"}).click();
  await page.locator(".pro-settings").getByLabel("Cotations",{exact:true}).uncheck();
  await page.reload();
  await expect(selector).toHaveValue("8");
  await expect(selector.locator("option:checked")).toHaveText("Mon espace");
  await expect(breadth).toHaveAttribute("data-half","true");
  await expect(page.locator("[data-block]").first()).toHaveAttribute("data-block","breadth");
  await expect(page.locator('[data-block="tape"]')).toHaveCount(0);
  await selector.selectOption("0");
  await expect(page.locator('[data-block="tape"]')).toBeVisible();
});

test("watchlist groups, notes, small charts and confirmed dates",async({page})=>{
  const starts_at="2027-01-15T15:30:00Z";
  await page.route("**/api/v1/discovery/earnings-calendar**",route=>route.fulfill({json:{
    events:items.map((item,i)=>({symbol:item.symbol,time_is_estimated:Boolean(i),starts_at,
      window_start:starts_at,window_end:starts_at,url:"https://example.com/announcement"})),
  }}));
  await page.goto("/watchlist");
  await expect(page.locator(".watch-group").filter({hasText:"Financials"})).toBeVisible();
  await expect(page.locator(".pro-spark")).toHaveCount(1);
  await expect(page.getByText(/Résultats confirmés/)).toHaveCount(1);
  const tool=page.locator(".watch-tools").filter({has:page.locator("a[href*='symbol=RY']")});
  await tool.locator("summary").click();
  await tool.locator("[name=label]").fill("Banques");
  await tool.locator("[name=note]").fill("Suivre la publication");
  const save = tool.getByRole("button",{name:"Enregistrer"});
  await expect.poll(()=>save.evaluate(button=>{
    const nav = document.querySelector(".mobile-bottom-nav")?.getBoundingClientRect();
    const rect = button.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left+rect.width/2, rect.top+rect.height/2);
    return button.contains(hit) && (!nav?.height || rect.bottom <= nav.top);
  })).toBe(true);
  await tool.getByRole("button",{name:"Enregistrer"}).click();
  await page.reload();
  await expect(tool.locator("summary")).toContainText("Banques");
  await tool.locator("summary").click();
  await expect(tool.locator("textarea")).toHaveValue("Suivre la publication");
  await page.goto("/cockpit");
  await page.locator("[data-layout]").selectOption("2");
  await expect(page.locator(".pro-lists h3")).toHaveCount(2);
});

test("a combined RSI and relative-volume rule reaches the existing evaluator",async({page})=>{
  await page.route("**/api/v1/workspace/alerts/evaluate",route=>route.fulfill({json:{
    items:[],triggered_count:0,monitored_count:1,unavailable_count:0,generated_at:time,refresh_after_seconds:30,
  }}));
  await page.goto("/alertes?symbol=RY");
  await expect(page.locator("#alert-symbol")).toHaveValue("RY");
  await page.locator("#alert-metric").selectOption("rsi_14");
  await page.locator("#alert-operator").selectOption("below");
  await page.locator("#alert-threshold").fill("30");
  await page.locator("#alert-match").selectOption("all");
  const request=page.waitForRequest("**/api/v1/workspace/alerts/evaluate");
  await page.getByRole("button",{name:"Créer",exact:true}).click();
  expect((await request).postDataJSON().rules[0]).toMatchObject({
    symbol:"RY",metric:"rsi_14",operator:"below",threshold:30,match:"all",
    conditions:[{metric:"relative_volume",threshold:2,operator:"above"}],
  });
});
