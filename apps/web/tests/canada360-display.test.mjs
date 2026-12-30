import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { amount, delta } from "../components/canada/canada360-format.ts";
import * as periods from "../components/canada/canada360-periods.ts";
import { pick } from "../lib/i18n.ts";

const require=createRequire(import.meta.url);
const programs=new Map();
function compile(name, imports) {
  if(!programs.has(name)){
    const source=readFileSync(new URL("../"+name,import.meta.url),"utf8");
    const js=ts.transpileModule(source,{fileName:name,compilerOptions:{
      module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,
    }}).outputText;
    programs.set(name,new Function("require","exports","fetch",js));
  }
  const exports={};
  programs.get(name)(key=>imports[key]??require(key),exports,noNetwork);
  return exports;
}
function noNetwork(){throw Error("Unexpected external request")}
const blank=()=>null;
const metric=(key,value,unit,change=null,change_kind="percent")=>({
  key,category:"Fixture",label:key,value,unit,change,change_kind,official:false,derived:false,delayed:false,
  freshness:"fresh",source_name:"Synthetic source",source_url:"https://example.invalid/series",
  observed_at:"2026-05-18T16:00:00Z",reference_period:null,
});
const province=(code,gdp)=>({
  code,name:code,status:"ok",source_name:"Synthetic office",source_url:null,
  metrics:[
    {...metric("real_gdp",gdp,"currency",.004),reference_period:"2024",official:true,
      history:[{period:"2022",value:4},{period:"2023",value:6},{period:"2024",value:gdp}]},
    {...metric("population",2,"persons",0),reference_period:"2025-01"},
  ],
});

// Mount the real Canada page with deterministic hook inputs. Chart canvas,
// surrounding widgets and request functions never open external connections.
export async function render(lang,{full=false,mode="level",fx=1.234567,open=false}={}){
  const snapshot={
    language:lang, status:"ok",generated_at:"2026-05-18T16:00:00Z",refresh_after_seconds:600,
    macro:[
      {...metric("inflation_yoy",2.12567,"percent",-.004,"points"),official:true,reference_period:"2026-04"},
      metric("employment",1200000.123,"persons",null),
      metric("housing_starts",null,"units",null),metric("ratio",1.23456,"ratio",0,"absolute"),
    ],
    markets:[
      {...metric("usd_cad",fx,"cad_per_usd",.004),delayed:true},
      metric("tsx_composite",123.45678,"index",-.0000123),
      metric("gold",101.23456,"cad_per_ounce",-1.23456),
    ],
    rates:[
      {...metric("curve_10y_2y",-.004,"percent",null,"points"),derived:true},
      metric("canada_2y",3.45678,"percent",-.025,"points"),
      metric("canada_10y",3.45278,"percent"),
    ].map(rate => ({...rate, observed_at:"2026-05-19T00:00:00Z"})),
    provinces:[province("QC",12.34111),province("ON",12.34222)],
    sources:[],issues:[],
  };
  const series={
    province_code:"QC",province_name:"QC",metric_key:"real_gdp",metric_label:"real_gdp",unit:"currency",
    cadence:"annual",source_name:"Synthetic office",source_url:"https://example.invalid/office",
    history:[],lookbacks:[{years:1,change:.004,change_kind:"percent",from_period:"2023",to_period:"2024"}],
    forecasts:[{years_ahead:1,value:18.12345,change_from_latest:-.00321,change_kind:"percent"}],
    forecast_note:"Fixture horizon",
  };
  const immutable=JSON.stringify([snapshot,series]);
  const css={default:new Proxy({},{get:(_,key)=>String(key)})};
  const common={
    "@/components/layout/AppIcons":new Proxy({},{get:()=>blank}),"@/lib/i18n":{pick},
    "@/components/providers/PreferencesProvider":{usePreferences:()=>({preferences:{language:lang}})},
    "@/lib/resilient-fetch":{resilientFetch:noNetwork,readLastGoodJson:noNetwork},
    "@/lib/assistant-context":{readAssistantPortfolio:noNetwork},
    "./canada360-format":{amount,delta},"./canada360-periods":periods,
    "./Canada360Client.module.css":css,"./Canada360Freshness.module.css":css,"./ProvinceSeriesExplorer.module.css":css,
  };
  const freshness=compile("components/canada/Canada360Freshness.tsx",common);
  const explorer=compile("components/canada/ProvinceSeriesExplorer.tsx",{...common,
    "./ProvinceSeriesInteractiveChart":{ProvinceSeriesInteractiveChart:blank},
    react:{...React,useState(initial){
      return React.useState(initial?.cacheKey===""?{cacheKey:"QC:real_gdp:"+lang,series,error:false}:initial);
    }},
  });
  let hook=0;
  const client=compile("components/canada/Canada360Client.tsx",{...common,
    "./Canada360Freshness":freshness,"./ProvinceSeriesExplorer":explorer,
    react:{...React,useState(initial){
      ++hook;
      return React.useState(hook===1?full:hook===2?snapshot:initial==="level"?mode:initial);
    }},
  });
  const page=compile("app/canada/page.tsx",{
    "@/components/canada/Canada360Client":client,"@/components/analysis/EconomicContext":{EconomicContext:blank},
    "@/components/EconomicLab":{Explore:blank},"@/components/fixed-income/RateWatch":{RateWatch:blank},
  }).default;
  const root=await page({searchParams:Promise.resolve(open?{region:"QC"}:{})});
  const html=renderToStaticMarkup(root);
  assert.equal(JSON.stringify([snapshot,series]),immutable);
  assert.ok(html.includes('class="pulsePanel"')||html.includes("panel pulsePanel"));
  return html;
}

