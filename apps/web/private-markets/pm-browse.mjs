import {escape as e,finite,select,source} from './eco-utils.mjs';
import {regions} from './eco-finance.mjs';
import {box,chip,small,icon,list,link,href,entity,company,grid,join,enums,valueLabel,markets} from './pm-ui.mjs';
import {plot,bind as tips} from './pm-visual.mjs';

export function filters({lang,t,l,opts,stage,p,view:v,more},m){
 const directory=['companies','screener'].includes(v),advanced=v==='screener';
 const {CA,...provs}=regions(lang);
 const set=(k,options,label=l(k),all=t('Tous','All'))=>select(k,label,{...all&&{'':all},...(typeof options==='string'?opts(options):options)},p[k]);
 const field=(k,label=l(k),type='search')=>`<label>${label}<input name="${k}" type="${type}" value="${e(p[k])}" maxlength="120" ${type==='number'?'min="0" step="any"':''}></label>`;
 const amount=(k,a,b)=>field(k,t(a,b)+' · CAD','number');
 const pick=(k,values,fn=x=>x)=>set(k,Object.fromEntries([...new Set([...(values||[]),p[k]])].filter(Boolean).map(x=>[x,fn(x)])));
 const search=field('q',t('Recherche','Search'));
 const deal=v==='deals',aid=v==='support',funds=deal||aid||directory,investors=v==='investors';
 const sort=directory?'activity funding incorporated name':investors?'count name':aid||deal?'date amount':'';
 const main=search+set('province',deal?{...provs,_:t('Province inconnue','Unknown province')}:provs,l('province'),CA)+pick('sector',deal?[...(m.sectors||[]),'_']:m.sectors,x=>x==='_'?t('Secteur non renseigné','Unclassified sector'):x)+
  (directory||deal||aid?set('kind',enums[directory?'kind':v]):v==='radar'?set('radar',enums.radar):'')+
  (sort?set('sort',sort,t('Trier par','Sort by'),directory?t('Pertinence','Relevance'):''):'');
 const years=Array.from({length:+m.as_of?.slice(0,4)-2015},(_,i)=>2016+i);
 const extra=(deal||investors||v==='news'?pick('period',years):'')+(deal?field('investor')+
  set('universe',{funding:t('Financements','Financing'),ma:t('Fusions et acquisitions','Mergers and acquisitions')},t('Périmètre','Scope'))+
  set('market',{all:markets(t).all,...markets(t),production:t('Production','Production')},t('Marché','Market'),false)+
  field('until',t('Jusqu’au','Through'),'date'):'')+(directory||deal?pick('stage',m.stages,stage):'')+
  (funds?set('status',enums[deal?'progress':aid?'paid':'status'])+field('since',t('Transaction depuis le','Deals since'),'date')+
  amount('min_amount','Opération min.','Min. deal')+amount('max_amount','Opération max.','Max. deal'):'')+
  (directory?field('city')+field('region')+field('subsector',t('Sous-secteur','Subsector'))+
   field('year',l('year'),'number')+amount('min_total','Total levé min.','Min. raised')+
   amount('min_valuation','Valorisation min.','Min. valuation')+field('min_investors',l('investors')+' min.','number')+
   field('investor')+set('aid',{yes:t('Oui','Yes'),no:t('Non','No')})+set('radar',enums.radar):'');
 const since=new Date(m.as_of);
 since.setUTCFullYear(since.getUTCFullYear()-2);
 const preset=advanced&&Number.isFinite(+since)?link(href(v,{province:'QC',sector:t('Intelligence artificielle','Artificial intelligence'),min_amount:'5000000.01',since:since.toISOString().slice(0,10)}),icon('Filter')+t('IA au Québec · levée > 5 M CAD · 24 mois','AI in Quebec · round > CAD 5M · 24 months')):'';
 const n=Object.keys(p).filter(k=>extra.includes('name="'+k+'"')).length;
 return `<form data-filter class="pm-card"><div class="pm-fields">${main}</div>
 <div class="pm-row"><div class="pm-actions">${link(href(v),icon('RotateCcw')+t('Effacer','Clear'))}
 ${directory&&!advanced?more('screener',p):preset}</div><button>${icon('Search')}${t('Rechercher','Search')}</button></div>
 ${extra?`<details ${advanced||n?'open':''}><summary>${icon('SlidersHorizontal')}${t('Filtres avancés','Advanced filters')}${n?' ('+n+')':''}</summary><div class="pm-fields">${extra}</div></details>`:''}</form>`;
}

