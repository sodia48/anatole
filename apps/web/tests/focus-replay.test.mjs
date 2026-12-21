import test from "node:test";
import assert from "node:assert/strict";
import { simulate, sessions, day } from "../components/focus-pro/replay.ts";
import { createLink, markerTimes, paneSettings, savePanes } from "../components/focus-pro/chart/linked.ts";

const stamp = i => Date.UTC(2024,0,i+1)/1000;
function candle(i,open,close=open) {
  return {time:stamp(i),open,close,low:Math.min(open,close),high:Math.max(open,close),volume:12};
}
const prices=[candle(0,10),candle(1,12,15),candle(2,13,12),candle(3,18,24)];
const orders=[{at:stamp(0),units:10},{at:stamp(2),units:-10}];
const index=new Map([["2024-01-01",100],["2024-01-04",120]]);
test("A decision never sees or executes at a future open until that bar is visible",()=>{
  const first=simulate(prices.slice(0,1),index,orders,1000,2);
  assert.equal(first.count,0);
  assert.equal(first.held,0);
  assert.equal(first.value,1000);
  assert.equal(first.benchmark,null);
  assert.equal(first.volatility,null);
  const after=simulate(prices.slice(0,2),index,orders,1000,2);
  assert.equal(after.trades[0].price,12);
  assert.equal(after.value,1028);
  assert.equal(after.gain,null);
  assert.equal(after.held,10);
  assert.deepEqual(after,simulate([...prices.slice(0,2),candle(3,12345)].slice(0,2),new Map(),orders.slice(0,1),1000,2));
});

test("Weighted cost includes both fees, drawdown dates, sample volatility and matched index",()=>{
  const r=simulate(prices,index,orders,1000,2);
  assert.equal(r.count,2);
  assert.equal(r.value,1056);
  assert.equal(r.fees,4);
  assert.ok(Math.abs(r.gain-56)<1e-10);
  assert.equal(r.hit,1);
  assert.equal(r.loss,null);
  assert.equal(r.annual,null);
  assert.equal(r.benchmark,120/100-1);
  assert.deepEqual(r.dips,[{peak:stamp(1),trough:stamp(2),recovery:stamp(3),depth:998/1028-1}]);
  const returns=[1028/1000-1,998/1028-1,1056/998-1];
  const mean=returns.reduce((s,n)=>s+n)/3;
  assert.equal(r.volatility,Math.sqrt(returns.reduce((s,n)=>s+(n-mean)**2,0)*252/2));
});

test("Cash and position limits reject rather than partially filling or charging fees",()=>{
  const r=simulate(prices,index,[{at:stamp(0),units:1000},{at:stamp(1),units:-2}],1000,2);
  assert.equal(r.cash,1000);
  assert.equal(r.fees,0);
  assert.deepEqual(r.trades.map(x=>x.filled),[false,false]);
});

test("The price tape skips incomplete bars, restores pre-split units and rebases positions at the split",()=>{
  const points=[candle(0,5),candle(1,5),candle(2,5),candle(3,5),candle(4,NaN),candle(5,20)];
  const bars=sessions({points,events:[{time:stamp(2),kind:"split",value:2}]},day(stamp(5)));
  assert.deepEqual(bars.map(x=>x.close),[10,10,5,5]);
  const r=simulate(bars,index,[{at:stamp(0),units:10}],1000,0);
  assert.equal(r.held,20);
  assert.equal(r.value,1000);
  assert.equal(r.worst,0);
  const reverse=sessions({points,events:[{time:stamp(2),kind:"split",value:.5}]},day(stamp(5)));
  assert.equal(simulate(reverse,index,[{at:stamp(0),units:10}],1000,0).held,5);
});

test("The current day is withheld, preserving pre-split prices, and future events are ignored",()=>{
  const points=[candle(0,5),candle(1,5),candle(2,5)];
  const events=[{time:stamp(2),kind:"split",value:2},{time:stamp(3),kind:"split",value:4}];
  const rows=sessions({points,events},day(stamp(2)));
  assert.deepEqual(rows.map(r=>[r.close,r.split]),[[10,1],[10,1]]);
});

test("Midnight dates align with their session and never the previous trading day",()=>{
  const at=markerTimes(prices.map(b=>({...b,time:b.time+14*3600})),"1D");
  assert.equal(at(stamp(1)),stamp(1)+14*3600);
  assert.equal(at(stamp(4)),0);
});

function chart(){
  const events={},view={clientWidth:480,clientHeight:320,dataset:{},addEventListener(k,v){events[k]=v},removeEventListener(k){delete events[k]}};
  const scale={subscribeVisibleTimeRangeChange(f){events.zoom=f},unsubscribeVisibleTimeRangeChange(){delete events.zoom},
    timeToIndex(t){const i=prices.findIndex(c=>c.time===t);return i<0?null:i;},
    setVisibleLogicalRange({from,to}){
      // Simulate the outward rounding after a width change during zoom.
      this.setVisibleRange({from:prices[Math.floor(from-1e-12)].time,to:prices[Math.ceil(to+1e-12)].time});
    },
    setVisibleRange(range){this.range=range;events.zoom?.(range)},getVisibleRange(){return this.range}};
  return {view,events,scale,timeScale:()=>scale,subscribeCrosshairMove(f){events.move=f},unsubscribeCrosshairMove(){delete events.move},
    setCrosshairPosition(price,time){this.cursor=[time,price];events.move?.({time})},clearCrosshairPosition(){this.cursor=null}};
}
test("All four panes synchronize without feedback, skip absent dates and dispose subscriptions",()=>{
  const link=createLink(), peers=Array.from({length:4},chart);
  const cleanup=peers.map((p,i)=>link.connect(p,{priceToCoordinate:x=>x},p.view,i===3?prices.slice(2):prices,true));
  peers[0].events.pointerdown();
  peers[0].events.move({time:stamp(1),sourceEvent:{}});
  assert.deepEqual(peers[1].cursor,[stamp(1),15]);
  assert.equal(peers[3].cursor,null);
  const range={from:stamp(1),to:stamp(3)};
  peers[0].events.zoom(range);
  for(const peer of peers.slice(1))assert.deepEqual(peer.scale.range,range);
  const panes=savePanes({panes:[]},"four","high_low",link.visible());
  assert.deepEqual(paneSettings({panes}),{mode:"four",snap:"high_low",range});
  for(const stop of cleanup)stop();
  for(const peer of peers)assert.deepEqual(peer.events,{});
});

test("Hidden and uninitialized panes defer projection until the next visible cursor",()=>{
  const link=createLink(), source=chart(), target=chart();
  let ready=false;
  const series={priceToCoordinate:x=>ready?x:null};
  const stopA=link.connect(source,series,source.view,prices,true);
  const stopB=link.connect(target,series,target.view,prices,true);
  const move=()=>source.events.move({time:stamp(1),sourceEvent:{}});
  target.view.clientWidth=0;
  move();
  assert.equal(target.cursor,undefined);
  assert.equal(target.view.dataset.cursor,String(stamp(1)));
  target.view.clientWidth=320;
  move();
  assert.equal(target.cursor,null);
  ready=true;
  move();
  assert.deepEqual(target.cursor,[stamp(1),15]);
  stopA();stopB();
});
