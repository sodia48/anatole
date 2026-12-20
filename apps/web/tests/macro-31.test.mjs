import test from 'node:test';
import assert from 'node:assert/strict';
import {commercialSpread,evaluate} from '../public/eco-markets.mjs';
import {weightedImpact} from '../public/eco-sim.mjs';

const day='2026-12-16', prev='2026-12-15';
const row={history:[[prev,3],[day,3.25],['2026-12-17',3.5]],freshness:'delayed'};
const offer={nominal_rate:4.5,status:'current',rate_type:'fixed',term_months:36,fetched_at:day+'T13:00:00Z'};

test('commercial spreads match term and observation date without future or stale data',()=>{
 const refs={'3Y':row,'5Y':row,Prime:{...row,history:[[day,5]]}};
 assert.deepEqual(commercialSpread(offer,refs),{code:'3Y',date:day,rate:3.25,bps:125});
 assert.equal(commercialSpread({...offer,rate_type:'variable'},refs).bps,-50);
 assert.equal(commercialSpread({...offer,term_months:48},refs),null);
 assert.equal(commercialSpread({...offer,status:'stale'},refs),null);
 assert.equal(commercialSpread(offer,{'3Y':{...row,freshness:'stale'}}),null);
 assert.equal(commercialSpread(offer,{'3Y':{...row,history:[['2026-12-17',3]]}}),null);
});
test('partial portfolio contributions are never scaled up to full exposure',()=>{
 assert.deepEqual(weightedImpact([{weight:25,beta:-2},{weight:75,beta:null}],1),{weight:25,points:-0.5});
 assert.equal(weightedImpact([{weight:101,beta:1}],1),null);
 assert.equal(weightedImpact([{weight:5}],1),null);
});
test('local macro signals use their source, shared dates and the territorial scale',()=>{
 const ref={history:[[prev,2],[day,3]],freshness:'delayed',unit:'%'};
 const input={rates:{Policy:ref,'2Y':ref,'10Y':row},macro:{Housing:ref,Prices:ref},
   finance:{territorial_index:[{region:'YT',year:2024,score:-0.5},{region:'YT',year:2025,score:0.25}]}};
 const read=kind=>evaluate({kind,region:'YT',dir:'above',level:0},input,day);
 for(const k of ['policy','housing','prices'])assert.equal(read(k).x,3);
 assert.equal(read('score').x,0.75);
 assert.equal(read('spread').x,25);
 ref.freshness='stale';
 for(const k of ['policy','housing','prices','spread'])assert.equal(read(k),null);
});
