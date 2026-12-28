import { test, expect } from "@playwright/test";

// Fictitious basket. Each displayed value is supplied by the route, before rounding.
const at = "2026-12-04T20:44:00Z";
const checked = "2026-12-04T20:59:00Z";
const quality = {
  availability: "available", freshness: "stale", as_of: at, checked_at: checked,
  currency: "CAD", provenance: "provider", session: "open", fallback: true, reason: null,
};
const weights = [33.27654, 6.25, 10, 25, 25.47346, 0];
const change = [.62, .8, .6, -.4, 0, 0];
const contributions = [.206314548, .05, .06, -.1, 0, null];
const sectors = ["Financials","Energy","Materials","Utilities","Industrials","Other"].map((sector, i) => ({
  sector, weight: weights[i], change_percent: change[i], contribution_pp: contributions[i],
  advancers: +(i < 3), decliners: +(i === 3), unchanged: +(i >= 4), carried: +(i === 0),
}));
const constituents = sectors.map(({sector, weight, change_percent}, i) => ({
  ticker: "F"+i+".TO", symbol: "F"+i, sector, weight, change_percent, change: change_percent,
  name: "Fixture "+i, price: 100+change_percent, previous_close: 100, exchange: "TOR", volume: 0,
  timestamp: i ? at : "2026-12-03T20:44:00Z", source: "fixture", delayed: true, carried: i === 0, currency: "CAD",
}));
const snapshot = {
  universe: "S&P/TSX 60", universe_source: "Fixture", universe_as_of: "2026-10-06",
  weighted_change_percent: .216314548, sectors, constituents, generated_at: checked, refresh_after_seconds: 60,
  top_gainers: constituents.slice(0,3), top_losers: [constituents[3]], quality,
  breadth: {advancers:3,decliners:1,unchanged:2,advance_ratio:75},
  coverage: { requested:7, completed:7, valid:6, missing:1, carried:1, zero_weights:0, unknown_weights:1,
    first_session:"2026-12-03", last_session:"2026-12-04", known_weight:110, used_weight:100,
    latest_weight:66.72346, latest_change_percent:.014987232, method:"reported" },
};

for (const language of ["fr","en"] as const) {
  for (const theme of ["blue","dark"] as const) {
    test(`sector contributions · ${language} · ${theme}`, async ({page, isMobile, baseURL}, info) => {
      const fr = language === "fr";
      const width = !isMobile ? 1440 : info.project.name === "mobile-iphone-14"
        ? (theme === "blue" ? 320 : 375) : 393;
      await page.setViewportSize({width,height:850});
      await page.addInitScript(({language,theme}) => {
        localStorage.setItem("anatole.appearance-choice.v1","1");
        localStorage.setItem("anatole.preferences.v0.4",JSON.stringify({language,theme}));
      }, {language,theme});
      await page.routeWebSocket("**/*", ws=>ws.close());
      let calls = 0;
      await page.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin !== new URL(baseURL!).origin) return route.abort();
        if (url.pathname.endsWith("/api/v1/market/cockpit")) {
          calls++;
          return route.fulfill({json:snapshot,headers:{"X-Anatole-Stale":"true"}});
        }
        return url.pathname.startsWith("/api/") ? route.fulfill({status:401,json:{}}) : route.continue();
      });

      await page.goto("/cockpit",{waitUntil:"domcontentloaded"});
      const panel = page.locator(".sectors-panel:visible");
      const unit = fr ? "Contribution en points de pourcentage" : "Contribution in percentage points";
      await expect(panel).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme",theme);
      await expect(panel.locator("details,summary,button")).toHaveCount(0);
      await expect(panel).not.toContainText(/Détails du calcul|Calculation details|Poids retenu|Included \/ known|2026-12-03 → 2026-12-04|Fixture · 2026-10-06/);
      await expect(panel.locator("small")).toHaveText(fr ? "Séances mixtes · 1 reprise · Panier partiel" : "Mixed sessions · 1 carried · Partial basket");
      await expect(panel.locator("small")).toHaveAttribute("title",fr ? /Séances mixtes · Cotations reprises/ : /Mixed sessions · Carried quotes/);
      expect(await panel.locator("small").evaluate(el => {
        const line = parseFloat(getComputedStyle(el).lineHeight);
        return el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= line + 1;
      })).toBe(true);
      await expect(panel.getByRole("heading",{name:new RegExp(unit)})).toBeVisible();
      await expect(panel.locator("b").first()).toHaveAttribute("title",unit);
      await expect(panel.locator("b")).toHaveText(fr
        ? ["+0,21 %","+0,05 %","+0,06 %","-0,10 %","0,00 %","N/D"]
        : ["+0.21 %","+0.05 %","+0.06 %","-0.10 %","0.00 %","N/A"]);
      await expect(panel.getByText(fr?"Poids 33,28 %":"Weight 33.28 %",{exact:true})).toBeVisible();
      await expect(panel.getByText(fr?"Variation +0,62 %":"Change +0.62 %",{exact:true})).toBeVisible();
      await expect(panel.locator("b.positive")).toHaveCount(3);
      await expect(panel.locator("b.negative")).toHaveCount(1);
      await expect(page.locator(".cockpit-market-score strong:visible")).toHaveText(fr ? "+0,22 %" : "+0.22 %");
      expect(await panel.evaluate(el => {
        const box = el.getBoundingClientRect();
        return box.left >= -1 && box.right <= innerWidth + 1 && el.scrollWidth <= el.clientWidth + 1;
      })).toBe(true);
      expect(calls).toBe(1);
      await info.attach(`basket-${width}-${language}-${theme}`, {body:await panel.screenshot(), contentType:"image/png"});
    });
  }
}

