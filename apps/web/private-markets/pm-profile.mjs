import {intelligence,bindPanels} from './pm-intelligence.mjs';
import {escape as e,finite,source,select} from './eco-utils.mjs';
import {box,chip,small,icon,list,link,href,entity,grid,join,facts,enums} from './pm-ui.mjs';
import {timeline} from './pm-browse.mjs';

function method({t,l,fmt,date},d){
 const m=d.meta;
 const totals=['companies','private','enriched','investors','deals','support','radar'].map(k=>[k==='enriched'?t('Fiches enrichies','Enriched profiles'):l(k),finite(m[k])?fmt(m[k]):'']);
 const stages=d.stages||[];
 const sources=list(d.sources,x=>`<article><div>${source(x.url,x.name)}${small(join([e(x.license),date(x.updated_at),l(x.frequency)]))}</div><div>${chip(l(x.status))}${small(e(x.coverage))}</div></article>`);
 return box(t('Couverture observée','Observed coverage'),facts(totals)+list(d.notes,x=>'<p>'+e(x)+'</p>')+
 list(d.runs||[],r=>small(join([date(r.at),t('Contrôle SEC et change','SEC and FX check'),r.status==='ok'?t('Réussi','Successful'):r.status==='failed'?t('Échec, données conservées','Failed, prior data retained'):t('Couverture partielle','Partial coverage')]))))+
 box(l('radar'),facts(enums.radar.split(' ').map((k,i)=>[l(k),e(stages[i])])))+
 box(t('Sources et licences','Sources and licences'),sources+list(d.attributions,x=>small(source(x.url,x.text))));
}

function metrics({l,t,fmt,cash,date,ref}){
 const dated=(x,k,prefix)=>x[k]==null?'':cash(x[k],x[prefix+'_currency'])+small(date(x[prefix+'_date'])||t('Date inconnue','Undated'));
 return [
 [l('kind'),x=>join([l(x.kind),e(x.ticker),x.status_url||x.listing_source_url?source(x.status_url||x.listing_source_url,'Source'):''])],
 [l('sector'),x=>join([e(x.sector),e(x.subsector)])],
 [l('region'),x=>join([e(x.city),e(x.region),e(x.province)])],
 [l('funding'),x=>cash(x.amount)],
 [t('Valorisation historique','Historical valuation'),x=>dated(x,'valuation','valuation')],
 [t('Capitalisation boursière','Market capitalization'),x=>dated(x,'market_cap','market')],
 [t('Revenus publiés','Reported revenue'),x=>cash(x.revenue,x.revenue_currency)],
 [t('Effectifs','Employees'),x=>finite(x.employees)?fmt(x.employees):''],
 [t('Croissance','Growth'),x=>finite(x.growth)?fmt(x.growth)+' %':''],
 [l('support'),x=>cash(x.aid)],
 [l('activity'),x=>date(x.last_activity)],
 [l('radar'),x=>l(x.radar)],
 [l('investors'),x=>x.investors?.map(y=>entity(y,true)).join(', ')||(x.investor_count>0?fmt(x.investor_count):'')],
 ['Source',ref]];
}

function compare(c,{items:xs=[]}){
 const {t,l,more}=c;
 const title=t('Comparer de deux à cinq entreprises','Compare two to five companies');
 const summary=t('Une valorisation privée reste liée à sa date. La capitalisation boursière reflète un cours de marché.','Private valuations are historical. Market capitalization reflects a traded price.');
 const search=xs.length<5?`<label>${icon('Search')}${t('Ajouter une entreprise','Add a company')}<input data-find type="search" maxlength="100"></label><div class="pm-actions" data-options aria-live="polite"></div>`:'';
 const heads=[l('company'),...xs.map(x=>entity(x)+' '+link(href('compare',{ids:xs.filter(y=>x!==y).map(y=>y.id).join(',')}),icon('Minus')+t('Retirer','Remove'),'pm-remove'))];
 const rows=metrics(c).map(([key,fn])=>[key,...xs.map(fn)]).filter(([, ...values])=>values.some(Boolean));
 return box(title,search+small(summary+' '+more('method'))+(xs.length?grid(heads,rows):''),more('companies'));
}

function lookup(root,{t,l,lang,empty},d){
 const input=root.querySelector('[data-find]'),options=root.querySelector('[data-options]');
 if(!input)return;
 const selected=(d.items||[]).map(x=>x.id);
 let timeout,request;
 function search(){
  clearTimeout(timeout);
  request?.abort();
  request=new AbortController();
  const {signal}=request;
  options.textContent=t('Recherche…','Searching…');
  timeout=setTimeout(async()=>{
   try{
    const args=new URLSearchParams({lang,q:input.value,limit:10,sort:'funding'});
    const data=await fetch('/api/anatole/api/v1/private-markets/companies?'+args,{signal}).then(r=>r.json());
    if(signal.aborted)return;
    options.innerHTML=list(data.items.filter(x=>!selected.includes(x.id)).slice(0,6),x=>link(href('compare',{ids:[...selected,x.id].join(',')}),icon('Plus')+join([e(x.name),l(x.kind)])))||empty;
   }catch{if(!signal.aborted)options.textContent=t('Recherche indisponible','Search unavailable')}
  },270);
 }
 input.oninput=search;
 if(selected.length)input.onfocus=search;
 else search();
}

