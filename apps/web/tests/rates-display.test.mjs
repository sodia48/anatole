import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import * as bonds from "../public/anatole-bonds.mjs";

const require = createRequire(import.meta.url);
const css = "@/components/fixed-income/FixedIncomeClient.module.css";
const styles = {default: new Proxy({}, {get: (_, key) => key})};
function load(file, mocks = {}, fetch = async () => { throw Error("Unexpected fetch"); }) {
  const source = readFileSync(new URL(file,import.meta.url),"utf8");
  const { outputText } = ts.transpileModule(source, {compilerOptions: {
    module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022, jsx:ts.JsxEmit.ReactJSX,
  }});
  const exports = {};
  new Function("require","exports","fetch",outputText)(id => mocks[id] ?? require(id),exports,fetch);
  return exports;
}
const charts = load("../app/taux-obligations/Charts.tsx",{[css]:styles});
const debt = load("../lib/debt-profile-format.ts");
const date = "2026-07-02", url = "https://www.canada.ca/fixture";
const quality = {status:"partial",freshness:"delayed",observed_at:date};
const observations = [1.234527,1.234567].map((level,i) => ({
  observed_at: i ? date : "2026-06-30", yields_percent: {"2Y":1.234527,"10Y":level},
}));
const curve = {
  quality, generated_at:"2026-07-03T12:00:00Z", marketable_averages:[],
  points: ["2Y","10Y"].map((tenor,i)=>({tenor,latest:observations[1].yields_percent[tenor],
    observed_at:date, source_url:url, freshness:"delayed", bp_change:i ? 0.004 : -0.004})),
  spread_2s10s_bps:0.004, curve_shape:"flat",
};
const issue = {issuer:"Fixture",cusip:"FIX000001",coupon_percent:3.5,yield_percent:3.862,
  issue_amount:21407000.12345,currency:"USD",yield_source:url,official_url:url,issue_date:date};
const profile = {quality,code:"XX",name:"Fixture",borrowing_program_amount:12345678.90123,
  average_term:2.87654,source_urls:[url],recent_issues:[issue]};
