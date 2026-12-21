import {test} from 'node:test';
import assert from 'node:assert/strict';
import {render} from '../public/pm-investors.mjs';
import {context} from '../private-markets/pm-ui.mjs';
import {escape} from '../private-markets/eco-utils.mjs';

const meta={earliest:'2018-01-01',updated_at:'2026-01-01',start:'2018-01-01',end:'2026-01-01',sectors:['AI'],stages:['A']};
const investor={name:'Sample & Co',id:'test',scope:'entity',members:[{id:'test',name:'Sample & Co'}],
 count:1,available:1,beneficiaries:1,known:0,converted:0,years:[{year:'2018',count:1}],
 quarters:[{year:'2018',quarter:2,count:1}],regions_counts:[{name:'ON',count:1}],sectors_counts:[],
 categories:[{name:'equity',count:1}],stages:[],exits:[]};
const events=[{company_id:'issuer',company:'A < B',date:'2018-04-04',amount:4000000,currency:'CAD',
 kind:'equity',province:'ON',beneficiary_country:'CA',status:'announced',
 participants:[{id:'test',name:'Sample & Co',selected:true}],source_url:'https://example.org/doc'}];
const data={investor,meta,events,partners:[],page:1,limit:20};
const c=(lang,p={})=>({...context(lang),e:escape,p});
test('Investor drilldowns, monetary coverage and original disclosure',()=>{
 const html=render(c('fr',{period:'2018',market:'canada'}),data);
 assert.match(html,/Aucune part chiffrée/);
 assert.match(html,/4[\s\u00a0]000[\s\u00a0]000 CAD/);
 assert.match(html,/period=2018&amp;market=canada&amp;quarter=2/);
 assert.match(html,/T4/);
 assert.match(html,/href="https:\/\/example.org\/doc"/);
 assert.match(html,/A &lt; B/);
 assert.match(html,/aria-sort="descending"/);
 assert.match(html,/sector=_/);
 const en=render(c('en'),{...data,investor:{...investor,known:1},events:[{...events[0],source_url:'javascript:alert(1)'}]});
 assert.doesNotMatch(en,/javascript:|undefined|NaN/);
 assert.match(en,/FX unavailable/);
});
test('Directory preserves recipient context without inventing an origin',()=>{
 const html=render(c('en',{province:'ON',q:'"><script>',origin:'unknown'}),{
  meta,items:[investor],origins:[{area:'unknown',investors:1,deals:1,priced:0}],countries:['CA'],total:1,limit:20,page:1});
 assert.match(html,/Unknown origin/);
 assert.match(html,/investisseur\/test\?province=ON/);
 assert.match(html,/partner=test/);
 assert.doesNotMatch(html,/<script>|NaN|undefined/);
});