export function timeline({l,t,stage,date,cash,ref,view},rows=[],show=true){
 return rows.length?'<div class="pm-line">'+list(rows,x=>{
  const value=x.transaction_value;
  const label=valueLabel(t,value?.basis);
  const stated=finite(value?.value)?cash(value.value,value.currency):'';
  const title=join([l(x.kind),e(stage(x.stage))]),money=x.kind==='production'?cash(x.participants[0]?.amount):cash(x.amount,x.currency)||(stated?stated+small(label):'')||(x.announcement_only?t('Total non précisé','No exact total'):'');
  const people=(x.participants||[]).map(y=>join([entity(y,true),x.roles?.[y.name]==='credit'?t('Prêteur','Lender'):x.roles?.[y.name]==='preferred'?t('Actions privilégiées','Preferred shares'):'',x.roles?.[y.name]==='mandate'?t('Mandat','Mandate'):'',cash(y.amount,y.currency)||t("Part non documentée","Share undocumented")]));
  const direct=show&&view==='investor'&&x.company_id;
  return `<details><summary><time>${date(x.date)}</time><span>${direct?company(x):show?e(x.company):title}${small(show?title:e(x.title))}</span>
  <span>${chip(l(x.status))}</span><b>${money}</b></summary>
  <div class="pm-event">${show&&!direct&&x.company_id?company(x):''}
  ${stated?'<p>'+join([label, cash(value.value,value.currency,false),source(value.source,t('Source du montant','Value source')),t('Hors financements','Excluded from financing')])+'</p>':''}
  ${x.funding&&!finite(x.cad)?small(x.unresolved_dollars||x.unresolved_currency?t('Devise non confirmée','Unconfirmed currency'):finite(x.amount)?t('Change indisponible','FX unavailable'):t('Montant non documenté','Undisclosed amount')):''}
  ${show&&x.title?'<p>'+e(x.title)+'</p>':''}
  ${join([e(x.country),e(x.city),e(x.province),e(x.sector),x.currency&&x.currency!=='CAD'?cash(x.cad):'',x.fx_rate?e(x.fx_rate)+' · '+date(x.fx_date):''])}
  ${x.program||x.agency?'<b>'+join([e(x.agency),e(x.program),e(x.reference)])+'</b>':''}${e(x.purpose)}
  ${people.length?'<p>'+l('investors')+' · '+people.join(', ')+'</p>':''}
  ${small(join([cash(x.kind==='production'?x.participants[0]?.amount:x.amount,x.currency,false),ref(x),...(x.other_sources||[]).map((url,i)=>source(url,'Source '+(i+2)))]))}
  ${small(join([x.joint&&t('Ensemble','Combined')+' · '+e(x.joint.members.join(' + '))+' · '+cash(x.joint.amount,x.joint.currency),x.extension&&t('Extension comprise','Extension included')+' · '+cash(x.extension,x.currency),x.initial&&t('Première clôture comprise','First closing included')+' · '+cash(x.initial,x.currency),x.secondary&&t('Secondaire exclu','Secondary excluded')+' · '+cash(x.secondary,x.currency),x.ipo_closed&&source(x.ipo_source,t('Avant le PAPE · clôture TSX ','Before IPO · TSX closing ')+date(x.ipo_closed)),x.closed_at&&t('Clôture','Closing')+' · '+date(x.closed_at),x.unresolved_currency&&t('Devise à vérifier','Currency unconfirmed'),x.former_names&&e(Object.values(x.former_names).join(', ')),x.leads?.length&&t("Chefs de file","Leads")+" · "+e(x.leads.join(", ")),x.announcement_date&&t("Annonce","Announcement")+" · "+date(x.announcement_date),x.parent&&e(x.parent),x.also_support&&t('Même engagement dans les aides publiques','Same commitment in public support'),x.subordinated&&t('Dette subordonnée','Subordinated debt'),x.stake==='majority'?t('Majoritaire','Majority'):x.stake&&t('Minoritaire','Minority'),x.convertible&&t('Débentures convertibles','Convertible debentures'),x.exit_source&&source(x.exit_source,t('Sortie de ','Exit by ')+e(x.seller)),x.fund_manager&&e(x.fund_manager),x.follow_on&&t('Suivi','Follow-on')]))}</div></details>`;
 })+'</div>':'';
}