export async function render(tab) {
  const calls = [];
  const fetch = async input => {
    const path = new URL(input).pathname.split("/").pop();
    calls.push(path);
    const data = {curve,history:{observations,quality},provinces:[profile],issues:{
      quality, issues:[issue,{...issue,cusip:"FIX000002",currency:null,issue_amount:0.004,yield_source:null}],
    }};
    return {ok:!!data[path],json:async()=>data[path]};
  };
  const Page = load("../app/taux-obligations/page.tsx",{
    [css]:styles,"@/components/EconomicLab":{Explore:()=>null}, "./Charts":charts,
    "@/lib/debt-profile-format":debt, "@/lib/fixed-income-directory":{},
    "../../public/anatole-bonds.mjs":bonds,
  },fetch).default;
  const html = renderToStaticMarkup(await Page({searchParams:Promise.resolve({tab})}));
  assert.deepEqual(calls,tab==="canada"?["curve","history"]:tab==="simulator"?[]:[tab]);
  return html;
}
// Read the two CSS branches separately. Browser visibility is tested in fixed-income.check.ts.
function pick(html, lang, full=false) {
  return html.replace(new RegExp('<span class="'+(lang==="fr"?"en":"fr")+'">(?:<span[^>]*>[^<]*</span>|[^<])*</span>',"g"),"")
    .replace(new RegExp('<span class="'+(full?"brief":"full")+'">[^<]*</span>',"g"),"")
    .replace(/<[^>]+>/g,"").replaceAll("&lt;","<").replaceAll(" "," ");
}
for(const lang of ["fr","en"]) {
  const fr = lang==="fr", decimal = n => fr?n.replace(".",","):n;
  const bp=fr?" pb":" bp";
  const text=(n,k="rate",full=false)=>pick(renderToStaticMarkup(charts.measure(n,k)),lang,full);
  test(lang+" · yields, missing observations, signs, exact values and basis points",()=>{
    for(const n of [null,undefined,NaN,Infinity,-Infinity])assert.equal(text(n),fr?"N/D":"N/A");
    assert.equal(text(-0),decimal("0.00")+" %");
    assert.equal(text(0,"bp"),"0"+bp);
    assert.equal(text(-0.004),decimal("−<0.01")+" %");
    assert.equal(text(0.004,"bp"),decimal("+<0.01")+bp);
    assert.equal(text(-0.004,"bp"),decimal("−<0.01")+bp);
    assert.equal(text(0.004,"bp",true),decimal("+0.004")+bp);
    assert.equal(text(1.234567),decimal("1.23")+" %");
    assert.equal(text(1.234567,"rate",true),decimal("1.234567")+" %");
    assert.equal(text(1.234567,"bp"),decimal("+1.23")+bp);
    assert.equal(text(1.234567,"distance"),decimal("1.23")+bp);
    assert.equal(text(1.235),decimal("1.24")+" %");
  });
  test(lang+" · narrow curve, distinct ticks, real observation dates and tiny spreads",async()=>{
    const html=await render("canada");
    const ticks=[...html.matchAll(/<div class="tick"[^>]*>(.*?)<\/div>/gs)].map(m=>pick(m[1],lang));
    assert.equal(ticks.length,10);
    for (const set of [ticks.slice(0,5),ticks.slice(5)]) {
      assert.equal(new Set(set).size,5);
      assert.ok(set.every(t=>t.endsWith(bp)));
    }
    const markup=html.match(/<section[^>]* id="historique"[^>]*>(.*?)<\/section>/s)[1];
    const summary=pick(markup,lang);
    assert.ok(summary.includes(decimal("+<0.01")+bp));
    assert.ok(!summary.includes(decimal("1.234567")));
    assert.ok(pick(html,lang,true).includes(decimal("1.234567")+" %"));
    assert.match(html,/datetime="2026-07-02"/i);
    assert.match(html,/datetime="2026-07-03T12:00:00Z"/i);
    assert.match(html,/href="https:\/\/www.canada.ca\/fixture"/);
    const {days}=JSON.parse(html.match(/data-rates="([^"]+)"/)[1].replaceAll("&quot;",'"'));
    assert.equal(days[1][5],1.234567);
    assert.equal(days[0][5],1.234527);
    assert.equal(days[0][2],null);
    assert.match(bonds.toCSV(days,charts.tenors),/1\.234567/);
  });
  test(lang+" · no market quote inferred, unverified currency stays unknown",async()=>{
    const html=await render("issues");
    const [a,b]=html.split("<tbody>")[1].split("</tr>");
    const normal=pick(a,lang), exact=pick(a,lang,true);
    assert.ok(normal.includes(decimal("3.50")+" %") && normal.includes(decimal("3.86")+" %"));
    assert.ok(normal.includes(decimal("21.41")+" M USD"));
    assert.ok(!normal.includes(decimal("3.862")));
    assert.ok(exact.includes(decimal("3.862")+" %"));
    assert.ok(exact.replace(/[ ,](?=\d{3}(?:[ ,.]|$))/g,"").includes(decimal("21407000.12345")+" USD"));
    assert.ok(pick(b,lang).includes(decimal("<0.01")+(fr?" · devise inconnue":" · currency unknown")));
    assert.ok(!b.includes("CAD")&&!b.includes("3.862")&&!b.includes("3,862"));
    assert.ok(b.includes("FIX000002")&&b.includes("<td>—</td><td>—</td>"));
  });
  test(lang+" · debt amount and average term retain their original units",async()=>{
    const html=await render("provinces");
    assert.ok(pick(html,lang).includes(decimal("2.88")+(fr?" ans":" years")));
    assert.ok(pick(html,lang,true).includes(decimal("2.87654")+(fr?" ans":" years")));
    assert.ok(pick(html,lang).includes(decimal("12.35")+" M CAD"));
    assert.ok(!pick(html,lang).includes(decimal("2.87654")));
  });
}
test("simulator · exact switch keeps all seven moves and unrounded DCF math",()=>{
  for(const n of [0,-0.004,0.004,3.101]){
    const brief=bonds.scenario(1,0.001,1,n,0);
    const full=bonds.scenario(1,0.001,1,n,0,true);
    assert.deepEqual(brief.widths,full.widths);
    assert.equal(brief.widths.size,7);
    assert.equal(brief.labels.get("rate")[1],n===0?"0.00 %":Math.abs(n)<0.01?(n<0?"−<0.01 %":"<0.01 %"):"3.10 %");
    assert.equal(full.labels.get("rate")[1],n+" %");
    assert.ok(brief.labels.get("interest")[1].includes("<$0.01"));
    assert.ok(full.labels.get("interest")[1].includes("0.000005"));
    assert.equal(full.labels.get("price")[1].replace(/[$,]/g,""),String(bonds.valueBond(1,0.001,1,n).price));
  }
});

