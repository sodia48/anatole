import {escape as e,api,finite,select,source,download} from './eco-utils.mjs';
import {regions,regionLabel} from './eco-finance.mjs';
import {box,small,icon,list,link,href,entity,company,grid,join,facts,markets,precise} from './pm-ui.mjs';

export function plot({t,cash,fmt,l},history=[]){
 const bars=history.filter(x=>x.date&&(finite(x.amount)||x.count>0));
 if(!bars.some(x=>x.amount>0||x.count>0))return '';
 const peak=k=>Math.max(...bars.map(x=>x[k]).filter(finite));
 const info=x=>join([e(x.date),cash(x.amount,'CAD',false),finite(x.count)?fmt(x.count)+' '+l('count').toLowerCase():'']);
 const scale=k=>k==='amount'?cash(peak(k)):fmt(peak(k));
 const axes=k=>`<span>${scale(k)}</span><span>${k==='amount'?cash(peak(k)/2):fmt(peak(k)/2)}</span><span>0</span>`;
 const high=peak('amount')>0,both=high&&peak('count')>0;
 const size=(x,k)=>x[k]>0?100*x[k]/peak(k)+'%':'0';
 const first=high?'amount':'count';
 return box(t('Historique des transactions','Deal history'),`<div class="pm-chart">
  <div class="pm-axis">${axes(first)}</div>${both?'<div class="pm-axis">'+axes('count')+'</div>':''}
  <div class="pm-bars">${list(bars,x=>`<button aria-label="${info(x)}" style="--v:${size(x,first)};--n:${size(x,'count')}"></button>`)}</div>
  <div class="pm-dates">${list([bars[0],bars.length>4&&bars[Math.floor(bars.length/2)],bars.length>1&&bars.at(-1)].filter(Boolean),x=>`<span>${e(x.date)}</span>`)}</div>
 </div><output class="pm-tip">${info(bars.at(-1))}</output>`,both?`<div class="pm-toggle">${list(['amount','count'],k=>`<label><input type="radio" name="metric" value="${k}" ${k===first?'checked':''}><span>${l(k)}</span></label>`)}</div>`:'');
}

function ranks({cash,fmt,empty,t},xs,caption,key='amount'){
 const rows=xs.filter(x=>x[key]>0).slice(0,6),rest=xs.filter(x=>!rows.includes(x));
 const tail=rest.length?`<details><summary>${t('Autres résultats','Remaining results')} · ${rest.length}</summary>`+
 list(rest,x=>'<p>'+join([caption(x),finite(x.count)&&fmt(x.count),precise(cash,x.amount)])+'</p>')+'</details>':'';
 return rows.length?'<div class="pm-ranks">'+list(rows,x=>`<div><div class="pm-row">${caption(x)}<strong>${key==='amount'?precise(cash,x.amount):fmt(x.count)}</strong></div>
 <div class="pm-meter"><i style="width:${x[key]*100/Math.max(...rows.map(y=>y[key]))}%"></i></div></div>`)+'</div>'+tail:tail||small(empty);
}

function sectorLink(t,p,name){
 return link(href('deals',{...p,universe:'funding',sector:name?.trim()?name:'_'}),name?.trim()?e(name):t('Secteur non renseigné','Unclassified sector'));
}

function summaryRows(headers,rows){
 return list(rows,row=>'<div class="pm-row">'+list(row,(cell,i)=>'<span>'+small(headers[i])+cell+'</span>')+'</div>');
}

function reference({t,date,cash,fmt},d){
 const refs=[...(d.references||[])].reverse();
 if(!refs.length)return '';
 const last=refs[0],matching=refs.filter(r=>r.start===d.meta.start&&r.end===d.meta.end);
 const period=r=>date(r.start)+' – '+date(r.end);
 const row=r=>[period(r),r.segment,source(r.url,r.provider+' · '+r.edition),
  r.expired?t('À revérifier','Review overdue'):finite(r.amount)?join([cash(r.amount),fmt(r.count)]):t('Lien uniquement','Link only'),date(r.checked)];
 return box(t('Marché canadien de référence','Canadian market benchmarks'),
 '<p>'+join([period(last),...refs.filter(r=>r.end===last.end).map(r=>source(r.url,r.segment==='VC'?t('Capital de risque','Venture capital'):t('Capital-investissement','Private equity')))])+'</p>'+
 small(t('Droits de redistribution non confirmés. Les rapports couvrent des segments distincts de l’index Anatole.','Redistribution rights unconfirmed. Reports cover different segments from the Anatole index.')+' '+
 (!matching.length?t('Les périodes diffèrent.','Periods also differ.'):'')+' '+link(href('overview',{period:'YTD',market:'target',until:last.end}),t('Aligner les dates','Align dates')))+
 '<details><summary>'+t('Éditions et sources','Editions and sources')+'</summary>'+
 summaryRows([t('Période','Period'),t('Segment','Segment'),'Source',t('Accès','Access'),t('Vérifié le','Reviewed')],refs.map(row))+'</details>');
}

