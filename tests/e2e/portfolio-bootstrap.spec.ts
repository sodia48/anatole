import { expect, test } from "@playwright/test";

function csv() {
  const rows=["date,return_pct"];
  for (const d=new Date("2020-01-01");rows.length<=200;d.setUTCDate(d.getUTCDate()+1)) {
    if (d.getUTCDay()%6 && d.toISOString().slice(0,10)!=="2020-01-06")
      rows.push(d.toISOString().slice(0,10)+","+(rows.length<=20?"-10":"2"));
  }
  return rows.join("\n");
}

for (const lang of ["fr","en"]) test("Bootstrap local CSV · "+lang, async ({page}, info)=>{
  await page.addInitScript(language=>{
    // Open a warmed guest session so background quotes cannot be confused with CSV traffic.
    for(const l of ["en","fr"]) sessionStorage.setItem("anatole:warmup:v3iz:"+l,"1");
    localStorage.setItem("anatole.appearance-choice.v1","1");
    localStorage.setItem("anatole.preferences.v0.4",JSON.stringify({
      language, theme:"dark",density:"comfortable",decimals:2,defaultRange:"1y",defaultUniverse:"tsx60",
    }));
  },lang);
  await page.route("**/api/account/me",route=>route.fulfill({status:401,json:{}}));
  await page.goto("/portefeuille");
  const lab=page.locator("#risk-lab");
  await expect(lab).toHaveAttribute("lang",lang);
  const box=lab.locator(".rl-boot");
  const get=(key:string)=>box.locator('[data-b="'+key+'"]');
  const activate=async (locator:ReturnType<typeof get>)=>{
    if (info.project.use.hasTouch) await locator.tap(); else await locator.click();
  };
  await activate(lab.locator(":scope > summary"));
  await activate(box.locator(":scope > summary"));
  await expect(get("min")).toHaveText("100");
  await expect(get("unit")).toHaveValue("CAD");
  await expect(get("calculate")).toBeDisabled();
  await expect(get("cash")).toBeHidden();
  await expect(get("complete")).toBeDisabled();
  await page.waitForLoadState("networkidle");
  const requests:string[]=[];
  page.on("request",r=>requests.push(r.resourceType()));
  await page.evaluate(()=>{
    const writes:string[]=[];
    Object.assign(window,{bootstrapWrites:writes});
    const before=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value) {
      writes.push(key);
      return before.call(this,key,value);
    };
  });
  const load=(data:string)=>get("file").setInputFiles({name:"synthetic.csv",mimeType:"text/csv",buffer:Buffer.from(data)});
  await load("x".repeat(65537));
  await expect(box).toHaveAttribute("data-state","file");
  await expect(get("calculate")).toBeDisabled();
  await load(csv().replace(",2\n",",N/D\n"));
  await expect(box).toHaveAttribute("data-state","file");
  await load(csv());
  await expect(get("dates")).toContainText("200");
  await expect(get("gaps")).toHaveText("1 / 4");
  await get("capital").fill("1000");
  await expect(get("complete")).toBeEnabled();
  await get("rights").check();
  await expect(get("calculate")).toBeDisabled();
  await get("complete").check();
  await activate(get("calculate"));
  await expect(get("miss")).toHaveText(lang==="fr"?"10,2 %":"10.2 %");
  await expect(get("loss")).toHaveText("10 %");
  await expect(get("cash")).toHaveText("100 CAD");
  await get("unit").selectOption("USD");
  await expect(get("cash")).toBeEmpty();
  await expect(get("rights")).not.toBeChecked();
  await expect(get("calculate")).toBeDisabled();
  await get("rights").check();
  await activate(get("calculate"));
  await expect(get("cash")).toHaveText("100 USD");
  await get("complete").uncheck();
  await expect(get("cash")).toBeEmpty();
  await expect(get("calculate")).toBeDisabled();
  await get("days").selectOption("10");
  await get("confidence").selectOption("99");
  await expect(get("min")).toHaveText("200");
  await load(csv().replace(/,(-10|2)($|\n)/g,",1.00$2"));
  await expect(box).toHaveAttribute("data-state","ready");
  await expect(get("rights")).not.toBeChecked();
  await get("complete").check();
  await get("rights").check();
  await activate(get("calculate"));
  await expect(get("miss")).toHaveText("0 %");
  await expect(get("cash")).toHaveText(lang==="fr"?"-104,62 USD":"-104.62 USD");
  await activate(get("exact").locator("summary"));
  await expect(get("full")).toBeVisible();
  await expect(get("full")).toContainText(/-104[,.]62212541120/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:info.outputPath("bootstrap-"+lang+".png")});
  await get("draw").fill("15");
  await expect(get("full")).toBeEmpty();
  await expect(get("cash")).toBeEmpty();
  await activate(get("calculate"));
  await expect(get("goal")).toHaveText(lang==="fr"?"1,5 %":"1.5 %");
  await get("days").selectOption("252");
  await expect(get("cash")).toBeEmpty();
  await activate(get("calculate"));
  await expect(get("cash")).toBeVisible();
  await load("date,return_pct\n2020-01-01,0");
  await expect(box).toHaveAttribute("data-state","file");
  await expect(get("cash")).toBeEmpty();
  await activate(box.locator(":scope > summary"));
  await expect(get("file")).toHaveValue("");
  expect(requests).toEqual([]);
  expect(await page.evaluate(()=>Reflect.get(window,"bootstrapWrites"))).toEqual([]);
});
