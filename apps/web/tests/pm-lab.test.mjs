import test from 'node:test';
import assert from 'node:assert/strict';
import {context,enums,entity} from '../public/pm-ui.mjs';
import {params,retryDelay} from '../public/pm-lab.mjs';
import {filters,render as browse,timeline} from '../public/pm-browse.mjs';
import {render as profile} from '../public/pm-profile.mjs';
import {map,network,plot,render as visual} from '../public/pm-visual.mjs';
import {send,render as account} from '../public/pm-watch.mjs';
import {mount as finance} from '../public/eco-finance.mjs';

const meta={as_of:'2026-09-30',start:'2026-01-01',end:'2026-09-30',updated_at:'2026-09-30',stages:['seed','B'],sectors:['AI'],companies:12};
const c=(view,lang='fr',p={})=>({...context(lang),view,p});
const ns={id:'ca-a',name:'A & B',sector:'AI',kind:'unknown',source_name:'Original',source_url:'https://example.org',quality:'declared'};
const vc={id:'inv-1',name:'Alpha',kind:'investor'};
const round={company_id:ns.id,company:ns.name,date:'2025-03-12',amount:5234000,currency:'USD',cad:7112000,kind:'equity',stage:'B',status:'announced',participants:[vc],source_url:ns.source_url};

test('Startup retries respect seconds and HTTP dates with bounded fallback delays',()=>{
 assert.equal(retryDelay('7'),7000);
 assert.equal(retryDelay(null),5000);
 assert.equal(retryDelay('0'),1000);
 assert.equal(retryDelay('bad'),5000);
 const until=new Date(Date.now()+20000).toUTCString();
 assert.ok(retryDelay(until)>15000);
});

test('Filters are bounded, shareable, allowlisted and preserve search terms',()=>{
 const p=params('?view=companies&sector=AI&province=QC&sort=activity&page=2&account=someone&q=A%26B&year='+'a'.repeat(141));
 assert.deepEqual(p,{sector:'AI',province:'QC',sort:'activity',page:'2',q:'A&B'});
 for(const lang of ['fr','en']){
  const form=filters(c('screener',lang,p),meta);
  for(const key of ['q','kind','city','sector','subsector','province','stage','year','min_total','min_amount','min_valuation','min_investors','investor','aid','since','radar','sort']){
   assert.ok(form.includes('name="'+key+'"'),key);
  }
  assert.match(form,/value="QC" selected/);
  assert.match(form,/min_amount=5000000.01&amp;since=2024-09-30/);
  assert.match(form,/A&amp;B/);
 }
});

test('Dates use UTC and unavailable amounts are neither priced nor silently set to zero',()=>{
 for(const lang of ['fr','en']){
  const {date,cash,l}=c('overview',lang);
  assert.equal(date('2026-09-30'),date('2026-09-30T00:00:00Z'));
  assert.equal(date('bad'),'');
  assert.equal(cash(null),'');
  assert.equal(cash(Number.NaN),'');
  assert.match(cash(0),/^0 CAD$/);
  assert.match(cash(5200000,'USD'),/USD$/);
  for(const values of Object.values(enums))for(const key of values.split(' ')){
   assert.ok(l(key),key);
  }
 }
});

test('Unknown corporate status, anniversary dates and zero known investors do not imply private ownership',async()=>{
 const x={...ns,incorporated:'2018-04-01',date_basis:'anniversary',investor_count:0,enriched:0};
 const html=profile(c('company'),{company:x});
 assert.match(html,/Date au registre/);
 assert.match(html,/À confirmer/);
 assert.doesNotMatch(html,/Privée|Valorisation|<table|<dd>0|N\/D|undefined/);
 const result=await browse(c('companies','en'),{items:[x],total:1,page:1,limit:10});
 assert.match(result,/Registry only/);
 assert.doesNotMatch(result,/<td>0<\/td>|<th[^>]*>Investors/);
});

test('A deal total stays separate from investor attribution even for a single participant',()=>{
 const x=profile(c('investor','en'),{investor:vc,companies:[ns],events:[round]});
 assert.match(x,/5.23M USD/);
 assert.match(x,/Documented capital<\/dt><dd>Unavailable/);
 assert.match(x,/Share undocumented/);
 const y=profile(c('investor','en'),{investor:{...vc,amount:20000},events:[round]});
 assert.match(y,/Documented capital<\/dt><dd>20K CAD/);
 assert.match(y,/\/marches-prives\/investisseur\/inv-1/);
 assert.match(y,/Series B/);
});

test('Valuation and market cap have distinct dated rows and active links',()=>{
 const html=profile(c('compare','en'),{items:[
  {...ns,valuation:12000000,valuation_currency:'USD',valuation_date:'2021-03-14'},
  {id:'ca-b',name:'Beta',kind:'listed',market_cap:3000000,market_date:'2026-01-08'}]});
 assert.match(html,/Historical valuation.*12M USD.*2021/);
 assert.match(html,/Market capitalization.*3M CAD.*2026/);
 assert.match(html,/<th scope="col"><a /);
 assert.doesNotMatch(html,/&lt;a |Revenue|— CAD/);
});