function coverage({p,t,l,cash,fmt},d){
 const rows=d.funding_status||[],areas=d.bridge||d.funding_market||[],ma=d.combinations||[];
 const detail=(args,title)=>link(href('deals',{...p,page:1,...args}),title);
 const market=markets(t);
 const status=rows.length?summaryRows([t('État','Status'),l('count'),t('Chiffrées en CAD','Priced in CAD'),l('amount')],rows.map(x=>[
  detail({universe:'funding',status:x.name},l(x.name)),fmt(x.count),fmt(x.priced),precise(cash,x.amount)||'—'])):'';
 const geo=areas.length?summaryRows([t('Tous les marchés','All markets'),l('count'),l('amount')],areas.map(x=>[
  detail({universe:'funding',market:x.name},market[x.name]||e(x.name)),fmt(x.count),precise(cash,x.amount)||'—'])):'';
 const separate=box(t('Fusions, acquisitions et privatisations','Mergers, acquisitions and take-privates'),
  '<p>'+(ma.length?join(ma.map(x=>detail({universe:'ma',kind:x.name},l(x.name)+' · '+fmt(x.count)))):t('Aucune opération recensée','No documented deals'))+'</p>'+
  small(t('Hors financements. Les valeurs d’entreprise peuvent inclure la dette.','Excluded from financing. Enterprise values may include debt.')),detail({universe:'ma'},t('Opérations et sources','Deals and sources')));
 const reasons={currency:t('Devise incertaine','Uncertain currency'),fx:t('Change indisponible','Missing FX'),missing:t('Sans montant','Undisclosed')};
 const gaps=join((d.funding_gaps||[]).map(x=>reasons[x.name]+' · '+fmt(x.count)));
 const exclusions=join((d.excluded||[]).map(x=>(x.name==='secondary'?t('Secondaire inclus','Includes secondary'):l(x.name))+' × '+fmt(x.count)));
 const note=t('Répartition selon la cible ou l’actif, indépendamment du domicile des investisseurs. Le tableau géographique rétablit tous les marchés en gardant les autres filtres.','Recipient or asset location is independent of investor domicile. The geographic table restores all markets, keeping other filters.');
 return (status||geo||exclusions?'<details class="pm-card"><summary>'+t('Rapprocher les chiffres','Reconcile totals')+'</summary>'+status+small(gaps)+small(note)+geo+
 (exclusions?small(t('Opérations hors financement dans la sélection · ','Selected deals outside financing · ')+exclusions):'')+'</details>':'')+separate;
}

export function fundingCSV(d){
 return [['start','end','market','status','month','deals','amount_CAD'],...d.history.map(x=>[
 d.meta.start,d.meta.end,d.meta.selection.market,d.meta.selection.status||'all',x.date,x.count,
 finite(x.amount)?x.amount.toFixed(2):null])];
}

