import {test} from 'node:test';
import assert from 'node:assert/strict';
import {context} from '../public/pm-ui.mjs';
import {filters,pager} from '../public/pm-browse.mjs';

test('Calendar year is independent of incorporation, including pagination',()=>{
 for(const lang of ['en','fr']){
  const c={...context(lang),p:{period:'2017'},view:'deals'};
  const form=filters(c,{as_of:'2026-12-20'});
  assert.match(form,/value="2017" selected/);
  assert.match(form,/value="2016"/);
  assert.doesNotMatch(form,/name="year"/);
  assert.match(pager({...c,view:'investor'},{page:1,total:35,limit:20}),/period=2017&amp;page=2/);
 }
});
