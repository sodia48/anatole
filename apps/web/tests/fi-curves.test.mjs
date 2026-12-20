import test from 'node:test';
import assert from 'node:assert/strict';
import {commonDates,fisher,matchedDifference,statistics,windowRows,mount} from '../public/fi-curves.mjs';

const a={history:[['2026-01-02',2.3],['2026-01-06',2.2]],unit:'%',frequency:'daily'};
const b={history:[['2026-01-06',2.4],['2026-01-07',2.6]],unit:'%',frequency:'daily'};

test('Sovereign differentials match opposite tenors by date, units and frequency',()=>{
  assert.deepEqual(commonDates([a,b]),['2026-01-06']);
  assert.deepEqual(matchedDifference(a,b),[['2026-01-06',-20]]);
  assert.deepEqual(matchedDifference(b,a),[['2026-01-06',20]]);
  assert.deepEqual(matchedDifference(a,{...b,frequency:'monthly'}),[]);
  assert.deepEqual(matchedDifference(a,{...b,unit:'bp'}),[]);
  assert.deepEqual(matchedDifference(a,null),[]);
});

test('Distribution is recomputed over the selected window and ignores missing levels',()=>{
  const series=[['2024-01-28',-50],['2024-02-29',-10],['2024-03-28',10],['2024-03-31',0]];
  assert.equal(windowRows(series,'1M')[0][0],'2024-02-29');
  const result=statistics(windowRows(series,'1M'));
  assert.equal(result.min,-10); assert.equal(result.max,10);
  assert.equal(result.last,0); assert.equal(result.mean,0);
  assert.equal(Math.round(result.percentile),67);
  assert.equal(statistics([['2024-03-31',null]]),null);
});

test('Illustrative real yield divides gross rates and preserves missing values',()=>{
  assert.ok(Math.abs(fisher(5,2)-(1.05/1.02-1)*100)<1e-8);
  assert.equal(fisher(0,0),0);
  assert.equal(fisher(3,null),null);
  assert.equal(fisher(3,-100),null);
});

test('The six views degrade in French and English without claiming a rate',async()=>{
  for (const lang of ['fr','en']) for(const view of ['curve','heatmap','international','real','spreads','decisions']){
    const root={};
    await mount(root,{lang,view,api:async path=>{assert.ok(path.startsWith('/fixed-income/'));return null;}});
    assert.match(root.innerHTML,lang==='fr'?/source officielle/:/official source/);
    assert.doesNotMatch(root.innerHTML,/\d+%|NaN/);
  }
});