function overview(c,d){
 const {t,lang,cash,fmt,l,date,more,p,stage,ref,empty}=c,provs=regions(lang);
 const period=p.period;
 const periods=reference(c,d)+`<div class="pm-row"><h2>${t('Financements recensés par Anatole','Financings tracked by Anatole')}</h2>
 <div class="pm-period">${list('1M 3M 6M YTD 1Y 3Y 5Y 10Y MAX'.split(' '),k=>`<a href="${href('overview',{...p,period:k})}" ${k===period?'aria-current="true"':''}>${k==='YTD'&&p.until?t('Depuis janvier','Since January'):k!=='YTD'?k.replace('Y',t('A','Y')):k}</a>`)}</div></div>`;
 const scope=join([p.until?t('Au ','As of ')+date(p.until):e(period),p.province&&e(p.province),e(p.sector)]);
 const priced=finite(d.priced)?fmt(d.priced)+' '+t('montants en CAD','CAD amounts'):'';
 const missing=finite(d.count)&&finite(d.priced)&&d.count>d.priced?fmt(d.count-d.priced)+' '+t('sans montant en CAD','without CAD amount'):'';
 const sample=finite(d.count)&&finite(d.priced)?fmt(d.priced)+' / '+fmt(d.count)+' '+t('opérations','deals'):scope;
 const money=n=>precise(cash,n);
 const stats=[['Banknote',t('Capitaux recensés','Recorded capital'),money(d.amount),priced],
  ['Activity',l('deals'),finite(d.count)?fmt(d.count):'',missing||scope],
  ['BarChart3',t('Financement moyen','Average financing'),money(d.average),sample],
  ['ChartNoAxesCombined',t('Financement médian','Median financing'),money(d.median),sample]];
 const statsHtml=`<div class="pm-kpis">${list(stats.filter(x=>x[2]),([id,label,val,note])=>`<div class="pm-card"><div>${icon(id)}${label}</div><strong>${val}</strong>${small(note)}</div>`)}</div>`;
 const hist=plot(c,d.history),checks=coverage(c,d);
 const sector=x=>sectorLink(t,p,x.name);
 const top=grid([l('company'),l('date'),l('kind'),l('amount'),'Source'],(d.top||[]).map(x=>[
  company(x)+small(join([e(x.sector),e(x.province)])),date(x.date),join([l(x.kind),e(stage(x.stage))])+small(l(x.status)),precise(cash,x.amount,x.currency)+small(x.currency!=='CAD'&&money(x.cad)),small(ref(x))
 ]));
 const cover=box(t('Couverture du répertoire','Directory coverage'),facts(['companies','private','investors','support'].filter(k=>finite(d.meta[k])).map(k=>[k==='private'?t('Privées confirmées','Confirmed private'):l(k),fmt(d.meta[k])])),more('companies'));
 if(!hist&&!top)return periods+checks+box(t('Activité recensée','Recorded activity'),empty,more('overview',{...p,period:'MAX'}))+cover;
 const actions='<div class="pm-row">'+link(href('deals',{...p,universe:'funding'}),t('Voir tous les financements','View all financings'))+'<button type="button" data-months>CSV · '+t('Par mois','Monthly')+'</button></div>';
 return periods+statsHtml+actions+small(p.status==='closed'?t('Clôtures documentées uniquement. Les montants sont convertis en CAD lorsque le taux est disponible.','Documented closings only. Values converted to CAD when rates are available.'):t('Couverture partielle. Le filtre de marché distingue les opérations liées au Canada des autres. Le total regroupe annonces, clôtures et ventes déclarées (Form D), y compris celles d’émetteurs cotés. Seuls les montants disponibles en CAD entrent dans les calculs.','Partial coverage. Use the market filter to isolate Canadian ties. Totals include announcements, closings and reported sales (Form D), including listed issuers. Calculations use amounts available in CAD only.'))+checks+`<div class="pm-wide">${hist}${box(t('Capitaux par secteur','Capital by sector')+(d.sectors?.filter(x=>x.amount>0).length>6?t(' · 6 premiers',' · top 6'):''),ranks(c,d.sectors||[],sector),more('deals',{...p,universe:'funding'}))}</div>`+
 box(t('Principales transactions','Top deals'),top,more('deals',{...p,universe:'funding'}))+
 `<div class="pm-grid">${box(t('Capitaux par province','Capital by province')+(d.regions?.filter(x=>x.amount>0).length>6?t(' · 6 premières',' · top 6'):''),ranks(c,d.regions||[],x=>link(href('deals',{...p,universe:'funding',province:x.name||'_'}),e(provs[x.name]||x.name||t('Province inconnue','Unknown province')))),more('map',p))}
 ${box(t('Investisseurs actifs · opérations','Active investors · deals'),ranks(c,d.investors||[],x=>entity(x,true),'count'),more('network'))}</div>`+cover;
}

