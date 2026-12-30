import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { fundNumber } from "../app/etf/fund-number.ts";
import { localeFor, pick } from "../lib/i18n.ts";

const require=createRequire(import.meta.url);
const localeCss={default:new Proxy({}, {get:(_,k)=>String(k)})};
const link={default:({children,href,title,"aria-label":label})=>React.createElement("a",{href,title,"aria-label":label},children)};
const programs=new Map();

function compile(name, overrides, fetch=()=>{throw Error("Unexpected network")}, browser) {
  if(!programs.has(name)){
    const source=readFileSync(new URL("../app/etf/"+name,import.meta.url),"utf8")+
      (name==="EtfMap.tsx"?"\nexport { normalizeItem, readCachedDirectory, writeCachedDirectory, mergeDirectory };":"");
    const js=ts.transpileModule(source,{fileName:name,compilerOptions:{
      module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,
    }}).outputText;
    programs.set(name,new Function("require","exports","fetch","window",js));
  }
  const out={};
  programs.get(name)(key=>overrides[key]??require(key),out,fetch,browser);
  return out;
}
const base={
  kind:"mutual", code:"QAA1", series:"A", manager:"Fixture", category:"balanced",
  name:"Synthetic", currency:"CAD", source_name:"Test document", as_of:"2026-10-31",
  source_url:"https://example.invalid/fund", nav:1.23456, nav_date:"2026-10-29",
  mer_pct:.004, management_fee_pct:0, risk:null, assets:12345.678, assets_date:"2026-09-30",
  holdings_date:"2026-08-31", holdings:[{name:"Fixture holding",weight_pct:1.23456}],
  published_return:-.004, returns_date:"2026-10-28", calendar_returns:{"2025":-1.23456},
};
const doc={
  kind:"mutual",code:"QBB2",series:"F",name:"Document",manager:"Fixture",
  currency:"USD",document_only:true,source_url:"https://example.invalid/doc",as_of:"2026-06-30"
};

// Exercise the server entry point and await its two possible streamed children.
// Network and browser hooks are local fixtures. Never warm a real feed.
export async function render(lang,view,overrides={},opts={}){
  const fund={...base,...overrides};
  const requests=[];
  const points=[{date:"2026-10-01",value:opts.start??1},{date:fund.nav_date,value:fund.nav}];
  const curves=[{basis:"nav",currency:fund.currency,dates:points.map(p=>p.date),observations:2,
    lines:{QAA1:[1,1.0000004],QBB2:[1,.9999996],QCC3:[1,1]}}];
  const data={
    funds:{items:[fund,doc],selected:[fund,doc],series:2,mutual_funds:2,etfs:0,total:2,managers:[],categories:[]},
    compare:{items:opts.mix?[fund,{kind:"etf",code:"ETF1",name:"Test",currency:"USD",manager:"Fixture",price_change:1.23456,start:"2026-03-04",end:"2026-04-05"}]:[fund,doc],stale:true,curves:[]},
    analysis:{fund,overlap:opts.overlap,points:opts.empty?[]:points,curves:opts.empty?[]:curves,benchmark:"Synthetic",
      metrics:{beta:1.23456,correlation:-.004,covariance:0,volatility_pct:null,return_pct:1.23456,
        sharpe:.004,sortino:null,max_drawdown_pct:-.004,alpha_pct:.004}},
  };
  const original=JSON.stringify(data);
  const fakeFetch=async url=>{
    const req=new URL(url);requests.push(req);
    const key=req.pathname.split("/").at(-1);
    return {ok:!!data[key],json:async()=>data[key]};
  };
  const pref={usePreferences:()=>({preferences:{language:lang},hydrated:false})};
  const common={"./funds.module.css":localeCss,"next/link":link,"./fund-number":{fundNumber},
    "@/components/providers/PreferencesProvider":pref,"../../components/providers/PreferencesProvider":pref,
    "@/lib/i18n":{localeFor,pick},"../../lib/i18n":{localeFor,pick}};
  const research=compile("research.ts",{...common,"server-only":{}},fakeFetch);
  const tools=compile("Tools.tsx",{...common,"next/navigation":{useRouter:()=>({})},
    "@/components/assistant/AssistantContextProvider":{useAssistantContext:()=>({})},
    react:{...React,useState(initial){
      if (opts.saved&&(initial===undefined||initial===""))initial=opts.saved;
      return React.useState(opts.sim&&Array.isArray(initial)?opts.sim:initial);
    }}});
  const heat=compile("../../components/etf/EtfHeatmap.tsx",{...common,
    "./EtfHeatmap.module.css":localeCss,"@/app/etf/fund-number":{fundNumber}});
  const map=compile("EtfMap.tsx",{...common,"./page.module.css":localeCss,"../../lib/api":{},
    "../../components/etf/EtfHeatmap":heat,
    react:{...React,useState(initial){
      if(initial?.items)initial={...initial, items:(opts.mapItems??[
        {ticker:"A",name:"F1",sector:"Test",price:1.23456,currency:"USD",changePercent:-.004},
        {ticker:"B",name:"F2",sector:"Test",price:1,changePercent:0},
        {ticker:"C",name:"F3",sector:"Test",price:0,currency:"",changePercent:0},
        {ticker:"D",name:"F4",sector:"Test",price:2,currency:"CAD",change_percent:null},
        {ticker:"E",name:"F5",sector:"Test",price:2,currency:"CAD",change_percent:" "},
        {ticker:"F",name:"F6",sector:"Test",price:2,currency:"CAD"},
      ]).map(map.normalizeItem)};
      return React.useState(initial);
    }}});
  const mods={...common,"./research":research,"./Tools":tools,"./EtfMap":map,
    "@/components/analysis/EconomicContext":{},"@/components/EconomicLab":{Explore:()=>null}};
  const views=compile("Views.tsx",mods);
  const page=compile("page.tsx",{...mods,"./Views":views}).default;
  const params={view,lang,kind:view==="home"?"etf":"mutual",selected:"QAA1,QBB2",code:"QAA1",max_mer:"0.0041"};
  async function resolve(node){
    if(Array.isArray(node))return Promise.all(node.map(resolve));
    if(!React.isValidElement(node))return node;
    if(node.type===views.AnalysisView||node.type===views.Compare)return node.type(node.props);
    if(!node.props.children)return node;
    const children=await resolve(node.props.children);
    return React.cloneElement(node,{},...([].concat(children)));
  }
  const root=await resolve(await page({searchParams:Promise.resolve(params)}));
  const html=renderToStaticMarkup(root);
  assert.equal(JSON.stringify(data),original);
  assert.deepEqual(requests.map(u=>u.pathname.split("/").at(-1)),view==="compare"?["compare","funds"]:
    view==="analysis"?["funds","analysis"]:["funds"]);
  if(view==="screen")assert.equal(requests[0].searchParams.get("max_mer"),"0.0041");
  return html;
}

