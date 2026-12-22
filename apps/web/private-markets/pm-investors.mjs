import {valueLabel,precise} from './pm-ui.mjs';
// Browser-only investor panel, loaded on demand by MarketsPanel.
const base='/marches-prives';
const list=(xs,f)=>xs.map(f).join('');
const small=s=>s?'<small>'+s+'</small>':'';
const join=xs=>xs.filter(Boolean).join(' · ');
const card=s=>'<section class="pm-card">'+s+'</section>';
const title=(s,right='')=>`<div class="pm-row"><h2>${s}</h2>${right}</div>`;
const link=(url,body,cls='')=>`<a href="${url}" class="${cls}">${body}</a>`;
const options=(items,label)=>Object.fromEntries(items.map(k=>[k,label(k)]));
const clean=o=>Object.fromEntries(Object.entries(o).filter(([,v])=>v!=null&&v!==''));
const provinces='AB BC MB NB NL NS NT NU ON PE QC SK YT'.split(' ');
const kinds='equity debt growth pe merger acquisition production mixed investment succession infrastructure hybrid fund follow guarantee property'.split(' ');

export function render({e,t,l,fmt,cash,date,lang,stage,more,p,empty},d){
 const {investor:x,meta:m}=d,total=x?x.count:d.total;
 const query=o=>e(new URLSearchParams(clean(o)));
 const params=over=>({...p,page:null,...over});
 const url=(over,hash='')=>'?'+query({...(!x&&{view:'investors'}),...params(over)})+hash;
 const person=(a,over={})=>link(base+'/investisseur/'+encodeURIComponent(a.id)+'?'+query(params({
  scope:null,partner:null,share:null,sort:null,direction:null,...over
 })),e(a.name));
 const company=(id,name)=>link(base+'/entreprise/'+encodeURIComponent(id),e(name));
 const source=(href,label)=>/^https:\/\//i.test(href||'')?`<a target="_blank" rel="noopener noreferrer" href="${e(href)}">${label} ↗</a>`:'';
 const shared=(key,name)=>link(base+'?'+query(params({view:'investors',partner:key,scope:null,q:null,origin:null,country:null,investor_type:null,share:null,sort:null,back:null})),name);
 const na=t('Non renseigné','Unknown'),reset=t('Réinitialiser','Reset');
 const none=t('Aucune part chiffrée','No priced stake'),noFX=t('Conversion indisponible','FX unavailable');
 const share=t('Part documentée','Documented stake');
 const instrument=k=>k==='property'?t('Immobilier','Real estate'):l(k);
 const areas={CA:'Canada',US:t('États-Unis','United States'),other:t('Autres pays','Other countries'),unknown:t('Origine inconnue','Unknown origin')};
 const types={Manager:t('Gestionnaire','Asset manager'),VC:t('Capital de risque','Venture capital'),PE:l('pe'),Bank:t('Banque','Bank'),Industry:t('Entreprise','Corporate'),Public:t('Organisme public','Public agency'),Sovereign:t('Fonds souverain','Sovereign fund'),Pension:t('Retraite et épargne','Pensions and savings')};
 const display=new Intl.DisplayNames([lang+'-CA'],{type:'region'});
 const country=code=>/^[A-Z]{2}$/.test(code)?e(display.of(code)):na;
 const exact=(v,c='CAD')=>precise(cash,v,c);
 const identity=o=>o?join([types[o.type],country(o.country),o.manager_url?source(o.manager_url,e(o.manager)):e(o.manager),source(o.url,t('Origine','Origin'))]):areas.unknown;
 const capital=a=>exact(a.amount)||(a.known?noFX:none);
 const convention=t('Pays documenté du gestionnaire ou de l’investisseur direct. Le domicile du véhicule reste distinct. Un fonds mondial ne prouve pas une exposition au Canada.','Documented manager or direct investor country. Vehicle domicile is separate. A global fund does not establish Canadian exposure.');
 const years=x?x.years.map(y=>y.year):Array.from({length:Math.max(1,+m.updated_at.slice(0,4)-Number(m.earliest.slice(0,4))+1)},(_,i)=>String(+m.updated_at.slice(0,4)-i));
 const qtr=i=>t('T','Q')+i;
 function field(key,name,values,all=t('Tous','All')){
  const v=p[key]||'';
  if(values&&v&&!Object.hasOwn(values,v))values={...values,[v]:e(v)};
  const control=values?`<select name="${key}"><option value="">${all}</option>${list(Object.entries(values),([k,s])=>`<option value="${e(k)}"${v===k?' selected':''}>${s}</option>`)}</select>`:
   `<input name="${key}" type="search" maxlength="140" value="${e(v)}">`;
  return `<label>${name}${control}</label>`;
 }
 const keys=['period','quarter','stage','sector','province','market','asset','instrument','share','business','city',...(x?[]:['origin','country','investor_type','q','sort'])];
 const extra=clean({...params({}),...(!x&&{view:'investors'})});
 const common=field('business',t('Bénéficiaire','Recipient'))+
  field('market',t('Périmètre','Market'),{canada:t('Canada et projets','Canada and projects'),abroad:t('Hors Canada','Outside Canada'),unknown:na,production:t('Productions culturelles','Cultural productions')})+
  field('period',t('Période ou année','Window or year'),options([...years,'1M','3M','6M','YTD','1Y','3Y','5Y','10Y'],e),'MAX')+
  field('quarter',t('Trimestre','Quarter'),options([1,2,3,4],qtr))+
  field('sector',l('sector'),{...options(m.sectors,e),_:na})+
  field('share',t('Part individuelle','Individual stake'),{known:t('Chiffrée','Priced'),unknown:na,unconverted:t('Sans conversion','Without FX')});
 const detail=field('province',t('Province du bénéficiaire','Recipient province'),{...options(provinces,e),_:na})+
  field('stage',l('stage'),{...options(m.stages,k=>e(stage(k))),_:na})+
  field('instrument','Instrument',options(kinds,instrument))+
  field('asset',t('Province de l’actif','Asset province'),options(provinces,e))+
  field('city',t('Ville du bénéficiaire','Recipient city'));
 const filters=`<form method="get" class="iv-form">
 ${list(Object.entries(extra).filter(([k])=>!keys.includes(k)),([k,v])=>`<input type="hidden" name="${e(k)}" value="${e(v)}">`)}
 ${x?'':field('q',l('investor'))+field('origin',t('Origine','Origin'),areas)+field('country',t('Pays précis','Country'),options(d.countries,country))+field('investor_type',t('Type d’investisseur','Investor type'),{...types,_:na})}
 ${common}
 ${x?`<details ${p.province||p.stage||p.instrument||p.asset||p.city?'open':''} class="iv-advanced"><summary>${t('Région, stade et instrument','Region, stage and instrument')}</summary><div class="iv-form">${detail}</div></details>`:detail+field('sort',t('Trier par','Sort by'),{name:l('name')},t('Opérations','Deals'))}
 <button type="submit">${t('Appliquer','Apply')}</button>${link(x?base+'/investisseur/'+encodeURIComponent(x.id):base+'?view=investors',reset)}
 </form>`;
 const partner=p.partner?`<p>${t('Opérations communes avec','Shared deals with')} ${person({id:p.partner,name:d.partner_name||p.partner})} · ${link(url({partner:null}),t('Retirer','Remove'))}</p>`:'';
 const pager=total>d.limit?`<nav class="pm-row" aria-label="Pages">${d.page>1?link(url({page:d.page-1},'#deals'),'← '+t('Précédent','Previous')):''}<b>${d.page} / ${Math.ceil(total/d.limit)}</b>${d.page*d.limit<total?link(url({page:d.page+1},'#deals'),t('Suivant','Next')+' →'):''}</nav>`:'';
 const kpi=(href,name,value,note)=>link(href,`<div>${name}</div><strong>${value}</strong>${small(note)}`,'pm-card');
 const top=`<div class="pm-row">${x?link(base+'?'+query(params({view:'investors',page:p.back,back:null,scope:null,direction:null,sort:null})),'← '+l('investors')):more('network')}${x?'<div data-follow></div>':''}</div>`;
 if(!x){
  const origins=list(Object.entries(areas),([key,label])=>{
   const a=d.origins.find(v=>v.area===key);
   return kpi(url({origin:p.origin===key?null:key,country:null}),label,fmt(a?.investors||0),
    join([fmt(a?.deals||0)+' '+(a?.deals===1?t('opération','deal'):t('opérations','deals')),a?.priced?exact(a.amount):'']));
  });
  const heads=[l('investor'),l('count'),t('Bénéficiaires','Recipients'),share,t('Période observée','Observed period'),t('Opérations communes','Shared deals')];
  const rows=list(d.items,a=>{
   const cells=[person(a,{back:p.page,partner:p.partner,share:p.share})+small(identity(a.origin)),fmt(a.count),fmt(a.beneficiaries),a.known+' / '+a.count+small(capital(a)),join([date(a.first),date(a.last)])+small(date(a.verified)),shared(a.id,t('Voir les partenaires','See partners'))];
   return '<tr>'+list(cells,(v,i)=>`<td data-label="${heads[i]}">${v}</td>`)+'</tr>';
  });
  return top+card(title(t('Rechercher des investisseurs','Find investors'))+partner+filters)+
   `<div class="pm-kpis iv-kpis">${origins}</div>`+
   small(convention+' '+t('Les présences par origine se recoupent. Montants en CAD limités aux parts convertibles, hors productions, garanties et doubles attributions.','Origin counts overlap. CAD includes convertible stakes only, excluding productions, guarantees and ambiguous group allocations.'))+
   card(title(l('investors')+' · '+fmt(total))+`<div class="pm-results" id="deals">${rows?`<div class="scroll" tabindex="0"><table><thead><tr>${list(heads,h=>'<th scope="col">'+h+'</th>')}</tr></thead><tbody>${rows}</tbody></table></div>`:empty}</div>`+pager);
 }
 const group=x.scope==='group',region=x.regions_counts[0];
 const toggle=(name,value,on)=>link(url({scope:value}),name,on?'iv-active':'');
 const heading=`<div class="pm-row"><div>${identity(x.origin)}
 ${small(join([t('Opérations observées','Observed deals'),date(x.first),date(x.last),x.verified&&t('Vérifié le ','Reviewed ')+date(x.verified)]))}</div>
 ${x.members.length>1?`<div class="iv-switch">${toggle(t('Entité','Entity'),'entity',!group)}${toggle(t('Groupe ','Group ')+e(x.family)+' · '+x.members.length,'group',group)}</div>`:''}</div>`;
 const cultural=x.categories.length===1&&x.categories[0].name==='production';
 const metrics=`<div class="pm-kpis iv-kpis">
 ${kpi('#deals',l('count'),fmt(total),group?t('Groupe dédoublonné','Distinct group deals'):t('Entité sélectionnée','Selected entity'))}
 ${kpi(url({sort:'company',direction:'asc'},'#deals'),t('Bénéficiaires distincts','Distinct recipients'),fmt(x.beneficiaries),t('Voir par entreprise','View by company'))}
 ${kpi(region?url({province:region.name}):'#deals',region?t('Province principale','Top province')+' · '+e(region.name):l('province'),region?fmt(100*region.count/total,1)+(lang==='en'?'%':' %'):'—',region?region.count+' / '+total:na)}
 ${kpi(url({share:x.known?'known':'unknown'},'#deals'),cultural?t('Engagements culturels','Cultural commitments'):t('Parts chiffrées','Priced stakes'),x.known+' / '+total,join([capital(x),x.known>x.converted?(x.known-x.converted)+' '+t('sans conversion','without FX'):'']))}
 </div>`;
 function activity(){
  const year=/^20\d\d$/.test(p.period),q=year?x.quarters:x.years;
  const bins=year?[1,2,3,4]:years.length?Array.from({length:+years[0]-Number(years.at(-1))+1},(_,i)=>Number(years.at(-1))+i):[];
  const maximum=Math.max(...q.map(a=>a.count),1);
  const rows=bins.map(i=>{
   const count=q.find(a=>year?a.quarter===i:+a.year===i)?.count||0;
   const name=year?qtr(i):i,href=url(year?{quarter:i}:{period:i,quarter:null},'#activity');
   return {name,count,bar:link(href,`<span>${count||'—'}</span><i style="height:${count/maximum*112}px"></i><b>${name}</b>`,year&&+p.quarter===i?'iv-picked':'')};
  });
  return card(title(year?p.period+' · '+t('Trimestres','Quarters'):t('Activité annuelle','Annual activity'),link(url({period:null,quarter:null},'#activity'),t('Toutes les années','All years')))+
   `<div class="iv-bars">${list(rows,a=>a.bar)||empty}</div>`+
   small((year?t('Sélectionnez un trimestre.','Select a quarter.'):t('Sélectionnez une année.','Select a year.'))+' '+t('Un tiret indique une absence de preuve.','A dash means no evidence was found.'))+
   `<details><summary>${t('Tableau des valeurs','Data table')}</summary><table><thead><tr><th scope="col">${l('period')}</th><th scope="col">${l('count')}</th></tr></thead><tbody>${list(rows,a=>`<tr><th scope="row">${a.name}</th><td>${a.count||'—'}</td></tr>`)}</tbody></table></details>`);
 }
 function bars(label,key,rows,format=e){
  const known=rows.reduce((sum,a)=>sum+a.count,0);
  const bar=a=>link(url({[key]:a.name}),`<span>${format(a.name)}</span><i><b style="width:${100*a.count/rows[0].count}%"></b></i><b>${a.count}</b>`,'iv-row');
  return card(title(label,small(known+' / '+total+' '+t('classées','classified')))+list(rows.slice(0,5),bar)+
   (rows.length>5?`<details><summary>${t('Voir tout','View all')} (+${rows.length-5})</summary>${list(rows.slice(5),bar)}</details>`:'')+
   (known<total?link(url({[key]:'_'}),na+' · '+(total-known)):''));
 }
 const charts=`<div class="pm-grid" id="activity">${activity()}${bars(t('Secteurs','Sectors'),'sector',x.sectors_counts)}</div>
 <details class="pm-card"><summary>${t('Régions, instruments et stades','Regions, instruments and stages')}</summary><div class="iv-sub">
 ${bars(l('province'),'province',x.regions_counts)}${bars('Instruments','instrument',x.categories,instrument)}
 ${bars(l('stage'),'stage',x.stages.map(a=>({...a,name:a.stage})),k=>e(stage(k)))}</div></details>`;
 const heads={date:l('date'),company:t('Bénéficiaire','Recipient'),province:l('region'),instrument:'Instrument',amount:t('Total annoncé','Announced total'),share,status:l('status')};
 const sort=([key,name])=>{
  const on=(p.sort||'date')===key,asc=p.direction==='asc';
  return `<th scope="col" ${on?'aria-sort="'+(asc?'ascending':'descending')+'"':''}>${link(url({sort:key,direction:on&&!asc?'asc':'desc'},'#deals'),name+(on?asc?' ↑':' ↓':''))}</th>`;
 };
 const role={lead:t('Chef de file','Lead'),credit:t('Prêteur','Lender'),mandate:t('Mandataire','Agent'),preferred:t('Privilégié','Preferred')};
 function event(a){
  const value=a.transaction_value;
  const selected=a.participants.filter(z=>z.selected&&z.amount!=null);
  const stake=selected.length===1?selected[0]:null;
  const amount=v=>v.unresolved_dollars?cash(v.unresolved_dollars,'$')+' '+t('devise incertaine','currency unclear'):exact(v.amount,v.currency);
  const people=list(a.participants,z=>`<article><div>${person(z)}${small(join([z.selected?t('Sélection','Selection'):'',role[a.roles?.[z.name]]||t('Participant','Participant')]))}</div>
  <div>${cash(z.amount,z.currency,false)||amount(z)||na}${small(join([z.currency!=='CAD'&&cash(z.cad,'CAD',false),z.fx_date&&date(z.fx_date)+' × '+fmt(z.fx_rate,7)]))}</div></article>`);
  const details=`<details><summary>${t('Sources et participants','Sources and participants')} · ${a.participants.length}</summary>
   ${join([t('Bénéficiaire','Recipient')+' · '+country(a.beneficiary_country),a.asset_province&&t('Actif au Canada','Canadian asset')+' · '+e(a.asset_province),a.kind==='fund'&&l('fund'),e(a.title)])}
   ${small(join([a.published_at&&t('Publication ','Published ')+date(a.published_at),a.closed_at&&t('Clôture ','Closed ')+date(a.closed_at),a.effective_date&&t('Date effective ','Effective ')+date(a.effective_date),a.scope==='credit_facility'&&t('Facilité de crédit','Credit facility')]))}
   ${small(join([cash(a.amount,a.currency,false),a.fx_date&&date(a.fx_date)+' × '+fmt(a.fx_rate,7),a.currency!=='CAD'&&cash(a.cad,'CAD',false)]))}
   ${value?small(join([valueLabel(t,value.basis),cash(value.value,value.currency,false),source(value.source,t('Hors financements','Excluded from financing'))])):''}
   ${people}${join([source(a.source_url,e(a.source_name||'Source')),...(a.other_sources||[]).map((s,i)=>source(s,'Source '+(i+2)))])}</details>`;
  const cells=[date(a.date),company(a.company_id,a.company)+small(e(a.sector)||na)+details,e(a.province)||na,
    instrument(a.kind)+small(e(stage(a.stage))),amount(a)||(value?exact(value.value,value.currency)+small(valueLabel(t,value.basis)):'—'),stake?exact(stake.amount,stake.currency):a.ambiguous?t('Voir véhicules','See vehicles'):na,l(a.status)];
  return `<tr>${list(cells,(cell,i)=>`<td data-label="${Object.values(heads)[i]}">${cell}</td>`)}</tr>`;
 }
 const table=`<section class="pm-card" id="deals">${title(l('count')+' · '+total+' / '+x.available)}${partner}${filters}
  ${small(t('Tri en CAD. Les montants inconnus ou non convertibles suivent.','Money columns sort by CAD equivalent. Missing and unconverted figures follow.'))}
  ${total?`<div class="iv-table"><table><thead><tr>${list(Object.entries(heads),sort)}</tr></thead><tbody>${list(d.events,event)}</tbody></table></div>`:empty}${pager}</section>`;
 const extras=`<div class="pm-grid">
 ${card(`<details><summary>${t('Co-investisseurs','Co-investors')} · ${d.partners.length}</summary>${list(d.partners,a=>`<article>${person(a)} ${link(url({partner:a.id}),a.count+' '+t('en commun','shared'))}</article>`)}</details>${shared(x.id,t('Explorer les opérations communes de l’entité','Explore shared entity deals'))}${more('network',{investor:x.id})}`)}
 ${card(`<details><summary>${t('Entités du groupe','Group entities')} · ${x.members.length}</summary>${list(x.members,a=>'<p>'+person(a)+'</p>')}</details>`+
 (x.exits.length?`<details><summary>${t('Sorties documentées sur la période','Documented exits in window')} · ${x.exits.length}</summary>${list(x.exits,a=>`<p>${company(a.company_id,a.name)} ${source(a.source_url,date(a.published_at))}</p>`)}</details>`:'')+
 small(join([x.median&&t('Médiane des parts','Median stake')+' · '+exact(x.median),e(x.origin?.former_name),x.origin?.domicile&&t('Domicile du véhicule','Vehicle domicile')+' · '+country(x.origin.domicile),convention])))}</div>`;
 return top+heading+metrics+small(t('Le capital documenté ne représente pas le capital total. Les parts multiples d’un groupe sur une opération sont exclues du cumul si elles risquent de se recouper.','Documented stakes do not represent total capital. Multiple priced stakes in one group on a deal are excluded from group totals to avoid overlap.'))+charts+table+extras;
}
