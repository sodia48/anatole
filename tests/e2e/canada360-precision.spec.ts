import { expect, test } from "@playwright/test";

for (const lang of ["fr","en"] as const) {
  test("Canada 360 · precision and FX units · "+lang, async ({page},info)=>{
    const fr=lang==="fr";
    const width=info.project.name==="mobile-iphone-14"?320:info.project.name==="mobile-pixel-7"?375:1440;
    await page.setViewportSize({width,height:width===1440?960:820});
    await page.addInitScript(language=>{
      localStorage.setItem("anatole.preferences.v0.4",JSON.stringify({language,theme:language==="fr"?"light":"dark"}));
    },lang);
    await page.route("**/api/canada-assistant?*",route=>route.fulfill({contentType:"text/html",body:"<!doctype html><title>Fixture</title>"}));
    const metric=(key:string,value:number|null,unit:string,change:number|null=null,kind="percent")=>({
      key,label:key,value,unit,category:"Fixture",change,change_kind:kind,official:false,derived:false,delayed:false,
      source_name:"Synthetic source",source_url:"https://example.invalid/series",reference_period:null,
      observed_at:"2026-05-18T16:00:00Z",freshness:"fresh",
    });
    let requests=0;
    await page.route("**/api/anatole/api/v1/canada/overview?*",route=>{
      const language=new URL(route.request().url()).searchParams.get("lang");
      if(language===lang) ++requests;
      return route.fulfill({json:{
        language,status:"ok",generated_at:"2026-05-18T16:00:00Z",refresh_after_seconds:600,
        macro:[metric("inflation_yoy",2.12567,"percent",-.004,"points"),metric("missing",null,"units")],
        rates:[{...metric("curve_10y_2y",-.004,"percent",null,"points"),derived:true},metric("canada_2y",3.45678,"percent")],
        markets:[{...metric("usd_cad",1.234567,"cad_per_usd",.004),label:"USD/CAD",delayed:true}],
        provinces:[],issues:[],sources:["statcan","provinces"].map(key=>({key,label:key,status:"ok",detail:null})),
      }});
    });
    await page.goto("/canada",{waitUntil:"domcontentloaded"});
    await expect(page.locator("html")).toHaveAttribute("data-language",lang);
    const fx=page.getByRole("article").filter({has:page.getByRole("heading",{name:"USD/CAD",exact:true})});
    const summary=fx.locator("summary");
    const raw=fr?"1 USD = 1,234567 CAD":"1 USD = 1.234567 CAD";
    const exact=fx.getByText(raw,{exact:true});
    await expect(summary).toHaveText(fr?"1 USD = 1,23 CAD":"1 USD = 1.23 CAD");
    await expect(exact).toBeHidden();
    await expect(fx).toContainText(fr?"Potentiellement différé":"Potentially delayed");
    await expect(fx.getByRole("link",{name:"Synthetic source"})).toHaveAttribute("href","https://example.invalid/series");
    await expect(fx).toContainText(fr?"+<0,01 %":"+<0.01%");
    const spread=page.getByRole("article").filter({has:page.getByRole("heading",{name:"curve_10y_2y",exact:true})});
    await expect(spread).toContainText(fr?"−<0,01 pp":"−<0.01 pp");
    await expect(page.getByRole("article").filter({has:page.getByRole("heading",{name:"missing",exact:true})})).toContainText(fr?"N/D":"N/A");
    const fit=async()=>{
      expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
      expect(await fx.evaluate(node=>node.scrollWidth-node.clientWidth)).toBeLessThanOrEqual(1);
    };
    await fit();
    await summary.evaluate(node=>node.scrollIntoView({block:"center",behavior:"instant"}));
    expect((await summary.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    if(width<800) await summary.tap();
    else await summary.click();
    await expect(exact).toBeVisible();
    await fit();
    await info.attach("cad-"+lang+"-"+width,{contentType:"image/png",body:await page.screenshot({animations:"disabled"})});
    await summary.press("Enter");
    await expect(exact).toBeHidden();
    await summary.press("Space");
    await expect(exact).toBeVisible();
    const toggle=page.getByRole("checkbox",{name:fr?"Valeurs exactes":"Exact values",exact:true});
    await expect(toggle).not.toBeChecked();
    await toggle.press("Space");
    await expect(toggle).toBeChecked();
    await expect(summary).toHaveCount(0);
    await expect(exact).toBeVisible();
    await expect(spread).toContainText(fr?"−0,004 pp":"−0.004 pp");
    await expect(fx).toContainText(fr?"+0,004 %":"+0.004%");
    await fit();
    await toggle.uncheck();
    await expect(summary).toBeVisible();
    await expect(exact).toBeHidden();
    expect(requests).toBe(1);
  });
}
