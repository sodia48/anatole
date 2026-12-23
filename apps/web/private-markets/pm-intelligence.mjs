import {escape as e,source,finite} from './eco-utils.mjs';
import {box,chip,small,list,link,href,entity,grid,join,facts} from './pm-ui.mjs';

export function intelligence(c,d,summary,history,pairs){
 const {company:x,events=[],industry:s={},support=[]}=d;
 const {t,l,fmt,date,cash}=c;
 const money=(n,u)=>cash(n,u,false);
 const panels=[];
 function tab(title,body){
  if(body)panels.push([title,body]);
 }
 const proof=(url,txt='Source')=>url?source(url,txt):'';
 const regional=r=>r?link('/canada/observatoire?view=province&region='+encodeURIComponent(r),e(r)):'';
 const title=t('Comprendre cette entreprise','Understand this company');
 const listing=x.kind==='listed'&&x.ticker&&x.exchange!=='OTC'?'/focus/'+encodeURIComponent(x.ticker+({TSX:'.TO',TSXV:'.V'}[x.exchange]||'')):'';
 const nav=join([x.exchange?chip(join([e(x.exchange),e(x.ticker)])):'',e(x.secondary),proof(x.website,t('Site officiel','Official site')),listing&&link(listing,'Focus'),listing&&link(listing+'?view=financials',t('Fondamentaux','Financials')),x.radar==='completed'&&link('/ipo','IPO'),regional(x.province)]);
 const sector=x.sector&&link(href('companies',{sector:x.sector}),e(x.sector));
 const code=join([sector,e(x.subsector),x.family&&t('Famille SCIAN indicative ','Indicative NAICS family ')+e(x.family),x.sic&&'SIC '+e(x.sic),proof(x.sic_source,'SEC')]);
 const intro='<div class="pm-hero"><b>'+e(x.name.split(/\s+/).slice(0,2).map(k=>k[0]).join('').toUpperCase())+'</b><div><strong>'+e(x.name)+'</strong><p>'+nav+'</p>'+code+'</div></div>';
 const score=small(t('Champs documentés sur 8','Documented fields out of 8')+' · '+x.coverage+' · '+t('secteur, description, site, direction, financement, projets, liens, ville','industry, description, site, leadership, funding, projects, links, city'));
 tab(t('Vue d’ensemble','Overview'),box(title,summary+facts([[t('Fondation','Founded'),x.founded&&join([e(x.founded),proof(x.governance)])],[t('Effectif mondial estimé','Approximate global headcount'),x.employees&&join([fmt(x.employees),date(x.employees_at),proof(x.source_url)])]])+score+proof(x.evidence||x.website)));
 const documents=new Set([x.source_url,x.evidence,x.governance,x.identity,x.status_url,x.listing_source_url]);
 const groups={},byYear={},byInvestor={},relations=[...(x.links||[])];
 const add=(o,k,v)=>{if(finite(v))o[k]=(o[k]||0)+v};
 for(const y of events){
  documents.add(y.source_url);
  if(y.funding){
   add(byYear,y.date.slice(0,4),y.cad);
   add(groups,l(y.kind)+' · '+l(y.status),y.cad);
  }
  for(const i of y.participants||[]){
   if(y.funding)add(byInvestor,i.name,i.cad);
   relations.push([i.id,i.name,l(y.kind),l(y.kind),y.source_url,y.date,true]);
  }
 }
 for(const y of support){
  documents.add(y.source_url);
  if(y.agency)relations.push([null,y.agency,l(y.kind),l(y.kind),y.source_url,y.date]);
 }
 function bars(label,rows=[]){
  const max=Math.max(...rows.map(r=>r.amount));
  return max>0?box(label,list(rows,r=>'<div class="pm-bar"><span>'+e(r.label)+'</span><meter min="0" max="'+max+'" value="'+r.amount+'"></meter><b>'+money(r.amount)+'</b></div>')):'';
 }
 const entries=o=>Object.entries(o).map(([label,amount])=>({label,amount}));
 let sum=0;
 const annual=entries(byYear);
 const scope=list(events.filter(y=>y.placement),y=>{
  const p=y.placement;
  documents.add(p.filing);
  return box(date(y.date)+' · '+t('Placement global','Global placement'),facts([
    [t('Clôture annoncée','Reported close'),join([money(y.amount),date(y.published_at),proof(y.source_url)])],
    [t('Unités × prix','Units × price'),fmt(p.units)+' × '+money(p.price)],
    [t('Inclus · ventes déclarées aux États-Unis','Included · reported US sales'),join([money(p.sold,'USD'),money(p.sold_cad),proof(p.filing,'Form D'),date(p.filed)])],
    [t('Change indicatif','Indicative FX'),join([e(p.fx_rate),date(p.fx_date)])],
    [t('Bons · prix d’exercice','Warrants · exercise price'),money(p.strike)],
    [t('Solde potentiel SEC · exclu','Potential SEC balance · excluded'),money(p.remaining,'USD')+small(p.note&&(t('Divergence dans la note SEC ','SEC note discrepancy ')+money(p.note,'USD')))]
  ])+small(t('Rapprochement selon les dates et les conditions des bons. Les ventes américaines ne sont pas ajoutées au placement.','Matched by dates and warrant terms. US sales are not added to the placement.')));
 });
 tab(t('Activités','Activities'),x.activities?box(code,e(x.activities[+ (c.lang==='en')])+small(proof(x.evidence||x.website))):'');
 tab(l('funding'),scope+bars(t('Flux recensés par année','Recorded flows by year'),annual)+bars(t('Cumul recensé · hors aides','Recorded cumulative · excluding support'),annual.map(r=>({...r,amount:sum+=r.amount})))+bars(t('Instrument et statut','Instrument and status'),entries(groups))+bars(t('Montants attribués','Attributed amounts'),entries(byInvestor)));
 const label=t('Écosystème','Ecosystem');
 const graph=list(relations.slice(0,8),([,name],i)=>'<button data-edge="'+i+'">'+e(name)+'</button>');
 const path=list(relations,([id,name,fr,en,url,day,inv])=>{
  documents.add(url);
  return '<details><summary>'+e(name)+'</summary><div>'+join([e(x.name),'↔',id?entity({id,name},inv):e(name),inv&&name==='CPP Investments'&&link('/institutions/0001283718','Institutions')])+'</div><p>'+join([e(t(fr,en)),date(day)||t("Date non publiée","Undated"),proof(url)])+'</p>'+small(t('Lien documenté à cette date. Situation actuelle à vérifier.','Documented on this date. Current standing unconfirmed.'))+'</details>';
 });
 tab(label,path&&box(label,'<div class="pm-network"><strong>'+e(x.name)+'</strong><div>'+graph+'</div></div><div class="pm-tree"><input type="search" aria-label="'+t('Filtrer les chemins','Filter paths')+'" placeholder="'+t('Filtrer les chemins','Filter paths')+'">'+path+'</div>'));
 tab(t('Direction','Leadership'),x.people?box(date(x.appointed)||t('Direction et fondateurs','Leadership and founders'),facts(x.people.map(([name,fr,en])=>[e(name),e(t(fr,en))]))+proof(x.governance)):x.leaders?.length?box(t('Équipe','Team'),e(x.leaders.join(', '))+small(proof(x.profile_url||x.source_url))):'');
 const country=region=>region.endsWith('QC')?'CA':region.slice(-2);
 const projects=list(x.projects,([name,region,fr,en,url])=>{
  documents.add(url);
  return '<details data-country="'+country(region)+'"><summary>'+e(name)+' · '+e(region)+'</summary>'+join([e(t(fr,en)),proof(url),region.endsWith('QC')&&regional('QC')])+'</details>';
 });
 tab(t('Projets','Projects'),(projects?box(t('Implantations','Locations'),projects):'')+(x.inventory?.rows.length?'<div data-inventory></div>':''));
 if(x.geography){
  const countries=[...new Set(x.projects.map(r=>country(r[1])))];
  const names={CA:'Canada',GT:'Guatemala',MX:t('Mexique','Mexico'),PE:t('Pérou','Peru')};
  const shape=list(Object.entries(x.geography),([key,path])=>{
   const item='<path d="'+e(path)+'"/>';
   return countries.includes(key)?'<g role="button" tabindex="0" aria-label="'+names[key]+'" data-place="'+key+'">'+item+'</g>':item;
  });
  tab(t('Géographie','Geography'),box(t('Projets par pays','Projects by country'),'<div class="pm-world"><svg viewBox="0 0 420 430">'+shape+'</svg><div>'+list(['',...countries],k=>'<button data-place="'+k+'">'+(names[k]||t('Tous','All'))+'</button>')+projects+small('Natural Earth · 1:110m · '+t('Pays, sans coordonnées de site','Countries, not site coordinates'))+'</div></div>'));
 }
 const comp=t('Secteur','Industry');
 if(s.regions?.length){
  const terms=t('Entreprises du secteur actuel · montants en CAD hors aides, toutes périodes.','Current sector membership · CAD amounts excluding grants, all periods.');
  tab(comp,box(code,(s.context?'<p>'+e(s.context)+'</p>':'')+small(terms)+grid([l('province'),l('companies'),l('funding')],s.regions.map(r=>[regional(r.label),fmt(r.n),money(r.amount)])))+bars(l('funding'),s.annual.filter(r=>finite(r.amount)))+
   (s.active.length?box(l('investors'),list(s.active,r=>'<p>'+entity({id:r.id,name:r.label},true)+' · '+fmt(r.n)+'</p>')):'')+
   (s.recent.length?box(t('Opérations récentes','Recent deals'),list(s.recent,r=>'<p>'+join([date(r.date),entity(r),l(r.kind),money(r.cad)])+'</p>')):'')+
   box(l('listed'),list(s.listed.filter(r=>r.id!==x.id),r=>'<p>'+entity(r)+'</p>')));
 }

 tab(t('Investisseurs et comparables','Investors and peers'),pairs);
 tab('Documents',box('Documents',facts(Object.entries(x.change_log||{}).map(([k,[a,b]])=>[l(k),join([e(a),'→',e(b)])]))+list([...documents].filter(Boolean),u=>'<p>'+proof(u,u.split('/')[2]+' · '+u.split('/').filter(Boolean).at(-1).slice(0,60))+'</p>')+small(date(x.reviewed||x.retrieved_at))));
 return intro+'<div class="pm-switch">'+list(panels,([k],i)=>'<button type="button" aria-pressed="'+!i+'" aria-controls="pm-p'+i+'">'+k+'</button>')+'</div>'+list(panels,([,b],i)=>'<div class="pm-pane" id="pm-p'+i+'" '+(i?'hidden':'')+'>'+b+'</div>')+history;
}