for(const lang of ["fr","en"]){
  const fr=lang==="fr",na=fr?"N/D":"N/A",p=fr?" %":"%";
  const fmt=s=>fr?s.replace(".",","):s;
  const article=(html,label)=>html.split("<h3>"+label+"</h3>")[1].split("</article>")[0];
  const visible=html=>html.replace(/<details[^>]*>(<summary.*?<\/summary>).*?<\/details>/gs,"$1").replace(/<[^>]+>/g,"");
  test(lang+" · zero, absence and signs survive display rounding",()=>{
    for(const v of [null,NaN,Infinity,-Infinity]){
      assert.equal(amount(v,"cad_per_usd",lang),na);
      assert.equal(delta(v,"points",lang),na);
    }
    for(const v of [0,-0]){
      assert.equal(amount(v,"percent",lang),fmt("0.00")+p);
      assert.equal(delta(v,"points",lang),"0 pp");
    }
    for(const [n,sign] of [[.004,"+"],[-.004,"−"]]){
      assert.equal(amount(n,"ratio",lang),sign+fmt("<0.01"));
      assert.equal(delta(n,"points",lang),sign+fmt("<0.01 pp"));
      assert.equal(delta(n,"percent",lang),sign+fmt("<0.01")+p);
      assert.equal(delta(n,"percent",lang,"",true),sign+fmt("0.004")+p);
    }
    assert.equal(amount(.005,"ratio",lang),fmt("0.01"));
    assert.equal(amount(-.005,"points",lang),fmt("−0.01 pp"));
    assert.equal(amount(1e-25,"ratio",lang,true),fmt("0."+"0".repeat(24)+"1"));
  });
  test(lang+" · no multiplication, FX inversion, pp or ratio confusion",()=>{
    assert.equal(amount(1.234567,"cad_per_usd",lang),fmt("1 USD = 1.23 CAD"));
    assert.equal(amount(1.234567,"cad_per_usd",lang,true),fmt("1 USD = 1.234567 CAD"));
    assert.equal(delta(.12345,"absolute",lang,"cad_per_usd"),fmt("+0.12 CAD/USD"));
    assert.equal(amount(12.34567,"ratio",lang),fmt("12.35"));
    assert.equal(amount(12.34567,"percent",lang),fmt("12.35")+p);
    assert.equal(delta(12.34567,"points",lang),fmt("+12.35 pp"));
    assert.equal(amount(1.23456,"cad_per_barrel",lang),fmt("1.23 CAD/b"));
    assert.equal(amount(1.23456,"cad_per_ounce",lang),fmt("1.23 CAD/oz"));
    assert.equal(amount(1.23456,"other",lang),fmt("1.23"));
    for(const unit of ["currency","persons","units","index","percent","points","cad_per_usd","ratio"]){
      for(const n of [1.234567,.008999,.000001,-.00002,-12.76543,1000000.123,0]){
        assert.doesNotMatch(amount(n,unit,lang),fr?/,\d{3}/:/\.\d{3}/);
      }
    }
  });
  test(lang+" · FX disclosure at /canada keeps observation, delay and provenance",async()=>{
    const html=await render(lang);
    const fx=article(html,"usd_cad");
    assert.ok(fx.includes('<details class="fx"><summary class="metricValue">'+fmt("1 USD = 1.23 CAD")+'</summary><strong>'+fmt("1 USD = 1.234567 CAD")+"</strong></details>"));
    assert.ok(fx.includes(fmt("+&lt;0.01")+p));
    assert.ok(fx.includes(fr?"Potentiellement différé":"Potentially delayed"));
    assert.ok(fx.includes(fr?"Observé":"Observed"));
    assert.ok(fx.includes('href="https://example.invalid/series"')&&fx.includes("Synthetic source"));
    assert.ok(!visible(html).includes(fmt("1.234567")));
    const missing=article(await render(lang,{fx:null}),"usd_cad");
    assert.ok(missing.includes(">"+na+"<"));
    assert.ok(!missing.includes("1 USD =")&&!missing.includes("<details"));
  });
  test(lang+" · summary, currency, spread, share and exact precision use one snapshot",async()=>{
    const summary=await render(lang);
    const exact=await render(lang,{full:true});
    assert.ok(summary.includes(fr?"Valeurs exactes":"Exact values"));
    assert.ok(article(summary,"curve_10y_2y").includes(fmt("−&lt;0.01 pp")));
    assert.ok(article(exact,"curve_10y_2y").includes(fmt("−0.004 pp")));
    const rateDay=new Date("2026-05-19T00:00:00Z").toLocaleDateString(lang+"-CA",{
      year:"numeric",month:"short",day:"numeric",timeZone:"UTC",
    });
    for (const key of ["canada_2y","canada_10y","curve_10y_2y"]) {
      assert.ok(article(summary,key).includes(rateDay),key+" Valet day "+rateDay);
    }
    assert.ok(article(summary,"canada_2y").includes(fmt("3.46")+p));
    assert.ok(article(exact,"canada_2y").includes(fmt("3.45678")+p));
    assert.ok(article(exact,"ratio").includes(">"+fmt("1.23456")+"<"));
    assert.ok(article(exact,"inflation_yoy").includes(fmt("−0.004 pp")));
    assert.ok(article(exact,"inflation_yoy").includes(fr?"Publié":"Published"));
    assert.ok(article(exact,"usd_cad").includes(fmt("1 USD = 1.234567 CAD")));
    assert.ok(visible(exact).includes(fmt("−0.0000123")+p));
    assert.ok(visible(exact).includes(na));
    assert.ok(!visible(exact).includes(fr?"N/A":"N/D"));
  });
  test(lang+" · identical rounded values retain numeric order, per-capita and projections",async()=>{
    const summary=await render(lang,{open:true});
    const exact=await render(lang,{full:true,open:true});
    for(const html of [summary,exact]){
      const order=[...html.matchAll(/data-testid="province-comparator-([A-Z]+)"/g)].map(m=>m[1]);
      assert.deepEqual(order,["ON","QC"]);
    }
    assert.ok(visible(summary).includes(fmt("12.34 CAD")));
    assert.ok(visible(exact).includes(fmt("12.34111 CAD")));
    assert.ok(visible(exact).includes(fmt("18.12345 CAD")));
    assert.ok(visible(exact).includes(fmt("−0.00321")+p));
    assert.ok(visible(exact).includes("Fixture horizon"));
    assert.ok(visible(exact).includes("Synthetic office"));
    const cap=await render(lang,{mode:"per_capita",full:true});
    assert.ok(visible(cap).includes(fmt("6.17111 CAD")));
    const change=await render(lang,{mode:"change",full:true});
    assert.ok(change.split('data-testid="province-comparator-QC"')[1].split("</button>")[0].includes(fmt("+0.004")+p));
  });
}
