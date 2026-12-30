import assert from "node:assert/strict";
import test from "node:test";
import {history, minimum, simulate, mountBootstrap} from "../components/workspace/risk-bootstrap.mjs";

const today = "2026-01-01";
function file(n, start="2020-01-01") {
  const rows = ["date,return_pct"];
  for (const d = new Date(start); rows.length <= n; d.setUTCDate(d.getUTCDate()+1))
    if (d.getUTCDay()%6) rows.push(d.toISOString().slice(0,10)+",1.00");
  return rows.join("\n");
}
const csv = file(200);
const days = n=>Array(n).fill(.01);
const run = (daily, d=1, c=95, cap=1000, g=0, w=0, unit="CAD", attested="CAD") =>
  simulate(daily,d,c,cap,g,w,unit,attested);
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-10, a+" vs "+b);

test("percentage points, leap day, CRLF and exact row limits",()=>{
  assert.equal(history(file(59),today),undefined);
  assert.equal(history(file(60),today).daily.length,60);
  assert.equal(history(file(1260),today).daily.length,1260);
  assert.equal(history(file(1261),today),undefined);
  assert.deepEqual(history("\uFEFF"+csv.replaceAll("\n","\r\n")+"\r\n",today).daily,days(200));
  assert.equal(history(file(60,"2024-02-29"),today).first,"2024-02-29");
  assert.equal(history(csv.replace(",1.00",",+0.004"),today).daily[0],.004/100);
  assert.equal(history(csv.replace(",1.00",",-99.9"),today).daily[0],-99.9/100);
});
for(const bad of ["","NaN","Infinity","N/D","1,01","%"," 1","-100","-201","1e4","9".repeat(350),"1%","01.0","1\n"]) {
  test("reject ambiguous or invalid return "+JSON.stringify(bad.slice(0,10)),()=>{
    assert.equal(history(csv.replace(",1.00",","+bad),today),undefined);
  });
}
test("reject schema, ascending order violations, calendar errors and same-day data",()=>{
  for (const bad of ["2019-02-29","2020-00-07","2020-01-02","2020-01-03","2019-12-29","2019-12-28","2020-1-1"])
    assert.equal(history(csv.replace("2020-01-01",bad),today),undefined);
  assert.equal(history(csv,history(csv,today).last),undefined);
  assert.equal(history(csv,"2019-12-27"),undefined);
  assert.equal(history(csv.replace("return_pct","return"),today),undefined);
  assert.equal(history(csv.replaceAll(",",";"),today),undefined);
});
test("flag gaps after weekdays and Fridays without filling or guessing holidays",()=>{
  const clean=history(csv,today);
  assert.equal(clean.gaps,0);
  const gap=history(csv.replace("2020-01-02,1.00\n","").replace("2020-01-06,1.00\n",""),today);
  assert.equal(gap.daily.length,198);
  assert.equal(gap.gaps,2);
  assert.equal(gap.maxGap,4);
});
for(const [d,c,n] of [[1,95,100],[1,99,200],[10,95,100],[10,99,200],[63,95,126],[63,99,200],[252,95,200],[252,99,200]]) {
  test("combined coverage "+d+" @ "+c,()=>{
    assert.equal(minimum(d,c),n);
    assert.equal(run(days(n-1),d,c),undefined);
    assert.ok(run(days(n),d,c));
  });
}
test("seeded IID with replacement and signed nearest-rank losses",()=>{
  const data=days(200).map((_,i)=>i<20?-.1:.02);
  const first=run(data);
  assert.equal(first.misses,204);
  near(first.loss,.1);near(first.cash,100);
  assert.deepEqual(run(data),first);
  const gain=run(days(200),10,99);
  assert.equal(gain.misses,0);
  near(gain.loss*100,-10.462212541120453);
  near(gain.cash,-104.62212541120452);
});
test("one terminal withdrawal, equal returns are not shortfalls",()=>{
  const r=run(days(200),10,99,1000,0,1000*((1.01)**10-1));
  assert.equal(r.misses,0);
  near(r.cash,run(days(200),10,99).cash);
  assert.equal(run(days(200),1,95,1000,0,10).misses,0);
  assert.equal(run(days(200),1,95,1000,0,10.00001).misses,2000);
  const flat=run(days(200).fill(0));
  assert.deepEqual(flat,{target:0,misses:0,loss:0,cash:0});
});
test("2000 paths are not 2000 originals, independent 252-session loss distribution",()=>{
  const x=run([-.1,...Array(239).fill(0)],252);
  assert.ok(Math.abs(x.misses/2000-(1-(239/240)**252))<.04);
  near(x.loss,.271);
  near(run([-.1,...Array(239).fill(0)],252,99).loss,.3439);
});
test("refuse invalid controls, nonfinite values and overflow",()=>{
  for(const bad of [[days(200),2],[days(200),1,97],[days(200),1,95,0],[days(200),1,95,NaN],
    [days(200),1,95,500,0,-1],[days(200),1,95,500,Infinity],[days(200),1,95,Number.MIN_VALUE,0,1],
    [days(1261)],[days(200).fill(-1)],[days(200).fill(NaN)],[days(200).fill(1e20),252],
    [days(200).fill(30),1,95,1e308]]) assert.equal(run(...bad),undefined);
});
test("same attested currency only and no implicit FX",()=>{
  for(const unit of ["CAD","USD","EUR","GBP"]) near(run(days(200),1,95,1000,0,0,unit,unit).cash,-10);
  for(const pair of [["CAD","USD"],["BTC","BTC"],["EUR",null]])
    assert.equal(run(days(200),1,95,1000,0,0,...pair),undefined);
});
test("reject oversize before text read, invalidate delayed reads, release file on close", async()=>{
  const elements={}, lab={open:true,addEventListener(){},removeEventListener(){}};
  const panel={...lab,ownerDocument:{defaultView:lab},dataset:{},closest:()=>lab,querySelector:key=>elements[key]??=( {value:"1"} )};
  const stop=mountBootstrap(panel,"fr");
  const input=elements["[data-b=file]"];
  let reads=0;
  const load=(size,text)=>{
    input.files=[{name:"user.csv",size,text:()=>{reads++;return text()}}];return input.onchange();
  };
  await load(65537,()=>csv);
  assert.equal(reads,0);
  assert.equal(panel.dataset.state,"file");
  let resolve;
  const first=load(65536,()=>new Promise(r=>{resolve=r}));
  await load(20,()=>"invalid");
  resolve(csv);await first;
  assert.equal(panel.dataset.state,"file");
  assert.equal(reads,2);
  const last=load(50,()=>new Promise(r=>{resolve=r}));
  lab.open=false;panel.ontoggle();resolve(csv);await last;
  assert.equal(panel.dataset.state,"none");assert.equal(input.value,"");
  stop();
});

