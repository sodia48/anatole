import test from "node:test";
import assert from "node:assert/strict";
import {calendarRows, visibleEvents, dailyReaction, newsRows} from "../public/eco-calendar.mjs";

const fr = a=>a;
const en = (a,b)=>b;
const day = "2026-12-20";
const auction={auction_date:"2026-12-29",auction_time:"10:30",term:"98D",security_type:"bill",status:"tentative"};
const event={starts_at:"2026-12-14T13:30:00Z",title:"Consumer Price Index",source:"Statistics Canada",id:"cpi2026"};

test("the expanded calendar preserves distinct releases and groups tranches by tender deadline",()=>{
  const items=calendarRows({base:{events:[event,event,{...event,id:"second"}]},auctions:{auctions:[auction,{...auction,term:"182D"}]}},en);
  assert.equal(items.length,3);
  assert.equal(items[0].category,"inflation");
  assert.equal(items[0].clock,"08:30");
  assert.equal(items.at(-1).title,"Treasury bills · 98D, 182D");
  assert.equal(visibleEvents(items,{window:"past"},day).length,2);
  assert.equal(visibleEvents(items,{category:"auctions",region:"CA",window:"30"},day).length,1);
  assert.equal(visibleEvents(items,{region:"US",window:"all"},day).length,0);
});

test("public notices retain exact geography, dates and label in both languages",()=>{
  const data={publications:{events:[{kind:"budget",region:"QC",day:"2026-03-18"},
    {kind:"fed",region:"US",day:"2027-01-27",tentative:true},{kind:"rental",region:"CA",day:"2027-12"}]}};
  assert.equal(calendarRows(data,fr)[0].title,"Présentation du budget · Québec");
  assert.deepEqual(visibleEvents(calendarRows(data,en),{region:"US",window:"future"},day).map(row=>row.day),["2027-01-27"]);
  assert.equal(calendarRows(data,en).length,2);
});

test("a daily market reaction needs both a close on the exact release date and a recent prior close",()=>{
  const history=[["2026-11-18",3.6],["2026-12-03",3.1],["2026-12-04",3.07]];
  assert.equal(dailyReaction(history,"2026-12-03"),null);
  assert.equal(dailyReaction(history,"2026-12-05"),null);
  assert.deepEqual(dailyReaction(history,"2026-12-04"),{previous:"2026-12-03",change:-3});
});

test("release analysis rejects skipped periods, future publications and unstamped market moves",()=>{
  const raw={date:"2026-11-01",latest:6.4,frequency:"monthly",history:[["2026-10-01",6.7],["2026-11-01",6.4]]};
  const records=newsRows({macro:{series:{Unemployment:{...raw,published_at:"2026-12-04"},
    Employment:{...raw,published_at:"2026-12-26"},Housing:{...raw,history:[["2026-09-01",2]]}}},
    rates:{series:{"10Y":{history:[["2026-12-03",3.1],["2026-12-04",3.12]]}}}},en,day);
  assert.equal(records.length,2);
  assert.ok(Math.abs(records[0].change+0.3)<1e-10);
  assert.equal(records[0].reaction.change,2);
  assert.equal(records[1].previous,null);
  assert.equal(records[1].reaction,null);
});

test("nominal auction summaries use only prior results of matching tenor, never the coupon",()=>{
  const first={security_type:"bond",status:"result",term:"5Y",coupon_percent:3.5,auction_date:"2026-11-20",average_yield:3.1};
  const auctions=[first,{...first,term:"2Y",average_yield:2.9},{...first,auction_date:"2026-12-17",average_yield:3.22},
    {...first,status:"pending",auction_date:"2026-12-18"},{...first,auction_date:"2026-12-24"},
    {...first,security_type:"real_return",auction_date:"2026-12-18"},{...first,term:"7Y",auction_date:"2025-01-01"}];
  const rows=newsRows({auctions:{auctions}},fr,day);
  assert.equal(rows.length,2);
  assert.equal(rows[0].value,3.22);
  assert.equal(rows[0].previous,3.1);
  assert.equal(rows[1].change,null);
  assert.match(rows[0].title,/5 ans/);
});