test("display only · decimal boundaries retain signs with real input increments",()=>{
  for(const [rate,shock,label] of [[3.11,-310,"0.01 %"],[3.1,-311,"-0.01 %"],[3.1,-310,"0.00 %"]]){
    const {labels}=bonds.scenario(10000,4,5,rate,shock);
    assert.equal(labels.get("rate")[1],label);
    assert.equal(labels.get("rate")[0],label.replace(".",","));
  }
  for(const [a,b,v] of [[3.55,3.4,15],[1.234567,1.234527,0.004],[0.000001,0,0.0001],[3.0001,3,0.01],[1e-7,0,1e-7 * 100]]) {
    assert.equal(bonds.displayBp(a,b),v);
    assert.equal(bonds.displayBp(b,a),-v);
  }
});

test("simulator · use the input, validation, exact and reset handlers offline",()=>{
  const fields = Object.fromEntries(Object.entries({face:1,coupon:0.001,years:5,yield:3.101,shock:50})
    .map(([name,valueAsNumber])=>[name,{valueAsNumber,validity:{valid:true}}]));
  fields.exact={checked:false};
  const nodes=new Map();
  function querySelector(key) {
    if (!nodes.has(key)) nodes.set(key,{style:{},querySelector:k=>querySelector(key+k)});
    return nodes.get(key);
  }
  const form={elements:fields,querySelector,matches:k=>k==="[data-bond]"};
  const target={matches:()=>false,closest:k=>k==="[data-bond]"?form:null};
  const events={};
  const script=readFileSync(new URL("../public/anatole-bonds.mjs",import.meta.url),"utf8");
  const {outputText}=ts.transpileModule(script,{compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,
  },fileName:"local.ts"});
  new Function("document","exports","requestAnimationFrame",outputText)(
    {addEventListener:(name,fn)=>{events[name]=fn;}}, {}, fn=>fn());
  const rate=()=>querySelector('[data-result="rate"][data-fr]').textContent;
  events.input({target});
  assert.equal(rate(),"3,60 %");
  const width=querySelector('[data-shift="50"]').style.width;
  fields.exact.checked=true;
  events.input({target});
  assert.equal(rate(),"3,601 %");
  assert.equal(querySelector('[data-shift="50"]').style.width,width);
  assert.equal(fields.yield.valueAsNumber,3.101);
  fields.years.validity.valid=false;
  events.input({target});
  assert.equal(querySelector("[data-results]").hidden,true);
  assert.equal(querySelector("[data-warning]").hidden,false);
  fields.years.validity.valid=true;
  fields.exact.checked=false;
  events.reset({target:form});
  assert.equal(rate(),"3,60 %");
  assert.equal(querySelector("[data-warning]").hidden,true);
});