for (const language of ["fr","en"] as const) {
  for (const theme of ["blue","dark"] as const) {
    test('market header and quarterly revenue · '+language+' · '+theme, async ({page,isMobile,baseURL},info)=>{
      const fr=language==="fr";
      const narrow=info.project.name==="mobile-iphone-14";
      const width=!isMobile?1440:narrow?(theme==="blue"?320:375):(theme==="blue"?390:430);
      await page.setViewportSize({width,height:844});
      await page.addInitScript(({language,theme})=>{
        localStorage.setItem("anatole.preferences.v0.4",JSON.stringify({language,theme}));
        localStorage.setItem("anatole-cockpit-universe","tsx60");
      },{language,theme});
      const names={composite:"S&P/TSX Composite",tsx60:"S&P/TSX 60",tsxv:"TSX Venture"};
      const calls:string[]=[];
      let facts=0;
      await page.routeWebSocket("**/*", ws=>ws.close());
      await page.route("**/*",route=>{
        const url=new URL(route.request().url());
        if (url.origin!==new URL(baseURL!).origin) return route.abort();
        if (url.pathname.endsWith("/api/v1/market/cockpit")) {
          const key=url.searchParams.get("universe") as keyof typeof names;
          calls.push(key);
          return route.fulfill({json:{
            ...snapshot,universe:names[key],
            constituents:constituents.map((c,i)=>i?c:{...c,ticker:"RY.TO",symbol:"RY"}),
            quality:{...quality,fallback:false,freshness:"delayed",session:"closed",
              as_of:"2026-12-24T17:59:59Z",checked_at:"2026-12-28T16:38:34Z"},
            coverage:{...snapshot.coverage,first_session:"2026-12-24",last_session:"2026-12-24"},
          }});
        }
        if (url.pathname.endsWith("/fundamentals")) {
          facts++;
          const missing=url.pathname.includes("/F1/");
          return route.fulfill({json:{ticker:missing?"F1.TO":"RY.TO",source:"Synthetic example "+"X".repeat(140),
            quarterly_financials:["2024-07-31","2024-04-30","2024-01-31","2023-10-31","2023-07-31"]
              .map((d,i)=>({period_end:d+"T00:00:00Z",total_revenue:missing?null:[14631000000,14154000000,null,0,11000000000][i],currency:"CAD"})),
          }});
        }
        return url.pathname.startsWith("/api/")?route.fulfill({status:401,json:{}}):route.continue();
      });
      await page.goto("/cockpit",{waitUntil:"domcontentloaded"});
      const header=page.locator(".cockpit-header:visible");
      const dates=header.locator("[data-observation]");
      await expect(dates).toContainText(fr?"Marché fermé":"Market closed");
      await expect(dates).toContainText(fr?"Différé":"Delayed");
      await expect(dates.locator("time")).toHaveCount(2);
      await expect(dates.locator("time").first()).toContainText(/24.*12.*59/);
      await expect(dates.locator("time").last()).toContainText(/28.*11.*38/);
      await expect(page.locator("html")).toHaveAttribute("data-theme",theme);
      const fit=(el:Element)=>{
        const rect=el.getBoundingClientRect();
        return rect.left>=-1 && rect.right<=innerWidth+1 && el.scrollWidth<=el.clientWidth+1;
      };
      const textFits=(el:Element)=>{
        const bounds=el.getBoundingClientRect();
        const score=el.querySelector(".cockpit-market-score")!.getBoundingClientRect();
        const title=el.querySelector("h1")!.getBoundingClientRect();
        const dock=document.querySelector(".mobile-bottom-nav")?.getBoundingClientRect();
        const problems:string[]=[];
        if (title.right>score.left+1 && title.bottom>score.top+1) problems.push("title touches score");
        const parts=el.querySelectorAll("h1,[data-observation] strong,[data-observation] span,.cockpit-market-score > *,label strong");
        for(const node of parts){
          const range=document.createRange();
          range.selectNodeContents(node);
          const rects=Array.from(range.getClientRects()).filter(r=>r.width>0);
          const label=node.tagName+" "+node.textContent;
          if(!rects.length) problems.push(label+" missing");
          if(node.scrollWidth>node.clientWidth+1) problems.push(label+" width "+node.scrollWidth+"/"+node.clientWidth);
          if(node.scrollHeight>node.clientHeight+1) problems.push(label+" height "+node.scrollHeight+"/"+node.clientHeight);
          for(const r of rects){
            if(r.left<bounds.left-1 || r.right>bounds.right+1) problems.push(label+" outside horizontal bounds");
            if(r.top<bounds.top-1 || r.bottom>bounds.bottom+1) problems.push(label+" outside vertical bounds");
            if(dock?.height && r.bottom>dock.top+1) problems.push(label+" dock "+r.bottom+"/"+dock.top);
          }
        }
        const value=el.querySelector(".cockpit-market-score strong")!.getBoundingClientRect();
        for(const detail of el.querySelectorAll(".cockpit-market-score span,.cockpit-market-score small")){
          const r=detail.getBoundingClientRect();
          if(r.right>value.left+1 && r.left<value.right-1 && r.bottom>value.top+1 && r.top<value.bottom-1)
            problems.push("score overlaps its label or session");
        }
        return problems;
      };
      const heading=header.locator("h1");
      for (const key of ["tsx60","tsxv","composite"] as const) {
        if(key!=="tsx60") await header.locator('input[value="'+key+'"]').check();
        await expect(heading).toHaveText(names[key]);
        await expect(header.locator("[data-observation]")).toBeVisible();
        expect(await heading.evaluate(el=>{
          const range=document.createRange();
          const node=el.firstChild!;
          const lines=new Set<number>();
          for(const word of (node.textContent || "").matchAll(/\S+/g)){
            range.setStart(node,word.index!);
            range.setEnd(node,word.index!+word[0].length);
            const rects=Array.from(range.getClientRects()).filter(r=>r.width>0);
            if (!rects.length || rects.some(r=>Math.abs(r.top-rects[0].top)>1))return false;
            lines.add(Math.round(rects[0].top));
          }
          return lines.size>0 && lines.size<=2;
        })).toBe(true);
        for(const item of [header, heading, header.locator(".cockpit-market-score"),header.locator(".cockpit-universe-options")])
          expect(await item.evaluate(fit)).toBe(true);
        expect(await header.locator(".cockpit-universe-option").evaluateAll(items=>items.length===3 &&
          items.every(el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().height>=40))).toBe(true);
        expect(await header.evaluate(textFits),key+" at "+width+" px").toEqual([]);
        await expect(header.locator(".cockpit-market-score strong")).toHaveText(fr?"+0,22 %":"+0.22 %");
        if(key==="composite"){
          if(isMobile) expect(await header.evaluate(el=>{
            const controls=el.querySelector(".cockpit-universe-options")!.getBoundingClientRect();
            const dock=document.querySelector(".mobile-bottom-nav")?.getBoundingClientRect();
            return !dock?.height || controls.bottom<=dock.top;
          })).toBe(true);
          await info.attach('header-'+width+'-'+language+'-'+theme,{body:await header.screenshot(),contentType:"image/png"});
        }
      }
      await page.locator("[data-layout]:visible").selectOption("3");
      const card=page.locator('[data-block="reports"]:visible');
      await expect(card.locator("h2")).toContainText("RY");
      await expect(card.locator(".pro-revenue time")).toHaveCount(4);
      await expect(card.locator(".pro-revenue time").first()).toHaveAttribute("datetime","2024-07-31");
      await expect(card).not.toContainText(/T00:00:00Z/);
      await expect(card.locator(".pro-revenue strong")).toHaveText(fr?
        ["14,63 G$ CA","14,15 G$ CA","N/D","0 $ CA"]:["CA$14.63B","CA$14.15B","N/A","CA$0"]);
      await expect(card.locator("details small").first()).toBeHidden();
      await card.evaluate(el=>el.scrollIntoView({block:"center"}));
      expect(await card.evaluate(fit)).toBe(true);
      await info.attach('revenues-'+width+'-'+language+'-'+theme,{body:await card.screenshot(),contentType:"image/png"});
      if (isMobile) await card.locator("summary").tap();
      else await card.locator("summary").click();
      await expect(card.locator("details small").first()).toBeVisible();
      await expect(card.locator("details small").nth(1)).toContainText(/14[,\s]631[,\s]000[,\s]000 CAD/);
      expect(await card.evaluate(fit)).toBe(true);
      await card.locator("summary").press("Enter");
      await expect(card.locator("details small").first()).toBeHidden();
      expect(calls).toEqual(["tsx60","tsxv","composite"]);
      expect(facts).toBe(1);
      await page.locator("[data-company]:visible").selectOption("F1");
      await expect(card).toContainText(fr?"Aucune donnée disponible":"No data available");
      await expect(card.locator("strong,details")).toHaveCount(0);
      expect(facts).toBe(2);
    });
  }
}
