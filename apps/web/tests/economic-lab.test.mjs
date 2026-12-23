import test from 'node:test';
import assert from 'node:assert/strict';
import {priceBond,solveYield,mortgage,ladder,due,shock,scenarios} from '../public/eco-math.mjs';
import {aggregate,align,pairs,rolling,signals,growth,reactions,returns} from '../public/eco-charts.mjs';
import {base100,corr,slope} from '../public/eco-plot.mjs';
import {matrix,scores,perPerson,mount as finance} from '../public/eco-finance.mjs';
import {premium,evaluate,configureAlertFields} from '../public/eco-markets.mjs';
import {configureRiskFields,sensitivitySample} from '../public/eco-sim.mjs';
const close=(x,y,tol=1e-7)=>assert.ok(Math.abs(x-y)<tol,x+' vs '+y);
const params={face:1000,coupon:5,yieldPct:5,years:10,frequency:2};
test('par and zero-coupon closed forms, yield inversion, fractional accrual',()=>{
 const a=priceBond(params);
 close(a.dirty,1000);close(a.current,5);
 const b=priceBond({...params,coupon:0});
 close(b.mac,10);close(b.modified,10/1.025);close(b.convexity,105/1.025**2);
 close(b.dirty,1000/1.025**20);
 const c=priceBond({...params,elapsed:.5,yieldPct:3});
 close(c.accrued,12.5);close(c.dirty-c.clean,12.5);
 close(solveYield({...params,elapsed:.5},c.clean),3);
 assert.equal(solveYield(params,0),null);
 assert.throws(()=>priceBond({...params,years:.4}))
});
test('DV01 and convexity track independent central finite differences',()=>{
 const f=x=>priceBond({...params,yieldPct:x}).dirty,b=priceBond(params);
 close((f(4.99)-f(5.01))/2,b.dv01,1e-6);
 close((f(4.99)+f(5.01)-2*f(5))/1e-8/f(5),b.convexity,.0001);
 assert.ok(f(2)>f(5)&&f(8)<f(5))
});
test('rollover does not double count principal, coupons and reinvestments stay separate',()=>{
 const v={capital:1000,frequency:2,years:2,renew:6,sweep:4,rungs:[{year:1,weight:1,rate:4},{year:2,weight:1,rate:4}]};
 const a=ladder(v),b=ladder({...v,reinvest:true,roll:true});
 close(a.at(-1).received,1060);close(b.at(-1).received,1000);
 close(b.at(-1).reserve,20*1.02**3+20*1.02**2+25*1.02+25);
 close(b[1].rolled,500);close(b[1].principal,0);
 assert.equal(due('2024-01-31',1),'2024-02-29')
});
test('Canadian fixed and variable payments, zero rate and amortization constraint',()=>{
 close(mortgage(120000,0,10,12,1).payment,1000);
 close(mortgage(100000,6,30,12,5,12).payment,599.550525,.00001);
 const z=mortgage(100000,6,1,2,1);
 close(z.payment,100000*1.03*1.03/2.03);
 close(z.remaining,0);close(z.interest,2*z.payment-100000);
 assert.throws(()=>mortgage(2000,1,2,12,5))
});
test('shocks distinguish percentage changes, percentage points and missing observations',()=>{
 const b=shock([3,4,2,2,null,1000,200,1,3],scenarios.moderate);
 assert.deepEqual(b,[2,3.5,0,1.5,null,980,204,1,3])
});
const s=(history,frequency='monthly')=>({history,frequency});
test('quarters require three contributing months, lag uses calendar months, no interpolation',()=>{
 const a=s([['2024-01-01',2],['2024-02-01',4],['2024-03-01',6],['2024-06-01',8]]);
 const b=s([['2024-01-01',100],['2024-04-01',110],['2025-01-01',140]],'quarterly');
 assert.equal(pairs.length,10);
 assert.deepEqual(align(a,b),[['2024-01',4,100]]);
 assert.deepEqual(align(a,b,3),[['2024-04',4,110]]);
 assert.equal(growth(b).history.length,1);close(growth(b).latest,10);
 assert.equal(returns(a,a).length,2);
 assert.deepEqual(base100([['a',null,1],['b',10,20],['c',5,null]]),[['b',100,100],['c',50,null]]);
 assert.equal(corr([[1,2],[3,4]]),null);assert.equal(slope(Array(25).fill([1,3])),null);
 assert.ok(signals({}).length===0);
 assert.equal(reactions(a,[{date:'2024-06-01'}])[0][2],null)
});
test('relative index does not rank partial peers, annual population matching',()=>{
 const keys=['real_gdp_growth','unemployment','net_debt_gdp','balance_gdp','population_growth','investment','inflation'];
 const g=matrix(['QC','ON','AB','BC','MB','NB','YT'].flatMap((region,i)=>keys.map(key=>({key,region,observations:region==='YT'&&key==='inflation'?[]:[[2023,1],[2024,i+1]]}))));
 const a=scores(g,2024);assert.equal(a.length,6);assert.ok(a.every(x=>x.total>=0&&x.total<=100));
 assert.equal(scores(g,2023).length,0);
 assert.equal(perPerson(()=>null,{unit:'CAD',region:'QC',observations:[[2024,1]]},2024),null)
});
test('irregular business insolvency observations retain the gaps throughout a rolling window',()=>{
 const rows=Array.from({length:13},(_,i)=>[new Date(Date.UTC(2024,i,1)).toISOString().slice(0,10),i]);
 const data=s(rows.filter(([,n])=>n!==6).reverse().concat([rows[0],['bad date',80],['2024-02-30',99]]));
 const matches=align(s(rows),data,0,1,true);
 assert.equal(matches.length,13);
 assert.deepEqual(matches[6],['2024-07',6,null]);
 assert.deepEqual(rolling(matches,6).slice(5).map(r=>r[1]),[1,null,null,null,null,null,null,1]);
 assert.equal(align(s(rows),data,3).some(([d])=>d==='2024-07'),false);
 assert.equal(aggregate(s([['2025-01-03',8],['2025-01-01',1]],'daily'),1,true).values().next().value,8);
 assert.equal(aggregate(s([['2025-01-01',1],['2025-01-01',3]])).size,0);
 assert.equal(align(s(rows),s(rows,'quarterly'),1).length,0);
});
test('territorial capital observations never enter a provincial percentile',()=>{
 const keys=['real_gdp_growth','unemployment','net_debt_gdp','balance_gdp','population_growth','investment','inflation'];
 const g=matrix(['QC','ON','AB','BC','MB','NB','NT','NU','YT'].flatMap((region,i)=>keys.map(key=>({key,region,observations:[[2023,1],[2024,i+1]]}))));
 assert.equal(scores(g,2024).length,6);
 assert.equal(perPerson(g,{unit:'CAD/family',region:'YT',observations:[[2024,50000]]},2024),50000)
});
test('territorial index is separate, bilingual and uses all three peer rows',async()=>{
 const data={series:[{region:'NT',key:'net_debt_gdp',observations:[[2025,1]]}],
  territorial_index:['NT','YT','NU'].map((region,i)=>({region,year:2025,components:Array(6).fill(i-1),score:i-1}))};
 for(const lang of ['fr','en']){
  const root={};
  await finance(root,{lang,t:(fr,en)=>lang==='fr'?fr:en,fmt:String,view:'index',params:new URLSearchParams('region=YT'),api:async()=>data});
  assert.ok(root.innerHTML.includes(lang==='fr'?'Indice territorial':'Territorial index'));
  assert.match(root.innerHTML,/2025 · 3\/3/);
  assert.match(root.innerHTML,/Yukon/);
  assert.match(root.innerHTML,/Nunavut/);
  assert.doesNotMatch(root.innerHTML,/Anatole \/100/);
 }
});
test('offer spread rejects incompatible term or missing timely observation',()=>{
 const o={term_months:60,nominal_rate:4.75,status:'current',rate_type:'fixed',fetched_at:'2025-05-03'};
 const ref=s([['2025-05-02',3],['2025-05-05',4]]);
 assert.deepEqual(premium(o,ref),['2025-05-02',3,175]);
 assert.equal(premium({...o,term_months:36},ref),null);
 assert.equal(premium({...o,fetched_at:'2025-05-10'},ref),null)
});
test('crossings use common dates, deterministic tokens and no alert on missing data',()=>{
 const input={rates:{'2Y':s([['2025-01-02',3],['2025-01-04',4]]),'10Y':s([['2025-01-02',4],['2025-01-03',5],['2025-01-04',3]])}};
 const r={kind:'inverse'},a=evaluate(r,input);assert.equal(a.active,true);assert.equal(a.x,-100);
 assert.equal(evaluate(r,input).token,a.token);
 assert.equal(evaluate({kind:'normal'},input).active,false);
 assert.equal(evaluate(r,{}),null);
 assert.equal(evaluate({kind:'score',region:'YT'},{}),null)
});
test('decimal rate thresholds and quarterly changes include exact boundaries',()=>{
 const rule={kind:'bps',tenor:'5Y',level:5,dir:'above'};
 const history=[['2025-01-02',3],['2025-01-03',3.05]];
 const result=evaluate(rule,{rates:{'5Y':s(history)}});
 assert.equal(result.x,5);
 assert.equal(result.active,true);
 assert.equal(evaluate({...rule,level:5.01},{rates:{'5Y':s(history)}}).active,false);
 const quarters=signals({Unemployment:s([['2025-01-01',6.3],['2025-04-01',6.6]],'quarterly')});
 assert.equal(quarters[0].n,0);
 assert.equal(quarters[1].hits,1)
});
test('alerts ignore stale or missing data, then deduplicate maintained thresholds and countdowns',()=>{
 const rule={kind:'yield',tenor:'5Y',level:3,dir:'above'};
 const series=s([['2025-01-02',3],['2025-01-03',3.05]]);
 assert.equal(evaluate(rule,{rates:{'5Y':{...series,freshness:'stale'}}}),null);
 assert.equal(evaluate({...rule,kind:'bps'},{rates:{'5Y':s([['2025-01-02',null],['2025-01-03',3.05]])}}),null);
 const check=x=>evaluate(rule,{rates:{'5Y':s([x])}});
 assert.equal(check(series.history[0]).token,check(series.history[1]).token);
 assert.equal(check(['2025-01-06',2.99]).token,'');
 const decision={kind:'decision',level:7},events={upcoming:[{date:'2025-01-08'}]};
 assert.equal(evaluate(decision,{events},'2025-01-02').token,evaluate(decision,{events},'2025-01-04').token);
 assert.equal(evaluate(decision,{events:{...events,freshness:'stale'}},'2025-01-02'),null);
 assert.equal(evaluate({kind:'issue',region:'QC',level:7},{issues:[{issue_date:'2025-01-02',jurisdiction:'QC',stale:true}]},'2025-01-03'),null)
});
test('switching modes disables hidden required fields but keeps their values',()=>{
 const controls=keys=>Object.fromEntries(keys.map(k=>[k,{value:'',parentElement:{}}]));
 const risk=controls(['yieldPct','price','mode']);
 risk.mode.value='price';configureRiskFields(risk);
 assert.equal(risk.yieldPct.disabled,true);assert.equal(risk.price.disabled,false);
 risk.price.value='1010';risk.mode.value='rate';configureRiskFields(risk);
 assert.equal(risk.price.disabled,true);assert.equal(risk.yieldPct.disabled,false);
 assert.equal(risk.price.value,'1010');
 const alert=controls(['kind','region','tenor','level','dir','days']);
 alert.kind.value='maturity';configureAlertFields(alert);
 assert.equal(alert.level.disabled,true);assert.equal(alert.days.disabled,false);
 alert.kind.value='yield';configureAlertFields(alert);
 assert.equal(alert.level.disabled,false);assert.equal(alert.days.disabled,true)
});
test('portfolio sensitivity dates describe the actual common sample and require 24 months',()=>{
 const rows=Array.from({length:62},(_,i)=>[new Date(Date.UTC(2020,i,1)).toISOString().slice(0,7),i,2*i+1]);
 assert.deepEqual(sensitivitySample(rows),{start:'2020-03',end:'2025-02',count:60,beta:2});
 assert.equal(sensitivitySample(rows.slice(0,23)).beta,null);
 assert.equal(sensitivitySample([]).start,undefined)
});