test("nearest rank picks the 1900th and 1980th losses, not interpolated tails",()=>{
  // Independent frequencies obtained from the specified first 2000 seed draws.
  for (const [lo, hi, count, confidence, expected] of [
    [4,13,100,95,0], [7,16,101,95,.1], [22,23,20,99,0], [12,13,21,99,.1],
    [1,3,40,99,.1], [18,21,41,99,.1],
  ]) {
    const {loss,misses}=run(Array.from({length:200},(_,i)=>i>=lo && i<=hi ? -.1 : 0),1,confidence);
    assert.equal(misses,count);
    near(loss,expected);
  }
});

test("cancelling daily gains and losses do not turn 443 ties into shortfalls",()=>{
  // A pair multiplies to exactly one: 1.25 * 0.8. Of the seeded paths,
  // 765 have more down days, 443 are tied, and 792 have more up days.
  const sample=Array.from({length:100},(_,i)=>i < 50 ? .25 : -.2);
  assert.equal(run(sample,10).misses,765);
  assert.equal(run(sample,10,95,1000,0,.000001).misses,1208);
  assert.equal(run(days(100).fill(-1e-18),10).misses,2000);
  assert.equal(run(days(100).fill(1e-18),10).misses,0);
  assert.equal(run(days(100).fill(0),1,95,1000,-7,70).misses,0);
});

