import test from "node:test";
import assert from "node:assert/strict";
import { leaders, measure } from "../components/workspace/risk-math.mjs";

const target = 50000/1350000;
const close = (a,b,tolerance=1e-10) => assert.ok(Math.abs(a-b)<tolerance);

test("GBP example ranks unrounded ratios, not the smallest VaR", () => {
  const examples = [[.16,.24],[.12,.17],[.10,.12],[.09,.11]];
  const rows = examples.map(([mu,s])=>measure(1350000,mu,s,target,252,95));
  const reference = [.3042045506283842,.3127687478636013,.29989888294430556,.3150871690837551];
  reference.forEach((answer,i)=>close(rows[i].miss,answer,8e-8));
  close(rows[2].roy,.5246913580246915);
  close(rows[2].loss*1350000,131466.28756613814,.001);
  assert.equal(Math.max(...rows.map(x=>x.roy)), rows[2].roy);
  assert.equal(Math.min(...rows.map(x=>x.loss)), rows[3].loss);
});

test("signed horizons, terminal draw is not rescaled and 99% is more severe", () => {
  for (const h of [1,10,63,252]) {
    const r = measure(100,.12,.22,target,h,99);
    close(r.mu,.12*h/252);
    close(r.vol,.22*Math.sqrt(h/252));
    close(r.roy,(r.mu-target)/r.vol);
    close(r.loss,2.32634787404084*r.vol-r.mu);
    assert.ok(r.loss>measure(100,.12,.22,target,h,95).loss);
  }
  assert.equal(measure(100,.30,.01,0,252,99).loss<0,true);
  assert.equal(measure(100,-.1,.26,.01,252,95).miss>.5,true);
});

test("strict shortfall, zero volatility and unusable data", () => {
  for (const [mu,p] of [[0,1],[.03,0],[.04,0]]) {
    const row=measure(100,mu,0,.03,252,95);
    assert.equal(row.roy,null);
    assert.equal(row.miss,p);
    close(row.loss,-mu);
  }
  assert.equal(measure(100,.03,.1,.03,252,99).miss,.5);
  for (const v of [null,undefined,NaN,Infinity]) {
    assert.equal(measure(100,v,0,0,252,95),undefined);
    assert.equal(measure(100,0,v,0,252,95),undefined);
    assert.equal(measure(100,0,0,v,252,95),undefined);
  }
  for (const args of [[0,0,0,0,1,95],[1,0,-1,0,252,95],[1,0,0,0,20,95],[1,0,0,0,252,90]])
    assert.equal(measure(...args),undefined);
});

test("coverage gates apply separately to volatility and quantiles", () => {
  for(const [h,n] of [[1,60],[10,60],[63,126],[252,200]]) {
    assert.equal(measure(1,.1,.2,0,h,95,n-1),undefined);
    assert.ok(measure(1,.1,.2,0,h,95,n));
  }
  for(const [c,n] of [[95,100],[99,200]]) {
    assert.equal(measure(1,.1,.2,0,1,c,n-1).loss,null);
    assert.ok(measure(1,.1,.2,0,1,c,n).loss>0);
  }
});

test("independent units leave the model invariant, while changing the withdrawal changes the Roy leader", () => {
  for (const [draw, best, a, c] of [
    [50000, "C", .5123456790123457, .5246913580246915],
    [67500, "A", .4583333333333333, .4166666666666667],
    [54000, "A / C", .5, .5],
  ]) {
    const rows = [[16,24],[12,17],[10,12],[9,11]].map(([mu,s]) =>
      measure(1350000,mu/100,s/100,draw/1350000,252,95));
    assert.equal(leaders(rows.map(r=>r.roy)),best);
    close(rows[0].roy,a);
    close(rows[2].roy,c);
    close(rows[2].loss*1350000,131466.29,.005);
  }
  assert.equal(leaders([null,undefined]),"");
  assert.equal(leaders([.5,null,.5+Number.EPSILON]),"A / C");
  assert.equal(leaders([.5,null,.5+1e-12]),"C");
  assert.equal(leaders([-.5,-.3,null]),"B");
});