test('Unsafe external URLs, query strings, names and descriptions are escaped or discarded',()=>{
 const name='"><script>alert(1)</script>';
 const x={...ns,id:name,name,description:name,source_url:'javascript:alert(1)'};
 for(const s of [entity(x),profile(c('company'),{company:x}),timeline(c('deals'),[{...round,title:name}]),filters(c('screener','en',{q:name}),meta)]){
  assert.doesNotMatch(s,/<script>|href="javascript:/);
  assert.match(s,/&lt;script&gt;/);
 }
});

test('Overview omits missing prices, with accessible monthly deal counts instead',async()=>{
 const ctx=c('overview','fr',{period:'YTD'});
 assert.equal(plot(ctx,[{date:'2025-01',amount:null}]),'');
 const result=await visual(ctx,{meta,count:2,amount:null,history:[{date:'2025-01',amount:null,count:2}]});
 assert.match(result,/aria-label="2025-01/);
 assert.doesNotMatch(result,/0 CAD|Infinity|NaN|undefined/);
 assert.match(result,/period=1Y/);
 const none=await visual(ctx,{meta,history:[]});
 assert.match(none,/Aucune donnée/);
 assert.doesNotMatch(none,/class="pm-bars"/);
});

test('Network only draws documented, resolvable edges and respects the selected node',()=>{
 const data={nodes:[ns,vc,{id:'ca-b',name:'Beta'}],edges:[
  {source:vc.id,target:ns.id,count:2},{source:vc.id,target:'ca-b',count:1},{source:vc.id,target:'absent',count:10}]};
 const all=network(c('network'),data),one=network(c('network'),data,ns.id);
 assert.equal((all.match(/<path /g)||[]).length,2);
 assert.equal((one.match(/<path /g)||[]).length,1);
 assert.match(one,/aria-pressed="true"/);
 assert.doesNotMatch(all,/absent/);
});

test('All 13 provinces and territories remain navigable with no artificial ranking',async()=>{
 for(const lang of ['fr','en']){
  const ctx=c('map',lang,{province:'QC'});
  const provinces={meta,regions:[{name:'QC',amount:2500000,companies:7,municipalities:[{name:'Laval',region:'Laval',count:1,amount:120000}]}]};
  const geo={height:900,paths:{QC:'M1 1'}};
  const result=await map(ctx,provinces,geo);
  assert.equal((result.match(/<path /g)||[]).length,13);
  assert.match(result,/province=QC&amp;city=Laval/);
  assert.match(result,/province=NT/);
  assert.doesNotMatch(result,/\b0 CAD|\bRank\b|\bRang\b/);
  const root={querySelector:()=>null};
  await finance(root,{...ctx,params:new URLSearchParams('layer=private&region=QC&period=3M&sector=AI'),api:async path=>{
   if(path==='/canada/boundaries')return geo;
   assert.ok(path.startsWith('/private-markets/map?'));
   assert.match(path,/period=3M&sector=AI/);
   return provinces;
  }});
  assert.match(root.innerHTML,/geo pm-geo/);
  assert.match(root.innerHTML,/\/marches-prives\?view=map/);
  assert.match(root.innerHTML,lang==='en'?/Public finances/:/Finances publiques/);
 }
});

test('Canada map has a safe return path even when the private layer is unavailable',async()=>{
 const root={};
 await finance(root,{...c('map','en'),params:new URLSearchParams('layer=private'),api:async()=>null});
 assert.match(root.innerHTML,/Private markets unavailable/);
 assert.match(root.innerHTML,/\/canada\/observatoire\?view=map/);
});

test('Only authenticated account requests are sent and no personal data is cached',async t=>{
 const requests=[];
 t.mock.method(globalThis,'fetch',async (url,init)=>{
  requests.push({url,init});
  return {ok:true,json:async()=>({favorites:[],alerts:[],searches:[],history:[]})};
 });
 assert.match(await account(c('watch','en')),/Sign in/);
 await assert.rejects(send(''));
 assert.equal(requests.length,0);
 const body={action:'favorite',target_id:'ca-a'};
 await send('alice',body);
 await send('bob');
 assert.equal(requests[0].url,'/api/notifications/private-markets');
 assert.equal(requests[0].init.headers['X-Anatole-Account'],'alice');
 assert.deepEqual(JSON.parse(requests[0].init.body),body);
 assert.equal(requests[1].init.headers['X-Anatole-Account'],'bob');
 assert.equal(requests[1].init.cache,'no-store');
 assert.equal(requests[1].init.method,'GET');
});

test('Fiscal amounts have no artificial date or round, even without investor matches',async()=>{
 const fiscal={url:'https://example.org',license:'https://example.org/license',retrieved:'2026-12-20',
  years:[{year:'2022-2023',total:208,items:[['A < B',208]]}]};
 const html=await browse(c('investors','en'),{items:[],page:1,limit:20,total:0,fiscal});
 assert.match(html,/2022-2023/);
 assert.match(html,/208 CAD/);
 assert.match(html,/A &lt; B/);
 assert.match(html,/excluded from deal counts/);
 assert.doesNotMatch(html,/2023-03-31|2023-12-31/);
});

test('Seller disclosure is separate from co-investors and links to the company',()=>{
 const exits=[{company_id:'qc-123',name:'Company',source_url:'https://example.org/exit',published_at:'2025-07-01'}];
 const html=profile(c('investor','en'),{investor:{...vc,exits},events:[],partners:[]});
 assert.match(html,/Documented exits/);
 assert.match(html,/entreprise\/qc-123/);
 assert.match(html,/example.org\/exit/);
 assert.doesNotMatch(html,/Co-investors/);
});