export function bindPanels(root,c,d){
 const slot=root.querySelector('[data-inventory]');
 if(slot)import('./pm-visual.mjs').then(m=>slot.innerHTML=m.inventory(c,d.company.inventory));
 const buttons=root.querySelectorAll('.pm-switch button');
 buttons.forEach((b,i)=>b.onclick=()=>{
  buttons.forEach(el=>el.setAttribute('aria-pressed',String(el===b)));
  root.querySelectorAll('.pm-pane').forEach((p,j)=>p.hidden=i!==j);
 });
 root.querySelectorAll('[data-place]').forEach(b=>{
  b.onclick=()=>{
   const k=b.dataset.place;
   root.querySelectorAll('[data-place]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.place===k)));
   root.querySelectorAll('.pm-world details').forEach(el=>el.hidden=!!k&&el.dataset.country!==k);
  };
  if(b.tagName!=='BUTTON')b.onkeydown=ev=>{if(['Enter',' '].includes(ev.key)){ev.preventDefault();b.onclick()}};
 });
 const q=root.querySelector('.pm-tree input');
 root.querySelectorAll('[data-edge]').forEach(b=>b.onclick=()=>{
  q.value='';
  root.querySelectorAll('.pm-tree details').forEach((r,i)=>{r.hidden=false;r.open=i===+b.dataset.edge;if(r.open)r.querySelector('summary').focus()});
 });
 if(q)q.oninput=()=>root.querySelectorAll('.pm-tree details').forEach(el=>el.hidden=!el.textContent.toLowerCase().includes(q.value.toLowerCase()));
}