export function inventory({t,fmt},data){
 if(!data?.rows?.length)return '';
 const title=t('Grands projets · RNCan 2025','Major projects · NRCan 2025');
 return box(title,small(t('Inventaire historique indépendant des filtres financiers. Coûts de projet en millions CAD, hors financements.','Historical inventory independent of financial filters. Project costs in CAD millions, excluded from funding.'))+
 list(data.rows,r=>'<details><summary>'+join([e(r.region),e(r.name),fmt(r.cost)+' M CAD'])+'</summary><p>'+
 join([r.company_id?entity({id:r.company_id,name:r.owner}):e(r.owner),e(r.place),e(r.sector),e(r.status),r.region!=='Multi'&&link('/canada/observatoire?view=province&region='+e(r.region),'Canada 360'),source(data.url,'RNCan · '+r.id)])+'</p></details>'));
}

export async function map(c,d,boundaries){
 const {t,l,p,lang,fmt,cash,more,empty}=c,provs=regions(lang),geo=await (boundaries||api('/canada/boundaries'));
 const codes=Object.keys(provs).filter(k=>k!=='CA'),rows=d.regions||[];
 const get=k=>rows.find(x=>x.name===k)||{},chosen=get(p.province);
 const peak=Math.max(...rows.map(x=>x.amount).filter(finite));
 const target=k=>href('map',{...p,province:k});
 const labels=regionLabel;
 const svg=geo?.paths?`<svg class="pm-geo" viewBox="0 0 1000 ${e(geo.height)}" aria-label="Canada">${list(codes,k=>{
  const x=get(k),info=join([provs[k],cash(x.amount)||empty]);
  const fill=x.amount>0?`color-mix(in srgb,var(--teal) ${Math.round(18+82*x.amount/peak)}%,var(--panel))`:'var(--surface-raised)';
  return `<a href="${target(k)}" aria-current="${k===p.province}" aria-label="${e(info)}"><title>${e(info)}</title><path d="${e(geo.paths[k])}" fill="${fill}"/></a>`;
 })}${list(codes,k=>`<text x="${labels[k][0]}" y="${labels[k][1]}">${k}</text>`)}</svg><output class="pm-tip">${t('Vert foncé selon les capitaux en CAD · gris si montant inconnu','Green intensity reflects capital in CAD · grey when undisclosed')}</output>`:small(t('Carte indisponible','Map unavailable'));
 const links=grid([l('province'),l('amount'),l('companies')],codes.map(k=>{
  const x=get(k);
  return [link(target(k),provs[k]),cash(x.amount),finite(x.companies)?fmt(x.companies):''];
 }));
 const k=p.province;
 const detail=!chosen.name?'':box(provs[k]||e(k),facts([[l('amount'),cash(chosen.amount)],[l('count'),chosen.count], [t('Constitutions recensées','Recorded incorporations'),chosen.created],[t('Dissolutions','Dissolutions'),chosen.dissolved]].map(([a,b])=>[a,finite(b)?fmt(b):b]))+
 ranks(c,chosen.sectors||[],x=>sectorLink(t,{...p,province:k},x.name))+
 grid([l('city'),l('region'),l('count'),l('amount')],(chosen.municipalities||[]).map(x=>[link(href('deals',{...p,city:x.name,universe:'funding',province:k}),e(x.name)),x.region&&link(href('deals',{...p,region:x.region,universe:'funding',province:k}),e(x.region)),finite(x.count)?fmt(x.count):'',cash(x.amount)])),more('companies',{province:k}));
 return `<div class="pm-grid"><div>${box(t('Capitaux recensés','Recorded capital'),svg+small('Natural Earth · 1:50m'),boundaries?more('map',p):link('/canada/observatoire?view=map&amp;layer=private','Canada 360 ↗'))}${detail}</div>${box(t('Répartition géographique','Geographic breakdown'),links+(d.unlocated?small(link(href('deals',{...p,province:'_',universe:'funding'}),t('Province inconnue','Unknown province')+' · '+fmt(d.unlocated.count))):''),more('map',p))}</div>`+inventory(c,d.inventory);
}