function directory({l,t,cash,date,fmt,more},xs,inv){
 return inv?grid([l('investor'),l('count'),l('sector'),l('region'),t('Bénéficiaires','Recipients'),t('Montants connus','Known amounts'),'<span tabindex="0" title="'+t('Uniquement les apports individuels documentés et convertibles en CAD','Only documented individual amounts convertible to CAD')+'">'+t('Capital attribué documenté','Documented capital')+' ⓘ</span>',t('Période','Period'),t('Vérifié le','Checked')],xs.map(x=>[entity(x,true),finite(x.count)?fmt(x.count):'',e(x.sectors?.join(', ')),e(x.regions?.join(', ')),fmt(x.beneficiaries),x.known+'/'+x.count,cash(x.amount)||(x.known?t('Conversion indisponible','FX unavailable'):t('Non documenté','Undocumented')),join([date(x.first),date(x.last)]),date(x.verified)])):
 grid([l('company'),l('kind'),l('region'),l('funding'),l('investors'),l('activity'),l('incorporated'),l('compare')],xs.map(x=>[
 entity(x)+small(join([e(x.sector),e(x.subsector),x.enriched===0?t('Registre seul','Registry only'):''])),chip(l(x.kind))+small(x.status!=='unknown'&&l(x.status)),join([e(x.country),e(x.city),e(x.province)]),cash(x.amount),
 x.investor_count>0?fmt(x.investor_count):'',date(x.last_activity),x.date_basis==='anniversary'?'':date(x.incorporated)||e(x.incorporation_year),more('compare',{ids:x.id})
 ]));
}

