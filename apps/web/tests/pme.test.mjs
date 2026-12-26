import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";

function load(name){
  const src=readFileSync(new URL("../app/pme/"+name+".ts", import.meta.url),"utf8");
  const data={};
  const {outputText}=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
  new Function("exports",outputText)(data);
  return data;
}
const {cash,money,ratios,fulfil,readFile,report,validate}=load("model");
const {forms}=load("schema");
const {demo,template}=load("demo");
const copy=()=>structuredClone(demo);
const get=(b,id)=>b.rows.find(x=>x.id===id);
const values=(b,name="")=>cash(validate(b,forms),name).rows.slice(0,4).map(x=>x.end/100000);
test("13 weekly periods, opening 32k, 3 independent variants and no invented months",()=>{
 const b=copy();
 assert.deepEqual(values(b),[28,19,-7,3]);assert.equal(cash(b).rows.length,13);
 assert.deepEqual(values(b,"low"),[28,12,-14,3]);assert.deepEqual(values(b,"mid"),[28,12,-6,3]);
 assert.deepEqual(values(b,"high"),[28,12,0,9]);
 const c=cash(b,"high");
 assert.equal(c.rows[2].debt,600000);assert.equal(money(get(b,"L1").approved)-c.rows[2].debt,600000);
 assert.equal(cash(b).gap,700000);assert.equal(cash(b).negative,"2027-01-18");
 const m=cash(b,"",true);assert.equal(m.rows.length,12);assert.equal(m.rows[0].end,300000);assert.equal(m.rows[2].end,null);
 assert.deepEqual(b,demo);
 get(b,"L1").amount="0";assert.deepEqual(values(b,"high"),[28,12,-6,3]);
 get(b,"L1").amount="12001";assert.throws(()=>validate(b,forms));
});
test("daily netting, private roles and a public namesake",()=>{
 const b=copy();b.rows=b.rows.filter(x=>["profile","P1","O3"].includes(x.id));
 const p=get(b,"profile");p.opening="8000";p.resolution="day";get(b,"P1").name="BIP.UN";
 const o=get(b,"O3");Object.assign(o,{due:"2027-01-05",paid:"0"});
 b.rows.push({...o,id:"O5",invoice:"I5",direction:"out",amount:"6000",due:"2027-01-08"});
 validate(b,forms);
 assert.equal(cash(b).min,-200000);assert.equal(cash(b).rows[0].end,400000);
 p.opening="10000";o.amount="15000";get(b,"O5").amount="10000";
 assert.equal(cash(b).gap,500000);assert.equal(cash(b).minDate,"2027-01-05");assert.equal(cash(b).rows[0].end,500000);
 p.resolution="week";assert.equal(cash(b).gap,0);assert.equal(cash(b).minDate,"");
});
test("order, deposit, rejected and missing deliveries never trigger cash",()=>{
 const b=copy(),r=get(b,"O3");
 assert.equal(fulfil(r).left,40);
 Object.assign(r,{received:"55",rejected:"5"});
 assert.deepEqual(fulfil(r),{accepted:50,left:50,later:40,short:5,balance:700000,reorder:17});
 assert.equal(cash(b).flows.filter(x=>x.id==="O3").length,1);assert.equal(cash(b).flows.find(x=>x.id==="O3").amount,-700000);
 delete r.stock;assert.equal(fulfil(r).reorder,null);delete r.due;
 assert.equal(cash(b).skipped,1);assert(!cash(b).flows.some(x=>x.id==="O3"));
 b.rows.push({...r,id:"O5"});assert.throws(()=>validate(b,forms));
});
test("accounting and true zero vs missing",()=>{
 const b=copy(),r=get(b,"FY24"),g=ratios(r);
 assert.equal(g.gross,40);assert.equal(g.op,15);assert.equal(g.current,1.5);assert.equal(g.cycle,null);
 r.cl="0";r.revenue="0";assert.equal(ratios(r).current,null);assert.equal(ratios(r).gross,null);
 r.equity="10";assert.throws(()=>validate(b,forms));delete r.equity;assert.equal(ratios(r).leverage,null);
 r.ar0="100";r.ar="200";r.sales="300";assert.equal(ratios(r).dso,183);
});
test("explicit restore, idempotent replacement, hostile files and locales",()=>{
 const raw=JSON.stringify(demo),b=readFile(raw,forms);assert.deepEqual(b,demo);
 assert.equal(JSON.stringify(readFile(JSON.stringify(b),forms)),raw);
 assert.equal(report(b,"").split("O3;").length,2);
 for(const n of ["1 234,50","1,234.50","1234.50"])assert.equal(money(n),123450);
 assert.equal(money("0"),0);assert.equal(money(""),null);
 for(const n of ["1,234","1.234","1e6","Infinity","123abc"])assert.throws(()=>money(n));
 assert.equal(readFile(template,forms).rows.length,4);
 assert.equal(readFile(template.replaceAll(";",","),forms).rows.length,4);
 assert.equal(get(readFile(template.replace("32000","32 000,00"),forms),"profile").opening,"32 000,00");
 for(const bad of [raw.replace("2027-01-04","2027-02-30"),raw.replace("Atelier","<iframe>"),raw.replace("P1","lost"),raw.replace('"version":1','"version":2'),raw.slice(0,-2),template+"\nprofile;profile;floor;7",template.replace("Atelier","=cmd"),"x".repeat(500001)])assert.throws(()=>readFile(bad,forms));
 assert.equal(JSON.stringify(demo),raw);
});
test("2024 T2 pilot, exact geographies and no withheld cells",()=>{
 const data=JSON.parse(readFileSync(new URL("../app/pme/reference.json",import.meta.url)));
 assert.equal(data.stats.length,64);
 assert.equal(new Set(data.stats.map(x=>x.code+"-"+x.zone)).size,64);
 assert(data.stats.every(x=>data.names[x.code]&&x.current<100&&x.gross<=100));
 assert.equal(data.stats.find(x=>x.code==="311"&&x.zone==="QC").gross,39.1);
 assert(data.programs.every(x=>x.url.every(u=>u.startsWith("https://"))));
});