for(const lang of ["fr","en"]){
  const fr=lang==="fr", locale=localeFor(lang), nd=fr?"N/D":"N/A";
  const v=s=>fr?s.replace(".",","):s;
  const includes=(s,values)=>{for(const val of values)assert.ok(s.includes(val),val)};
  test(lang+" · fund precision, zero and absence",()=>{
    for(const n of [null,undefined,NaN,Infinity])assert.equal(fundNumber(n,locale),nd);
    for(const n of [0,-0])assert.equal(fundNumber(n,locale),"0");
    assert.equal(fundNumber(.004,locale),v("+<0.01"));
    assert.equal(fundNumber(-.004,locale),v("-<0.01"));
    assert.equal(fundNumber(.005,locale),v("0.01"));
    assert.equal(fundNumber(1.23456,locale),v("1.23"));
    assert.equal(fundNumber(1.23456,locale,true),v("1.23456"));
  });
  test(lang+" · screen keeps source day, NAV day, unrounded input and two document-only placeholders",async()=>{
    const html=await render(lang,"screen");
    includes(html,["2026-10-31","2026-10-29",v("1.23 CAD"),v("1.23456 CAD"),v("+&lt;0.01 %"),
      v("0.004 %"),'value="0.0041"','href="https://example.invalid/fund"']);
    assert.equal(html.split("<b>"+nd+"</b>").length-1,2);
    const zeroFee=await render(lang,"screen",{mer_pct:0,nav:null});
    includes(zeroFee,["<b>0 %</b>"]);
    assert.equal(zeroFee.split("<b>"+nd+"</b>").length-1,3);
    const unknown=await render(lang,"screen",{currency:null,source_url:null});
    includes(unknown,[v("1.23 ")+(fr?"devise N/D":"currency N/A"),fr?"Recherchez QAA1":"Search for QAA1"]);
    assert.ok(!unknown.includes("1.23 CAD")&&!unknown.includes("1,23 CAD")&&!unknown.includes("example.invalid/fund"));
  });
  test(lang+" · comparison dates, stale warning, printed percentages and missing information",async()=>{
    const html=await render(lang,"compare",{currency:"USD"});
    includes(html,[v("1.23 USD"),v("1.23456 USD"),v("-&lt;0.01 %"),v("0.004 %"),"2026-09-30","2026-10-28",
      "2026-08-31","0 %","<td>"+nd+"</td>",fr?"Dernier lot valide":"Last verified data"]);
    const mixed=await render(lang,"compare",{nav_change:.004,start:"2026-01-01",end:"2026-02-02"},{mix:true});
    const row=mixed.split((fr?"Variation du cours ETF":"ETF price change")+"</th>")[1].split("</tr>")[0];
    includes(row,["<td>"+nd+"</td>","2026-03-04","2026-04-05"]);
    assert.ok(!row.includes("2026-01-01"));
    const partial=await render(lang,"compare",{returns_date:null,start:"2026-10-01",end:null,nav_change:1.23});
    assert.doesNotMatch(partial,/undefined|null|NaN/);
  });
  test(lang+" · ratios, weight, raw fee, tiny historical changes and no NAV fallback",async()=>{
    const html=await render(lang,"analysis",{stale:true});
    includes(html,["Sharpe","Sortino",v("+&lt;0.01"),v("-&lt;0.01"),v("1.23 %"),v("1.23456 %"),
      '<meter min="0" max="100" value="1.23456"',v("+&lt;0.01 %"),v("-&lt;0.01 %"),
      'value="0.004"',fr?"Données historiques":"Historical observations"]);
    const ratio=html.split("Sharpe")[1].split("Sortino")[0];
    assert.ok(ratio.includes(v("+&lt;0.01"))&&!ratio.includes("%"));
    const missing=await render(lang,"analysis",{mer_pct:null,management_fee_pct:null,nav:null,nav_date:null,
      holdings:[{name:"Hidden",weight_pct:null}]},{empty:true});
    includes(missing,[nd,"Hidden"]);
    assert.doesNotMatch(missing,/<meter|undefined|NaN/);
    assert.ok(missing.includes((fr?"Valeur liquidative":"NAV")+"<strong>"+nd+"</strong>"));
    assert.ok(missing.includes((fr?"Risque publié":"Published risk")+"<strong>"+nd+"</strong>"));
  });
  test(lang+" · simulator preserves the original arithmetic and reports small differences",async()=>{
    const html=await render(lang,"analysis",{currency:null},{sim:["100","0","1","0.004"]});
    includes(html,[v("+&lt;0.01 ")+(fr?"devise N/D":"currency N/A"),v("99.996")]);
    const normal=await render(lang,"analysis",{currency:"USD"},{sim:["1000","10","2","10"]});
    includes(normal,[v("980.1 USD"),v("229.9 USD")]);
    const unchanged=await render(lang,"analysis",{},{sim:["100","0","1","0"]});
    assert.ok(unchanged.includes("<strong>0 CAD</strong>"));
    const bad=await render(lang,"analysis",{},{sim:["1000","10","61","10"]});
    includes(bad,[fr?"Saisissez des hypothèses valides.":"Enter valid assumptions."]);
  });
  test(lang+" · saved alerts use exact thresholds and expose the original entry",async()=>{
    const html=await render(lang,"analysis",{mer_pct:1.23},{empty:true,saved:"1.234"});
    includes(html,['value="1.234"',(fr?"Sous le seuil · 1,23":"Below threshold · 1.23")+"</output></summary><small>1.234</small>"]);
    const waiting=await render(lang,"analysis",{mer_pct:null},{empty:true,saved:"2.5"});
    includes(waiting,[fr?"En attente d’une valeur · 2,5":"Awaiting data · 2.5"]);
  });
  test(lang+" · ETF map changes, currency and unavailable quotes",async()=>{
    const html=await render(lang,"home");
    includes(html,[fr?"Carte des ETF canadiens":"Canadian ETF map",v("-&lt;0.01%"),v("1.23 USD"),fr?"1 devise N/D":"1 currency N/A",
      fr?"Cotation en attente":"Quote pending",">0%</strong>",">"+nd+"</b>"]);
    for (const symbol of ["D","E","F"])assert.ok(html.includes(symbol+", F"+(symbol.charCodeAt(0)-64)+", "+nd));
  });
  test(lang+" · ETF map exact readings remain separate from both sets of links",async()=>{
    const html=await render(lang,"home");
    const title=fr?"Valeurs exactes de la carte":"Exact map values";
    const section=html.split("<summary>"+title+"</summary>")[1].split("</details>")[0];
    const label="A, F1, "+v("-0.004")+"%, "+v("1.23456")+" USD, "+(fr?"différé":"delayed");
    includes(section,['role="region"','aria-label="'+title+'"','tabindex="0"',"Test · "+nd,label,
      "B, F2, 0%, 1 "+(fr?"devise N/D":"currency N/A"),"C, F3, "+nd+", "+(fr?"Cotation en attente":"Quote pending"),
      "D, F4, "+nd+", 2 CAD"]);
    assert.doesNotMatch(section,/<a |NaN|undefined/);
    const anchors=[...html.matchAll(/<a href="\/etf\/A".*?<\/a>/gs)].map(m=>m[0]);
    assert.equal(anchors.length,2);
    for(const a of anchors){
      includes(a,['aria-label="'+label+'"','title="'+label+' · ']);
      const surface=a.slice(a.indexOf(">")+1);
      assert.ok(surface.includes(v("-&lt;0.01%")));
      assert.ok(!surface.includes(v("1.23456"))&&!surface.includes(v("-0.004%")));
    }
    const isolated=await render(lang,"home",{},{mapItems:[
      {ticker:"TST",sector:"Test",name:"Test fund",price:1.23456,currency:"",changePercent:.004,delayed:false}
    ]});
    const group=isolated.split("<summary>"+title+"</summary>")[1].split("</details>")[0];
    includes(group,["Test · "+v("+0.004%"),"TST, Test fund, "+v("+0.004") +"%, "+v("1.23456 ")+(fr?"devise N/D":"currency N/A")]);
    assert.ok(!group.includes("CAD"));
    assert.ok(isolated.includes(v("+&lt;0.01%")));
  });
  test(lang+" · exact starting and final values carry their own dates and currency",async()=>{
    const html=await render(lang,"analysis",{currency:"USD"},{start:2.34567});
    const dates=(a,b)=>"2026-10-01 · "+v(a)+" USD → 2026-10-29 · "+v(b)+" USD";
    includes(html,["<summary>"+dates("2.35","1.23")+"</summary><small>"+dates("2.34567","1.23456")+"</small>"]);
    const unknown=await render(lang,"analysis",{currency:null},{start:2.34567});
    const u=fr?"devise N/D":"currency N/A";
    includes(unknown,["<small>2026-10-01 · "+v("2.34567")+" "+u+" → 2026-10-29 · "+v("1.23456")+" "+u+"</small>"]);
    assert.doesNotMatch(html,/<(?:p|small)>[^<]*<details/);
  });
  test(lang+" · distinct exact overlap weights, zero overlap and partial status",async()=>{
    const overlap={left_coverage_pct:92.56789,right_coverage_pct:16.12345,partial:true,overlap_pct:0,common:[]};
    const html=await render(lang,"analysis",{},{overlap});
    const key=(fr?"Poids couverts":"Weights covered")+" · ";
    includes(html,[(fr?"Chevauchement observé":"Observed overlap")+"<strong>0 %</strong>",
      "<summary>"+key+v("92.57")+" % / "+v("16.12")+" %</summary><small>"+key+v("92.56789")+" % / "+v("16.12345")+" %</small>",
      fr?"Chevauchement partiel, sans extrapolation.":"Partial overlap without extrapolation."]);
    assert.ok(!(await render(lang,"analysis",{},{overlap:{...overlap,overlap_pct:null}})).includes(key));
  });
  test(lang+" · range exposes both exact bounds after the original return computation",async()=>{
    const html=await render(lang,"analysis");
    const key=(fr?"Amplitude affichée":"Displayed range")+" · ";
    const exact=f=>((f-1)*100).toLocaleString(locale,{maximumSignificantDigits:21})+" %";
    includes(html,["<summary>"+key+v("-&lt;0.01 %")+" — "+v("+&lt;0.01 %")+"</summary><small>"+
      key+exact(.9999996)+" — "+exact(1.0000004)+"</small>"]);
    assert.doesNotMatch(html,/<(?:p|small)>[^<]*<details/);
  });
}