export function filters({view,p,t,l},m){
 if(view==='overview'&&m.funding_filters)return `<form data-filter class="pm-card"><div class="pm-fields">
  ${select('market',t('Marché','Market'),markets(t),p.market||'target')}
  ${select('status',t('Activité','Activity'),{'':t('Tous les états admissibles','All eligible statuses'),closed:t('Clôtures uniquement','Closings only')},p.status)}
  <label>${t('Fin de période','Period end')}<input type="date" name="until" min="2016-01-01" value="${e(p.until)}"></label>
  ${link(href('overview'),t('Réinitialiser','Reset'))}</div></form>`;
 if(view!=='network')return '';
 const pick=(k,xs)=>select(k,l(k),{'':t('Tous','All'),...Object.fromEntries(xs.map(x=>[x,x]))},p[k]);
 return '<form data-filter class="pm-card"><div class="pm-fields">'+pick('province',m.regions)+pick('sector',m.sectors)+link(href(view),t('Effacer','Clear'))+'</div></form>';
}

export function network({t,l,more,fmt,empty},d,id=''){
 const nodes=new Map((d.nodes||[]).map(x=>[x.id,x]));
 const edges=(d.edges||[]).filter(x=>nodes.has(x.source)&&nodes.has(x.target)&&(!id||id===x.source||id===x.target)).sort((a,b)=>b.count-a.count);
 if(!edges.length)return empty+more('investors');
 const groups=[[],[]],visible=[];
 for(const x of edges){
  const [a,b]=groups,ids=[x.source,x.target];
  if(groups.some((s,i)=>s.length>=9&&!s.includes(ids[i])))continue;
  if(!a.includes(x.source))a.push(x.source);
  if(!b.includes(x.target))b.push(x.target);
  visible.push(x);
 }
 const height=48*Math.max(...groups.map(x=>x.length));
 const lines=visible.map(x=>{
  const ys=groups.map((s,i)=>(height-s.length*48)/2+24+48*s.indexOf(i?x.target:x.source));
  return `<path d="M0 ${ys[0]}C50 ${ys[0]} 50 ${ys[1]} 100 ${ys[1]}" vector-effect="non-scaling-stroke" stroke-width="${Math.min(6,1+Math.sqrt(x.count||1))}"><title>${e(nodes.get(x.source).name)} · ${e(nodes.get(x.target).name)} · ${fmt(x.count)}</title></path>`;
 });
 const side=xs=>`<div>${list(xs,k=>`<button data-node="${e(k)}" title="${e(nodes.get(k).name)}" aria-pressed="${k===id}">${e(nodes.get(k).name)}</button>`)}</div>`;
 const pick=select('node',t('Explorer les liens','Explore connections'),{'':t('Principaux liens','Top connections'),...Object.fromEntries([...nodes].map(([k,x])=>[k,x.name]))},id);
 const active=nodes.get(id);
 return box(t('Participations documentées','Disclosed investments'),pick+
 `<div class="pm-row"><b>${l('investors')}</b><b>${l('companies')}</b></div><div class="pm-net">${side(groups[0])}<svg style="height:${height}px" viewBox="0 0 100 ${height}" preserveAspectRatio="none">${lines.join('')}</svg>${side(groups[1])}</div>`+
 small(t('Jusqu’à neuf noms par côté. Le trait s’épaissit avec le nombre d’opérations.','Up to nine names per side. Line weight reflects deal count.')),active?entity(active,active.kind==='investor'):more('investors'));
}

export const render=(c,d)=>c.view==='overview'?overview(c,d):c.view==='map'?map(c,d):'<div data-net>'+network(c,d,c.p?.investor&&d.nodes?.some(x=>x.id===c.p.investor)?c.p.investor:'')+'</div>';
export function bind(root,c,d){
 root.querySelector('[data-months]')?.addEventListener('click',()=>download(fundingCSV(d),'Anatole-financements'));
 const chart=root.querySelector('.pm-bars,.pm-geo'),tip=root.querySelector('.pm-tip');
 if(chart&&tip){
  const update=ev=>{
   const a=ev.target.closest('[aria-label]');
   if(a&&a!==chart)tip.textContent=a.getAttribute('aria-label');
  };
  chart.addEventListener('focusin',update);
  chart.addEventListener('pointerover',update);
  chart.addEventListener('click',update);
 }
 const net=root.querySelector('[data-net]');
 if(net)net.onclick=net.onchange=ev=>{
  const el=ev.target.closest('[data-node],select');
  if(!el||ev.type==='click'&&el.name)return;
  const id=el.getAttribute('aria-pressed')==='true'?'':el.dataset.node||el.value;
  net.innerHTML=network(c,d,id);
  net.querySelector('select')?.focus({preventScroll:true});
 };
}
