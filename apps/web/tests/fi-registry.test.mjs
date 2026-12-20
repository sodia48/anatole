import test from "node:test";
import assert from "node:assert/strict";
import {filterRegistry,maturityWall,nextTender,tenderDeadline} from "../public/fi-registry.mjs";

const day="2026-12-20";
const bond={issuer_level:"federal",issuer:"Government of Canada",jurisdiction:"CA",maturity_date:"2028-12-21",
  coupon_percent:3.75,outstanding_amount:1e6,currency:"CAD",issue_year:2024,cusip:"135087U85",isin:"CA135087U857",bond_type:"fixed"};
const qc={issuer_level:"provincial",issuer:"Gouvernement du Québec",jurisdiction:"QC",maturity_year:2028,
  coupon_percent:2.75,outstanding_amount:3e6,currency:"CAD",issue_year:2018,bond_type:"benchmark"};

test("registry search combines region, identifiers, rates, years and balances without inventing dates",()=>{
  const rows=[bond,qc];
  assert.deepEqual(filterRegistry(rows,{query:"Québec 2028",jurisdiction:"QC",coupon_min:2.7,coupon_max:2.8},day),[qc]);
  assert.deepEqual(filterRegistry(rows,{query:"quebec",min_term:0},day),[]);
  assert.deepEqual(filterRegistry(rows,{query:"gouvernement 135087u85",min_term:2,max_term:3},day),[bond]);
  assert.deepEqual(filterRegistry(rows,{issuer_level:"provincial",issue_year:"2018",min_amount:"3"},day),[qc]);
  assert.deepEqual(filterRegistry(rows,{query:"ca135087u857",currency:"USD"},day),[]);
  assert.deepEqual(filterRegistry([{...bond,coupon_percent:null}],{coupon_min:"0"},day),[]);
});

test("maturity wall compares each year only and deduplicates identifiers",()=>{
  const later={...qc,maturity_year:2030,coupon_percent:5};
  const rows=[qc,bond,bond,later,{...qc,currency:"USD"},{...qc,maturity_year:2026},{...qc,maturity_year:2040},
    {...qc,outstanding_amount:null,issue_amount:5e6}];
  const [a,b]=maturityWall(rows,day,"CAD",5,4);
  assert.equal(a.principal,4e6);
  assert.equal(a.weighted,3);
  assert.equal(a.annual,160000);
  assert.equal(a.change,40000);
  assert.equal(b.change,-30000);
  assert.ok(Math.abs(a.concentration+b.concentration-100)<1e-10);
  assert.equal(maturityWall(rows,day,"USD",5,4)[0].principal,3e6);
});

test("inflation-linked bonds, missing coupons and bills do not depress the fixed-rate comparator",()=>{
  const r=maturityWall([qc,{...qc,coupon_percent:null},{...qc,bond_type:"real_return"},
    {...qc,bond_type:"bill",coupon_percent:0}],day,"CAD",5,2.75)[0];
  assert.equal(r.principal,12e6);
  assert.equal(r.known,3e6);
  assert.equal(r.weighted,2.75);
  assert.equal(r.change,0);
});

test("countdown uses Toronto time across daylight saving changes, never midnight for missing hours",()=>{
  const now=Date.parse("2026-12-20T12:00:00Z");
  const current={auction_date:"2026-12-29",auction_time:"10:30",status:"tentative"};
  assert.equal(tenderDeadline(current),Date.parse("2026-12-29T15:30:00Z"));
  assert.equal(tenderDeadline({...current,auction_date:"2026-07-08"}),Date.parse("2026-07-08T14:30:00Z"));
  const scheduled={auction_date:"2027-01-06",status:"tentative"};
  assert.equal(tenderDeadline(scheduled),null);
  assert.equal(nextTender([scheduled,current],now).auction_date,current.auction_date);
  assert.equal(nextTender([scheduled,current],Date.parse("2026-12-29T16:00:00Z")).auction_date,scheduled.auction_date);
  assert.equal(nextTender([{...current,status:"result"}],now),undefined);
});