test("ETF map ignores legacy synthetic CAD and zero without erasing the old cache", () => {
  const oldKey = "anatole:etf-directory:v3";
  const legacy = JSON.stringify({savedAt: Date.now(), directory: {
    items: [{ticker:"AAA", price:1.234567, source:"fixture", currency:"CAD", changePercent:0}]
  }});
  const data = new Map([[oldKey, legacy]]);
  const browser = {localStorage: {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
  }};
  const api = compile("EtfMap.tsx", {
    "./page.module.css":localeCss, "../../components/etf/EtfHeatmap":{},
    "../../lib/api":{}, "../../components/providers/PreferencesProvider":{},
    "../../lib/i18n":{localeFor,pick}
  }, undefined, browser);
  assert.equal(api.readCachedDirectory(), null);
  const items = [
    {ticker:"AAA", price:1.234567, source:"fixture"},
    {ticker:"BBB", price:2, source:"fixture", currency:"CAD", changePercent:0},
  ].map(api.normalizeItem);
  api.writeCachedDirectory({items});
  assert.equal(data.get(oldKey), legacy);
  const cached = api.readCachedDirectory();
  const partial = items.map(({ticker}) => api.normalizeItem({ticker}));
  const [unknown, known] = api.mergeDirectory(cached, {items:partial}).items;
  assert.equal(unknown.price, 1.234567);
  assert.equal(unknown.currency, "");
  assert.equal(unknown.missingChange, true);
  assert.equal(known.currency, "CAD");
  assert.equal(known.changePercent, 0);
  assert.equal(known.missingChange, false);
});
