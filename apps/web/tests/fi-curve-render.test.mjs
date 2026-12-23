import assert from 'node:assert/strict';
import test from 'node:test';
import {mount} from '../public/fi-curves.mjs';

// Exercise the chart callbacks without a browser or a network request.
async function chart(t,lang='fr') {
  const previous=globalThis.ResizeObserver;
  globalThis.ResizeObserver=class {observe(){}};
  t.after(()=>{if(previous)globalThis.ResizeObserver=previous;else delete globalThis.ResizeObserver;});
  const first='2025-01-03',last='2025-02-04';
  const series=Object.fromEntries([
    ['1M',0,-0.125],['2Y',2.25,2.38],['3Y',2.25,null],['5Y',2.4,2.5],
    ['7Y',2.41,2.5],['10Y',2.2,2.93251],['Long',2.4,2.974],
  ].map(([id,base,n])=>[id,{id,latest:n??base,date:last,history:[[first,base],[last,n]],changes:{}}]));
  const target={clientWidth:1140,clientHeight:460,lastElementChild:{},
    getAttribute(k){return this[k];},setAttribute(k,v){this[k]=String(v);},
    getBoundingClientRect(){return {left:10};}};
  const readout={get textContent(){return this.innerHTML.replace(/<[^>]*>/g,'');}};
  const legend={};
  const plot={querySelector(k){
    if(k==='svg')return this.innerHTML?target:null;
    return k==='output'?readout:legend;
  }};
  const fields={
    '[name="reference"]':{value:first},'[data-fi="plot"]':plot,'[name="cross"]':null,
    '[data-fi="play"]':{setAttribute(){}},'[name="scrub"]':{setAttribute(){}},
  };
  const root={querySelector(k){return Object.hasOwn(fields,k)?fields[k]:fields[k]={};}};
  await mount(root,{lang,view:'curve',api:async path=>path.endsWith('/rates')?{series}:null});
  const press=key=>target.onkeydown({key,preventDefault(){}});
  return {target,readout,legend,press,shape:fields['[data-fi="shape"]'],scrub:fields['[name="scrub"]']};
}

test('A change of session preserves the selected maturity and uses the UTC calendar',async t=>{
  const {target,readout,legend,press,shape,scrub}=await chart(t);
  assert.match(legend.innerHTML,/Observation · 4 févr. 2025/);
  assert.match(legend.innerHTML,/Référence · 3 janv. 2025/);
  assert.match(target['aria-valuetext'],/Long terme.*2,974 %/);
  assert.doesNotMatch(target.innerHTML,/30 ans|undefined|NaN/);
  assert.match(shape.innerHTML,/Normale.*\+55,251 pb/);
  press('Home');
  assert.match(readout.textContent,/1 mois.*-0,125 %.*0 %/);
  press('ArrowRight');
  assert.equal(target['aria-valuenow'],'2');
  scrub.value='0';
  scrub.oninput();
  assert.match(shape.innerHTML,/Plate.*-5 pb/);
  assert.equal(target['aria-valuenow'],'2');
  assert.match(target['aria-valuetext'],/2 ans.*2,25 %/);
  assert.doesNotMatch(readout.textContent,/2,38/);
});

test('Missing tenors break the path, narrow layouts preserve all observations and pointer selection',async t=>{
  const {target,readout,press}=await chart(t,'en');
  const path=target.innerHTML.match(/<g data-ink="0"><path d="([^"]+)/)[1];
  // 1 month to 2 years skips unavailable terms. The 3-year observation is null.
  assert.equal(path.match(/M/g).length,3);
  assert.match(target.innerHTML,/class="fi-zero"/);
  assert.match(target.innerHTML,/text-anchor="start">-0\.125 %/);
  assert.match(target.innerHTML,/text-anchor="end">2\.974 %/);
  target.clientWidth=228;
  target.clientHeight=350;
  target.redraw();
  assert.match(target.innerHTML,/rotate\(-64\)/);
  assert.match(target.innerHTML,/Long term/);
  target.onpointerdown({clientX:10});
  assert.match(readout.textContent,/1 mo.*-0.125 %.*0 %/);
  press('ArrowRight');
  press('ArrowRight');
  assert.match(readout.textContent,/3 yr.*—.*2.25 %/);
  press('End');
  assert.match(readout.textContent,/Long term.*2.974 %/);
});

test('RateWatch · local thresholds, leading scenario changes and announcement confirmation', async () => {
  const {transition} = await import('../public/fi-ratewatch.mjs');
  const rule={date:'2030-03-01',index:2,level:60};
  const data={last:{date:'2030-01-01'},meeting:{date:rule.date},panel:{shares:[0,55,45],leaders:['hold']}};
  const baseline=transition(rule,data);
  assert.equal(baseline.fire,false);
  assert.equal(baseline.above,false);
  data.panel={shares:[0,45,55],leaders:['hike']};
  const changed=transition({...rule,...baseline},data);
  assert.equal(changed.fire,true);
  data.panel.shares=[0,40,60];
  const crossed=transition({...rule,...changed},data);
  assert.equal(crossed.fire,true);
  assert.equal(transition({...rule,...crossed},data).fire,false);
  data.meeting.date='2030-04-01';
  assert.equal(transition({...rule,...baseline},data).fire,false);
  data.last.date=rule.date;
  assert.equal(transition(rule,data).confirmed,true);
  assert.equal(transition(rule,data).fire,true);
});