export async function render(c,d,panel){
 const {t,view:v,p,lang,l,more,cash,fmt,date,empty,src,ref}=c;
 const {items:xs=[],total}=d;
 const inv=v==='investors',dir=['companies','screener'].includes(v);
 let extra='',body='',action='';
 if(dir||inv){
  body=panel||directory(c,xs,inv);
  const f=d.fiscal;
  if(inv&&f)extra=box('Invest Nova Scotia · Nova Scotia First Fund',
   '<details><summary>'+t('Portefeuille par exercice · hors décompte des opérations','Fiscal portfolio · excluded from deal counts')+'</summary>'+
   small(t('Montants investis par exercice, sans date de transaction.','Amounts invested by fiscal year, transaction dates unavailable.'))+
   list(f.years,y=>'<details><summary>'+e(y.year)+' · '+fmt(y.items.length)+' '+t('lignes','entries')+' · '+cash(y.total,'CAD',false)+'</summary>'+
   list(y.items,([name,amount])=>'<p>'+e(name)+' · '+cash(amount,'CAD',false)+'</p>')+'</details>')+
   small(join([source(f.url,'Invest Nova Scotia'),date(f.retrieved),source(f.license,'Contains information licensed under the Open Government Licence – Nova Scotia')]))+'</details>');
  if(panel)return panel+extra;
  action=more(inv?'network':'compare');
  if(v==='screener'){
   const csv='/api/anatole/api/v1/private-markets/companies.csv?'+e(new URLSearchParams({...p,lang,page:1,limit:5000}));
   action=`<a download="anatole-companies.csv" href="${csv}">${icon('Download')}CSV</a>`+action;
   extra=small(t('Export limité aux 5 000 premiers résultats redistribuables.','Export covers up to 5,000 redistributable results.'))+'<div data-save></div>';
  }
 }else if(v==='news'){
  extra=small(t('Synthèse des financements sur 1, 7 et 30 jours.','Financing summary over 1, 7 and 30 days.'))+'<div class="pm-kpis">'+list(d.digest,x=>`<div class="pm-card"><div>${icon('Newspaper')}${l(x.period)}</div><strong>${fmt(x.count)}</strong>${small(join([cash(x.amount),e(x.sector)]))}</div>`)+'</div>';
  body=list(xs,x=>`<article><time>${date(x.date)}</time><div><b>${e(x.title)||l(x.kind)}</b>${small(join([x.company_id&&company(x),cash(x.amount,x.currency),e(x.province),e(x.sector),ref(x)]))}</div></article>`);
 }else if(v==='radar'){
  extra=small(t('Les signaux publics décrivent des événements passés. Ils ne prédisent pas une introduction.','Public signals describe past events. They do not predict an IPO.'));
  action=link('/ipo',t('Introductions','IPOs')+' ↗');
  body=list(xs,x=>`<article><div>${entity(x)}${small(join([e(x.province),e(x.sector)]))}</div><div>${chip(l(x.radar))}
   ${list(x.signals,y=>small(join([date(y.date),l(y.kind),e(y.title),src(y)])))}
   ${['confirmed','completed'].includes(x.radar)?link('/ipo','IPO ↗'):''}</div></article>`);
 }else{
  if(v==='support'){
   const rank=(title,rows)=>box(title,grid([l('name'),l('amount'),l('count')],(rows||[]).map(x=>[x.id?entity(x):e(x.name),cash(x.amount),fmt(x.count)])));
   extra=small(t('Les montants engagés peuvent différer des versements effectifs.','Commitments can differ from actual payments.'))+
   '<div class="pm-grid">'+rank(t('Principaux bénéficiaires','Leading recipients'),d.ranking)+rank(t('Projets','Projects'),d.projects)+'</div>';
  }else extra=plot(c,d.history);
  body=timeline(c,xs);
 }
 return extra+box(l(v)+' · '+fmt(total),`<div class="pm-results">${body||empty}</div>${pager(c,d)}`,`<div class="pm-actions">${action}</div>`);
}

export function bind(root,c){
 tips(root,c);
 const save=root.querySelector('[data-save]');
 if(save)import('./pm-watch.mjs').then(m=>m.saving(save,c));
 const table=root.querySelector('.pm-results table');
 if(!table)return;
 const columns=[...table.rows[0].cells].map(x=>x.textContent);
 const menu=document.createElement('details');
 menu.innerHTML='<summary>'+icon('Columns3')+c.t('Colonnes','Columns')+'</summary><div class="pm-actions">'+list(columns.slice(1),(key,i)=>`<label><input checked type="checkbox" value="${i+1}">${e(key)}</label>`)+'</div>';
 menu.onchange=ev=>{for(const row of table.rows)row.cells[ev.target.value].hidden=!ev.target.checked};
 table.parentElement.before(menu);
 for(const row of table.tBodies[0].rows)for(const cell of row.cells)cell.dataset.label=columns[cell.cellIndex];
}

export function pager({p,view,t,fmt},{page,total,limit}){
 const url=n=>view==='investor'?'?'+e(new URLSearchParams({...p,page:n})):href(view,{...p,page:n});
 return total>limit?'<div class="pm-row">'+join([page>1&&link(url(page-1),'← '+t('Précédent','Previous')),fmt(page)+' / '+fmt(Math.ceil(total/limit)),page*limit<total&&link(url(page+1),t('Suivant','Next')+' →')])+'</div>':'';
}