export function render(c,d){
 const {view,t,l,cash,fmt,date,ref,more}=c;
 if(view==='method')return method(c,d);
 if(view==='compare')return compare(c,d);
 const inv=view==='investor',x=inv?d.investor:d.company;
 const breakdown=k=>x[k+'_counts']?.map(y=>e(y.name)+' × '+fmt(y.count)).join(', ')||e(x[k]?.join(', '));
 const rows=inv?[
  [l('count'),finite(x.count)?fmt(x.count):''],[l('sector'),breakdown('sectors')],[l('region'),breakdown('regions')],
  [t('Entreprises distinctes','Distinct companies'),fmt(x.beneficiaries)],
  [t('Montants connus','Known amounts'),x.known+'/'+x.count],
  [t('Capital attribué documenté','Documented capital'),cash(x.amount)||(x.known?t('Conversion indisponible','FX unavailable'):t('Non disponible','Unavailable'))],
  [t('Montants en CAD','Amounts in CAD'),fmt(x.converted)],
  [t('Médiane · 3 montants minimum','Median · 3 amounts minimum'),cash(x.median)],
  [t('Période','Period'),join([date(x.first),date(x.last)])],
  [t('Vérifié le','Checked'),date(x.verified)],
  [l('stage'),join((x.stages||[]).map(y=>e(c.stage(y.stage))+' × '+y.count))],
  [t('Par année','By year'),join((x.years||[]).map(y=>e(y.year)+' × '+y.count))],['Source',ref(x)]
 ]:[...metrics(c).map(([label,fn])=>[label,fn(x)]),
 [l('status'),x.status!=='unknown'&&l(x.status)],
 [t('Numéro au registre','Registry number'),e(x.registry_number)],
 [x.date_basis==='anniversary'?t('Date au registre','Registry date'):l('incorporated'),date(x.incorporated)||e(x.incorporation_year)],
 [t('Autres dénominations','Other names'),e(x.aliases?.join(', '))],[t('Fondateurs et direction','Founders and leaders'),join([e(x.leaders?.join(', ')),x.profile_url?source(x.profile_url,t('Biographie','Profile')):''])]];
 const introduce=inv?t('Profil de l’investisseur','Investor profile'):t('Profil de l’entreprise','Company profile');
 const activity=d.events||[];
 const filters=activity.length>1?select('event',l('kind'),{'':t('Tous','All'),...Object.fromEntries(activity.map(y=>[y.kind,l(y.kind)]))}):'';
 const summary=(inv?small(t('Seules les parts individuelles documentées et convertibles figurent dans le capital. La chronologie indique les montants globaux, sauf les engagements de production qui sont distincts du capital social.','Capital includes only documented, convertible individual amounts. The timeline shows deal sizes except for production commitments, which are not corporate equity.')):'')+(x.description?'<p>'+e(x.description)+'</p>':'')+facts(rows)+(!activity.length?small(t('Historique des opérations non documenté.','Deal history not documented.')):'');
 const entities=(xs,isInvestor)=>list(xs,y=>`<article>${entity(y,isInvestor)}${small(join([e(y.sector),e(y.province),y.count>0?fmt(y.count)+' '+l('count'):'']))}</article>`);
 const paging=inv&&x.count>d.limit?'<div class="pm-row">'+join([d.page>1&&link('?page='+(d.page-1),'← '+t('Précédent','Previous')),d.page+' / '+Math.ceil(x.count/d.limit),d.page*d.limit<x.count&&link('?page='+(d.page+1),t('Suivant','Next')+' →')])+'</div>':'';
 const pairs=inv?(x.exits?.length?box(t('Sorties documentées','Documented exits'),list(x.exits,y=>'<article>'+entity({id:y.company_id,name:y.name})+small(source(y.source_url,t('Publication du ','Published ')+date(y.published_at)))+'</article>')):'')+box(t('Entreprises de cette page','Companies on this page'),entities(d.companies,false))+box(t('Co-investisseurs','Co-investors'),entities(d.partners,true)):
 box(l('investors'),entities(d.investors,true))+box(t('Entreprises similaires','Similar companies'),entities(d.similar,false));
 if(!inv&&x.coverage!=null){
  const history='<div data-events>'+box(t('Chronologie','Timeline'),timeline(c,activity,inv)+paging,filters)+box(l('support'),timeline(c,d.support,false))+'</div>';
  return intelligence(c,d,summary+'<div data-follow></div>'+more('compare',{ids:x.id}),history,pairs);
 }
 return box(introduce,summary+'<div data-follow></div>',inv?more('network',{investor:x.id}):more('compare',{ids:x.id}))+
 `<div class="pm-wide"><div data-events>${box(t('Chronologie','Timeline'),timeline(c,activity,inv)+paging,filters)}${box(l('support'),timeline(c,d.support,false))}</div><div>${pairs}</div></div>`;
}

export function bind(root,c,d){
 bindPanels(root,c,d);
 if(c.view==='compare')lookup(root,c,d);
 const watch=root.querySelector('[data-follow]');
 if(watch)import('./pm-watch.mjs').then(m=>m.follow(watch,{...c,id:(d.company||d.investor).id}));
 const picker=root.querySelector('[name=event]');
 if(picker)picker.onchange=()=>root.querySelectorAll('[data-events] .pm-card:first-child details').forEach((row,i)=>row.hidden=Boolean(picker.value&&d.events[i].kind!==picker.value));
}
