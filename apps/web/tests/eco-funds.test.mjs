import test from 'node:test';
import assert from 'node:assert/strict';
import {alignPrices, bondFunds, cashSimulation, priceRisk, prices, shockPrice} from '../public/eco-funds.mjs';

test('Ten distinct Canadian bond ETFs link to a specific issuer disclosure',()=>{
  assert.deepEqual(Object.keys(bondFunds),['XBB','ZAG','VAB','XSB','XLB','ZFL','ZCS','XCB','XGB','VSB']);
  const urls=Object.values(bondFunds).map(f=>new URL(f[3]));
  assert.equal(new Set(urls.map(u=>u.href)).size,10);
  assert.ok(urls.every(u=>u.protocol==='https:'&&['www.blackrock.com','df.bmogam.com','www.vanguard.ca'].includes(u.hostname)));
  assert.match(bondFunds.ZCS[3],/ZCS\.pdf$/);
});

test('Mixed ticker, currency, total-return or period data are rejected',()=>{
  const sample={ticker:'XBB',normalized_symbol:'XBB.TO',range:'1y',status:'available',currency:'CAD',native_currency:'CAD',return_basis:'price',interval:'1d',
    points:[{timestamp:'2024-02-28T05:00:00Z',close:25},{timestamp:'2024-02-28T05:00:00Z',close:25.5},
      {timestamp:'2024-02-29T05:00:00Z',close:25.75},{timestamp:'2024-02-30T05:00:00Z',close:26}]};
  assert.deepEqual(prices(sample,'XBB','1y'),[['2024-02-28',25.5],['2024-02-29',25.75]]);
  for (const replacement of [{ticker:'XSB'},{normalized_symbol:'XBB'},{range:'3y'},{native_currency:'USD'},{interval:'1wk'},{return_basis:'total'}])
    assert.deepEqual(prices({...sample,...replacement},'XBB','1y'),[]);
});

test('No forward fill and no sensitivity coefficient with too few returns',()=>{
  const aligned=alignPrices([[['2024-01-01',100],['2024-01-02',98],['2024-01-04',99]]],[['2024-01-01',3],['2024-01-03',4],['2024-01-04',3.4]]);
  assert.deepEqual(aligned,[['2024-01-01',3,100],['2024-01-04',3.4,99]]);
  const result=priceRisk(aligned,0);
  assert.equal(result.volatility,null);assert.equal(result.sensitivity,null);assert.equal(result.correlation,null);
  assert.ok(Math.abs(result.move+1)<1e-8);
});

test('Price sensitivity is historical regression against percentage point changes',()=>{
  let y=4,p=100;
  const aligned=Array.from({length:35},(_,n)=>{
    const change=n%2?0.03:-0.06;
    y+=change;p*=1-5*change/100;
    return [new Date(Date.UTC(2024,0,n+1)).toISOString().slice(0,10),y,p];
  });
  const {correlation,sensitivity,volatility}=priceRisk(aligned,0);
  assert.ok(Math.abs(sensitivity+5)<1e-8);assert.ok(Math.abs(correlation+1)<1e-8);assert.ok(volatility>0);
  assert.equal(shockPrice(10000,5,100),-500);assert.equal(shockPrice(10000,5,-100),500);
  assert.equal(shockPrice(10000,null,100),null);
});

const snapshot=(payments=[])=>({status:'available',as_of:'2024-12-31',value:{
  basis:'cash_per_split_adjusted_unit',complete_from:'2023-01-01',payments,
}});
const testInvestment=m=>cashSimulation(1000,['2024-01-01',10],['2024-12-31',11],m);
const coupon={ex_date:'2024-03-10',pay_date:'2024-03-20',cash:.5,reinvest_price:10};
const next={...coupon,ex_date:'2024-09-10',pay_date:'2024-09-19'};
test('cash uses ex-date entitlement, fractional units and no second MER deduction',()=>{
  const historical=testInvestment(snapshot([{...coupon,ex_date:'2023-10-31',pay_date:'2023-11-11'},coupon,next]));
  assert.equal(historical.price,1100);
  assert.equal(historical.cash,100);
  assert.equal(historical.reinvested,110.25*11);
  assert.equal(historical.annual,1000/11);
  const overlap={...next,ex_date:'2024-03-19'};
  assert.equal(testInvestment(snapshot([coupon,overlap])).reinvested,110*11);
});
test('unlicensed, stale, incomplete or inconsistent distribution history cannot imply income',()=>{
  const old=snapshot([coupon]);
  for(const m of [null,{...old,status:'stale'},{...old,status:'rights_required'},{...old,as_of:'2024-11-30'},
    snapshot([coupon,coupon]),snapshot([{...coupon,pay_date:'2025-01-04'}]),
    {...old,value:{...old.value,complete_from:'2024-06-01'}}])
    assert.deepEqual(testInvestment(m),{price:1100,cash:null,annual:null,reinvested:null});
  const missing=testInvestment(snapshot([{...coupon,reinvest_price:null}]));
  assert.equal(missing.cash,50);assert.equal(missing.reinvested,null);
  assert.equal(testInvestment(snapshot([])).cash,0);
});
test('price alone is comparable when benchmark observations are missing',()=>{
  const series=Array.from({length:35},(_,n)=>[new Date(Date.UTC(2024,0,n+1)).toISOString().slice(0,10),100+n]);
  const result=priceRisk(alignPrices([series],[]),0);
  assert.ok(Math.abs(result.move-34)<1e-8);assert.ok(result.volatility>0);
  assert.equal(result.sensitivity,null);assert.equal(result.correlation,null);
});
