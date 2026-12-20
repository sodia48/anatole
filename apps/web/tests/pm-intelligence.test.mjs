import {test} from 'node:test';
import assert from 'node:assert/strict';
import {context} from '../public/pm-ui.mjs';
import {inventory} from '../public/pm-visual.mjs';
import {intelligence} from '../public/pm-intelligence.mjs';

test('Inventory and company evidence escape proponent text and isolate project costs',()=>{
 for(const lang of ['fr','en']){
  const c=context(lang);
  const html=inventory(c,{url:'https://example.org',rows:[{name:'<img>',owner:'A & B',cost:2,region:'QC'}]});
  assert.match(html,/2 M CAD/);
  assert.match(html,/A &amp; B/);
  assert.doesNotMatch(html,/<img>/);
  const result=intelligence(c,{company:{name:'A & B',coverage:0,kind:'unknown'}},'facts','','');
  assert.doesNotMatch(result,/undefined|NaN|\/focus\//);
  assert.match(result,/A &amp; B/);
 }
});