test("a change of account clears only the CSV panel before paint, including a pending file",async()=>{
  const {readFileSync}=await import("node:fs");
  const {createRequire}=await import("node:module");
  const {default:ts}=await import("typescript");
  const source=readFileSync(new URL("../components/workspace/RiskLab.tsx",import.meta.url),"utf8");
  const js=ts.transpileModule(source,{compilerOptions:{
    module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,
  }}).outputText;
  const values={}, events={}, noop=()=>{};
  const lab={open:true,addEventListener:noop,removeEventListener:noop,querySelector:()=>box};
  const box={...lab,dataset:{},closest:()=>lab,ownerDocument:{defaultView:lab},
    addEventListener:(type,fn)=>{events[type]=fn;},
    querySelector:key=>values[key]??={defaultValue:"",value:""}};
  const get=k=>box.querySelector("[data-b="+k+"]");
  get("days").value="1";
  get("confidence").value="95";
  get("unit").value="CAD";
  let ctx,cleanup,previous,effect,initialPassive;
  const layout=(fn,deps)=>{
    if(previous?.every((d,i)=>d===deps[i]))return;
    previous=deps;
    effect=()=>{cleanup?.();cleanup=fn();};
  };
  const fake={
    react:{useRef:()=>({current:lab}),useLayoutEffect:layout,useEffect:fn=>{initialPassive??=fn;}},
    "./RiskLab.css":{},"./risk-bootstrap.mjs":{mountBootstrap},"./risk-math.mjs":{},
    "./PageCopy":{usePageCopy:()=>({})},
    "@/components/providers/AccountProvider":{useAccount:()=>ctx},
  };
  const exports={},local=createRequire(import.meta.url);
  new Function("require","exports",js)(id=>fake[id]??local(id),exports);
  const switchTo=(id,state=id?"synced":"anonymous")=>{
    ctx={user:id?{id}:null,hydrated:true,syncState:state};
    exports.RiskLab({language:"fr",snapshot:null,excluded:false});
    effect?.();effect=null; // Before any passive effect runs.
  };
  const input=get("file");
  const load=(text)=>{
    input.value="fixture.csv";
    input.files=[{size:5000,name:"fixture.csv",text}];
    return input.onchange();
  };
  const calculate=async()=>{
    await load(()=>Promise.resolve(csv));
    get("unit").value="USD";
    for(const key of ["rights","complete"]){
      get(key).checked=true;events.change({target:get(key)});
    }
    get("capital").value="1500";
    for(const [key,v] of Object.entries({capital:1500,goalPct:0,draw:0}))get(key).valueAsNumber=v;
    get("calculate").onclick();
    assert.equal(box.dataset.state,"done");
    assert.match(get("cash").textContent,/USD/);
  };
  const empty=()=>{
    assert.equal(input.value,"");
    assert.equal(get("unit").value,"CAD");
    assert.equal(get("capital").value,"");
    for(const key of ["cash","goal","miss","loss","full","dates","gaps"])assert.equal(get(key).textContent,"");
    assert.equal(get("rights").checked||get("complete").checked,false);
    assert.ok(get("calculate").disabled);
  };
  switchTo("A");
  if (!input.onchange) initialPassive(); // Allow the initial mount to finish.
  await calculate();
  switchTo("A","syncing");assert.equal(box.dataset.state,"done");
  switchTo(null);empty();
  switchTo("B");empty();await calculate();
  let finish;
  const late=load(()=>new Promise(resolve=>{finish=resolve;}));
  switchTo("A");empty();
  finish(csv);await late;empty();
  await calculate();
  switchTo("A","connecting");empty();
  switchTo("B");empty();await calculate();
  cleanup();
});

test("reject nonfinite shortfall tolerance even with finite returns and target",()=>{
  const daily=Array(200).fill(Math.expm1(Math.log(1e306)/252));
  assert.equal(simulate(daily,252,95,1,0,1.5e306,"CAD","CAD"),undefined);
});