test("incremental hiring, equipment and repayment remain separate from accounting",()=>{
 const b=copy();b.rows=b.rows.filter(x=>x.type!=="scenario");
 const s={type:"scenario",date:"2027-01-18",plan:"mid",memo:"synthetic"};
 b.rows.push({...s,id:"Hire",kind:"hire",amount:"500",count:"2",burden:"50",onboard:"200"},
   {...s,id:"Plant",kind:"asset",amount:"100000",maintenance:"250",depreciation:"15000"},
   {...s,id:"Loan",kind:"credit",approved:"80000",amount:"60000",repay:"2027-01-25",interest:"500"});
 const projected=cash(validate(b,forms),"mid");
 assert.equal(projected.rows[2].end,(-7000-1300-100000-250+60000)*100);
 assert.equal(projected.rows[3].debt,0);
 assert.equal(projected.rows[3].end,(3000-1300-100000-250-500)*100);
 assert.deepEqual(values(b),[28,19,-7,3]);
});
test("calendar boundaries, unavailable balance, explicit credit and no missing coercion",()=>{
 const b=copy();const p=get(b,"profile");
 delete p.opening;assert.equal(cash(b).gap,null);
 assert.equal(cash(b).rows[0].end,null);assert.equal(cash(b).rows[0].incoming,1000000);
 assert.throws(()=>money("1,200.50,1"));assert.throws(()=>money("1,2,3.4"));
 const q=copy();get(q,"FY24").from="2023-11-01";get(q,"FY24").to="2024-10-31";
 assert.equal(ratios(get(validate(q,forms),"FY24")).growth,null);
});

test("monthly summary retains weekly troughs across month boundaries",()=>{
 const b=copy(),summary=cash(b,"",true);
 assert.equal(summary.rows[0].end,300000);
 assert.equal(summary.gap,700000);assert.equal(summary.negative,"2027-01-18");
 assert.equal(cash(b,"low",true).gap,1400000);
 assert.equal(cash(readFile(template,forms)).min,null);
 const c={version:1,demo:true,rows:[{...get(b,"profile"),opening:"0",openingDate:"2027-01-29"},
   {...get(b,"D1"),date:"2027-02-01"},{...get(b,"R1"),date:"2027-02-06",amount:"19000"}]};
 const monthly=cash(validate(c,forms),"",true);
 assert.equal(monthly.rows[1].end,500000);
 assert.equal(monthly.negative,"2027-01-29");assert.equal(monthly.min,-1400000);
 get(c,"profile").through="2027-02-01";assert.equal(cash(c,"",true).min,null);
});
