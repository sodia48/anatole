import {base100,plot,radar} from './eco-plot.mjs';
import {avg,chip,finite,select,source,stat,table,change,escape as e,download,read,save,queryView} from './eco-utils.mjs';

const names={CA:['Canada','Canada'],QC:['Québec','Quebec'],ON:['Ontario','Ontario'],BC:['Colombie-Britannique','British Columbia'],AB:['Alberta','Alberta'],SK:['Saskatchewan','Saskatchewan'],MB:['Manitoba','Manitoba'],NB:['Nouveau-Brunswick','New Brunswick'],NS:['Nouvelle-Écosse','Nova Scotia'],PE:['Île-du-Prince-Édouard','Prince Edward Island'],NL:['Terre-Neuve-et-Labrador','Newfoundland and Labrador'],NT:['Territoires du Nord-Ouest','Northwest Territories'],NU:['Nunavut','Nunavut'],YT:['Yukon','Yukon']};
export function regions(lang){return Object.fromEntries(Object.entries(names).map(([k,v])=>[k,v[lang==='en'?1:0]]))}
const codes=Object.keys(names).slice(1);
const regionColor=k=>'var(--region-'+k+', var(--blue))';
const capitals={NT:'Yellowknife',NU:'Iqaluit',YT:'Whitehorse'};
const columns=['gross_debt','net_debt','net_debt_per_capita','net_debt_gdp','balance','revenue','expenses','interest','interest_revenue','financing_needs','real_gdp_growth','tax_gdp','transfers','infrastructure','maturities'];
const weights=[20,20,20,15,10,10,5];
const scoreKeys=['real_gdp_growth','unemployment','net_debt_gdp','balance_gdp','population_growth','investment','inflation'];
const axes=[['PIB','Emploi','Dette','Solde','Population','Invest.','IPC'],['GDP','Labour','Debt','Balance','Population','Capex','CPI']];
const groups=[columns,['real_gdp','real_gdp_growth','inflation','nominal_gdp','investment','infrastructure'],['population','population_growth','migration','immigration','interprovincial'],['employment','unemployment','employment_rate','participation'],['housing_investment','infrastructure'],[...columns,'balance_gdp','transfers_per_capita','taxes','contributions','grants_received','other_revenue','compensation','goods_services','capital_consumption','subsidies','grants_paid','social_benefits','other_expenses'],['gross_debt','net_debt','interest','interest_revenue','financing_needs','maturities']];
export const regionLabel={AB:[217,568],BC:[103,515],MB:[403,615],NB:[834,683],NL:[816,520],NS:[904,708],NT:[232,358],NU:[433,398],ON:[556,666],PE:[923,621],QC:[717,558],SK:[317,607],YT:[94,339]};
const byKey=(r,k)=>r+'.'+k;
const last=(s)=>s?.observations.at(-1);
const yearData=(s,y)=>s?.observations.find(x=>x[0]===y)?.[1]??null;
const rankPct=(v,x)=>v.length<2?null:100*(v.filter(n=>n<x).length+(v.filter(n=>n===x).length-1)/2)/(v.length-1);
export function matrix(series){
 const m=new Map();
 for(const v of series){
  if(!v.observations?.length)continue;
  if(!['budget','projection'].includes(v.phase))m.set(byKey(v.region,v.key),v);
 }
 return (r,k)=>m.get(byKey(r,k))
}
export function scores(get,y){
 const values=[];
 for(const r of codes.filter(k=>!capitals[k])){
  const raw=scoreKeys.map(k=>yearData(get(r,k),y));
  const prev=yearData(get(r,'investment'),y-1);
  raw[5]=prev>0?change(raw[5],prev):null;
  if(!raw.every(finite))continue;
  raw[1]*=-1;raw[2]*=-1;raw[6]=-Math.abs(raw[6]-2);
  values.push({r,raw})
 }
 if(values.length<6)return [];
 return values.map(({r,raw})=>{
  const components=raw.map((x,i)=>rankPct(values.map(v=>v.raw[i]),x));
  const parts=components.map((p,i)=>p*weights[i]/100);
  return {r,components,parts,total:parts.reduce((a,b)=>a+b,0)}
 }).sort((a,b)=>b.total-a.total)
}
export function perPerson(get,s,y){
 const x=yearData(s,y);
 if(!finite(x)||s?.phase==='schedule'||!s?.unit.startsWith('CAD')||s.unit.includes('/'))return x;
 const pop=yearData(get(s.region,'population'),y);
 return pop>0?x/pop:null;
}
const annualLabel=(s,y)=>s?.basis==='fiscal'||s?.basis==='demographic'?y+'–'+String(Number(y)+1):y;
function layer(root,ctx,data,geo){
 const {fmt,t,lang,view,params}=ctx, regionNames=regions(lang), get=matrix(data.series);
 const label=s=>s?.['label_'+lang]||s?.key||'';
 const compact=new Intl.NumberFormat(lang+'-CA',{notation:'compact',maximumFractionDigits:2});
 const pretty=(v,u)=>!finite(v)?'—':(Math.abs(v)>=1e6?compact.format(v):fmt(v,v&&Math.abs(v)<.01?8:2))+' '+(u||'');
 const exact=(v,u,derived=false)=>finite(v)?fmt(v,derived&&Math.abs(v)>=.0001?4:20)+' '+(u||''):'—';
 const signed=(v,u)=>(v>0?'+':'')+pretty(v,u);
 const defaultKey='net_debt_gdp';
 const options=Object.fromEntries(data.series.filter(s=>s.observations?.length&&s.key!=='maturity_plan'&&(view!=='map'||s.scope!=='capital')).map(s=>[s.key,label(s)]));
 const pref='anatole:eco:comparison:v1';
 const saved=view==='compare'?read(pref,{}):{};
 const st={region:Object.hasOwn(names,params.get('region'))?params.get('region'):'QC',key:defaultKey,tab:0,years:10,y:null,person:false,base:false,mode:'level',sort:1,...saved};
 if(Object.hasOwn(names,params.get("region")))st.region=params.get("region");
 if(!Object.hasOwn(names,st.region))st.region='QC';
 if(!Object.hasOwn(options,st.key))st.key=Object.keys(options)[0];
 st.picked=Array.isArray(st.picked)?st.picked.filter(r=>codes.includes(r)).slice(0,6):['QC','ON','BC'];
 st.keys=Array.isArray(st.keys)?st.keys.filter(k=>options[k]).slice(0,5):[st.key,'real_gdp_growth','balance_gdp'].filter(k=>options[k]);
 const years=k=>Array.from(new Set(data.series.filter(s=>s.key===k&&s.scope!=='federal').flatMap(s=>s.observations.map(r=>r[0])))).sort((a,b)=>b-a);
 const listY=ys=>Object.fromEntries(ys.map(y=>['y'+y,y]));
 const getVal=(s,y)=>st.person?perPerson(get,s,y):yearData(s,y);
 const unit=s=>st.person&&s?.phase!=='schedule'&&s?.unit.startsWith('CAD')&&!s.unit.includes('/')?s.unit+t('/hab.','/person'):s?.unit==='CAD/family'?t('CAD/famille','CAD/family'):s?.unit==='CAD2017/person'?t('CAD 2017/hab.','2017 CAD/person'):s?.unit;
 const sourceOf=s=>s?source(s.source_url,(s.published_at||s.as_of||'Source')+' · '+(s.scope==='capital'?capitals[s.region]:s.region)+(s.stale?t(' · archive',' · stale'):'')):'—';
 const colors=keys=>keys.map(k=>regionColor(k));
 const legend=k=>chip(regionNames[k],0,regionColor(k));
 const regLink=r=>`<a href="${queryView('province',{region:r})}">${legend(r)}</a>`;
 const method=s=>!s?'':[
  ({calendar:t('année civile','calendar year'),fiscal:t('exercice débutant en','fiscal year beginning'),demographic:t('juillet–juin','July–June'),maturity:t('échéance','maturity')})[s.basis],
  ({actual:t('réalisé','actual'),estimate:t('estimation','estimate'),budget:t('budget','budget'),projection:t('projection','projection'),schedule:t('échéancier partiel','partial schedule')})[s.phase],
  ({federal:t('administration fédérale','federal government'),provincial:t('administration provinciale ou territoriale','provincial or territorial government'),economy:t('économie','economy'),capital:capitals[s.region]})[s.scope]
 ].filter(Boolean).join(' · ');
 const choice=(name,label,checked)=>`<label><input type="checkbox" name="${name}" ${checked?'checked':''}>${label}</label>`;
 const horizon=()=>select('years',t('Historique','History'),Object.fromEntries([1,3,5,10,20].map(n=>[n,n+t(n===1?' an':' ans',n===1?' year':' years')])),st.years);
 const per=()=>choice('person',t('Par habitant (montants)','Per capita (amounts)'),st.person);
 const chooseRegion=()=>select('region',t('Administration','Jurisdiction'),['map','index'].includes(view)?Object.fromEntries(codes.map(k=>[k,regionNames[k]])):regionNames,st.region);
 const empty=t('Pas d’observation compatible dans ce périmètre.','No comparable observation in this scope.');
 const disclaimer=`<small>${t('Source : Statistique Canada. Adaptation et calculs d’Anatole. Les exercices sont repérés par leur première année. Les ratios par habitant utilisent la population au 1er juillet. Le gouvernement fédéral est affiché séparément du classement des provinces et territoires.','Source: Statistics Canada. Adapted and calculated by Anatole. Fiscal years use the opening year. Per capita measures use July 1 population. The federal government is excluded from regional rankings.')} ${data.stale?t('Dernier relevé conservé · mise à jour en attente.','Saved observations · refresh pending.'):''} ${e(data.checked_at?.slice(0,10))}</small>`;
 let csv=[];
 function detail(s,y){
  if(!s)return empty;
  if(s.phase==='schedule')return '<h3>'+e(label(s))+'</h3>'+table([s.as_of?t('Exercice clos en mars','Fiscal year ending March'):t('Année','Year'),s.unit],s.observations.map(([y,x])=>[y,fmt(x)]))+sourceOf(s);
  const v=getVal(s,y),prev=getVal(s,y-1),d=finite(v)&&finite(prev)?v-prev:null,u=unit(s);
  const val=x=>e(exact(x,u,st.person));
  const rows=s.observations.filter(([a])=>a>y-st.years&&a<=y).map(([a])=>[a,getVal(s,a)]);
  const vs=rows.map(r=>r[1]).filter(finite);
  if(!vs.length)return empty;
  return `<h3>${e(label(s))} · ${e(annualLabel(s,y))}</h3>
   <div class="stats">${stat(s.phase==='actual'?t('Observation','Observation'):method(s),pretty(v,u),exact(v,u,st.person))}${stat(t('Précédente','Previous'),pretty(prev,u),annualLabel(s,y-1))}${stat(t('Variation','Change'),signed(d,u==='%'?'pp':u),prev>0?signed(change(v,prev),'%'):'')}${stat(t('Moyenne','Average'),pretty(avg(vs),u),vs.length+' obs.')}</div>
   <div id="detail-line"></div><small>${e(method(s))} · ${sourceOf(s)}</small>
   <details><summary>${t('Historique et sources','History and sources')}</summary>${table([t('Période','Period'),unit(s)],rows.slice().reverse().map(([a,v])=>[annualLabel(s,a),val(v)]))}</details>`
 }
 function history(s,y){
  if(!s||s.phase==='schedule')return;
  const rows=s.observations.filter(([a])=>a>y-st.years&&a<=y).map(([a])=>[a,getVal(s,a)]);
  if(rows.length>=2)plot(root.querySelector('#detail-line'),rows,[regionNames[s.region]+' · '+label(s)],ctx,{
   area:true,exportNames:[label(s)],unit:unit(s),period:a=>annualLabel(s,a),colors:colors([s.region]),
   phase:s.phase==='estimate'?t('Estimation','Estimate'):'',
   bars:['net_debt','gross_debt','balance','revenue','expenses','maturities'].includes(s.key)
  })
 }
 function rank(s,y){
  if(!s||s.phase==='schedule'||s.region==='CA'||!finite(getVal(s,y)))return '—';
  const v=codes.map(r=>get(r,s.key)).filter(q=>q&&q.scope===s.scope&&q.basis===s.basis&&q.phase===s.phase).map(q=>getVal(q,y)).filter(finite);
  return v.length>1?(1+v.filter(x=>x>getVal(s,y)).length)+' / '+v.length:'—'
 }
 function profile(){
  const r=st.region, reg=regionNames[r], tab=st.tab;
  const tabs=lang==='fr'?["Vue d’ensemble","Économie","Population et immigration","Marché du travail","Immobilier et construction","Finances publiques","Dette et obligations","Budget et projections","Actualités","Sources officielles"]:["Overview","Economy","Population and immigration","Labour","Housing and construction","Public finances","Debt and bonds","Budgets and projections","News","Official sources"];
  const extra=view==='province'&&(tab===1||tab===0&&capitals[r])?['real_gdp_per_capita','capital_inflation','capital_basket']:[];
  const list=[...(view==='finance'||tab===0?groups[5]:groups[tab]||[]),...extra].map(k=>get(r,k)).filter(Boolean);
  if(list.length&&!list.some(v=>v.key===st.key))st.key=list[0].key;
  const s=get(r,st.key);
  const lines=list.map(z=>{
   const y=z.phase==='schedule'?z.observations[0][0]:last(z)[0],u=unit(z),v=getVal(z,y),p=getVal(z,y-1),d=finite(v)&&finite(p)?v-p:null;
   return [label(z),annualLabel(z,y),pretty(v,u),pretty(p,u),signed(d,u==='%'?'pp':u),p>0?signed(change(v,p),'%'):'—',pretty(avg(z.observations.filter(([a])=>a>y-st.years&&a<=y).map(([a])=>getVal(z,a)).filter(finite)),u),rank(z,y),method(z),z.source_url]
  });
  const heads=[t('Indicateur','Indicator'),t('Période','Period'),t('Dernière','Latest'),t('Précédente','Previous'),'Δ','Δ %',t('Moyenne','Mean'),t('Rang ↓','Rank ↓'),t('Périmètre','Basis'),t('Source','Source')];
  csv=[heads,...lines];
  const listHtml=lines.length?table(heads,lines.map((row,i)=>[`<button data-phase="${e(list[i].phase)}" data-metric="${e(list[i].key)}" aria-pressed="${st.key===list[i].key}">${e(row[0])}</button>`,...row.slice(1,-1).map(e),sourceOf(list[i])])):empty;
  const regData=data.series.filter(z=>z.region===r);
  const sources=[...new Set(regData.map(x=>x.source_url))].map(url=>source(url,regData.filter(v=>v.source_url===url).map(label).join(' · '))).join('<br>');
  const link=`<a href="/taux-obligations/marches?view=wall&region=${r}">${t('Mur des échéances','Maturity wall')} →</a>`;
  const plans=regData.filter(z=>['projection','budget'].includes(z.phase));
  const special=tab===9?sources:tab===8?'<div data-press role="status">…</div>':tab===7?
   `${plans.length?plans.map(z=>`<p>${e(label(z))} · ${e(annualLabel(z,last(z)[0]))} · ${e(pretty(last(z)[1],z.unit))} · ${sourceOf(z)}</p>`).join(''):t('Consultez le budget officiel pour les prévisions. Elles sont exclues des résultats observés.','See the official budget for forecasts. They are excluded from observed figures.')}<div data-budget></div>`:'';
  root.innerHTML=`<section class="panel"><div class="controls">${chooseRegion()}${horizon()}${per()}<button data-export>CSV ↓</button></div>
   ${view==='province'?`<nav>${tabs.map((tab,i)=>`<button data-tab="${i}" aria-pressed="${i===st.tab}">${tab}</button>`).join('')}</nav>`:''}
   <h2>${e(reg)} · ${view==='finance'?tabs[5]:tabs[tab]}</h2>
   ${extra.length&&capitals[r]?`<p>${capitals[r]} · ${t('IPC et seuil annuel du panier de la famille de référence dans la capitale seulement. La mesure du panier situe le seuil de pauvreté, pas le budget moyen.','CPI and annual market basket threshold for the reference family in the capital only. The threshold is a poverty line, not an average budget.')} <a href="${queryView('index',{region:r})}">${t('Indice territorial','Territorial index')} →</a></p>`:''}
   ${special||`${listHtml}${link}`}
   ${tab===6?`<a href="/taux-obligations/marches?view=registry&region=${r}">${t('Registre des titres','Security register')}</a>`:''}
   ${disclaimer}</section>
   ${!special&&s?`<section class="panel" id="detail">${detail(s,last(s)[0])}</section>`:''}`;
  if(!special&&s)history(s,last(s)[0]);
  if(!special&&(view==='finance'||tab===6)){
   const plan=get(r,'maturity_plan');
   if(plan)root.insertAdjacentHTML('beforeend',`<section class="panel">${detail(plan)}<p>${t('Échéancier des comptes publics à la date indiquée. Données distinctes du registre, à ne pas additionner. Les années regroupées sont exclues.','Official fiscal schedule as of the date shown. Do not add it to the register. Multi-year buckets excluded.')}</p></section>`);
   const box=document.createElement('section');box.className='panel';
   box.innerHTML='<h3>'+t('Échéancier des titres en CAD','CAD debt schedule')+'</h3><p role="status">'+t('Lecture du registre…','Reading the register…')+'</p>';
   root.append(box);
   ctx.api('/canada/public-finance/maturities').then(rows=>{
    if(!box.isConnected)return;
    const z=Array.isArray(rows)&&rows.find(v=>v.region===r);
    box.innerHTML=z?detail(z):'<p>'+t('Encours insuffisants dans le registre pour chiffrer cette région.','Insufficient outstanding amounts in this region.')+'</p>';
    box.innerHTML+='<p>'+link+'</p>'
   })
  }
  if(tab===8)regionNews(root.querySelector('[data-press]'),r);
  if(tab===7)budget(root.querySelector('[data-budget]'),r)
 }
 async function regionNews(box,r){
  if(!box)return;
  const feed=['CA','YT','NT','NU'].includes(r)?null:await ctx.api('/discovery/provincial-macro?lang='+lang+'&region='+r);
  const items=(feed?.latest_releases||[]).slice(0,10);
  box.innerHTML=items.length?items.map(a=>`<p>${e(a.published_at?.slice(0,10))} · ${source(a.source_url,a.title)}</p>`).join(''):`<p>${empty} <a href="/actualites">${t('Actualités','News')}</a></p>`
 }
 async function budget(box,r){
  if(!box)return;
  const info=['CA','YT','NT','NU'].includes(r)?null:await ctx.api('/fixed-income/provinces/'+r);
  box.innerHTML=source(data.budget_urls?.[r],t('Budget officiel','Official budget'))+`<p>${info?.borrowing_program_amount!=null?e(pretty(info.borrowing_program_amount,'CAD'))+' · '+e(info.fiscal_year):''}</p>${r==='CA'?source('https://budget.canada.ca/',t('Budget fédéral','Federal budget')):(info?.source_urls||[]).map(u=>source(u,t('Finances publiques','Public finances'))).join(' · ')}`
 }

 function mapView(){
  if(st.region==='CA')st.region='QC';
  const ys=years(st.key);
  if(!ys.includes(st.y))st.y=ys[0];
  const y=st.y;
  const calc=r=>{const s=get(r,st.key),v=getVal(s,y),p=getVal(s,y-1);return st.mode==='level'?v:finite(v)&&finite(p)?v-p:null};
  const values=codes.map(calc).filter(finite);
  const lo=Math.min(...values),hi=Math.max(...values);
  const unit0=unit(codes.map(r=>get(r,st.key)).find(Boolean));
  const u=st.mode==='delta'&&unit0==='%'?'pp':unit0;
  const colour=x=>!finite(x)?'#8994a6':x===0?'#ffe1a3':'hsl(196 74% '+(85-57*(hi===lo ? .5 : (x-lo)/(hi-lo)))+'%)';
  const sorted=codes.slice().sort((a,b)=>!finite(calc(a))?1:!finite(calc(b))?-1:st.sort*(calc(b)-calc(a)));
  const desc=r=>regionNames[r]+' · '+annualLabel(get(r,st.key),y)+' · '+options[st.key]+' · '+exact(calc(r),u,st.person||st.mode==='delta');
  const heads=[t('Région','Region'),(st.mode==='delta'?'Δ ':'')+options[st.key]+' · '+(u||''),t('Période','Period'),t('Rang','Rank'),t('Source','Source')];
  csv=[heads,...sorted.map(r=>[r,calc(r),y,st.mode==='level'?rank(get(r,st.key),y):null,get(r,st.key)?.source_url])];
  root.innerHTML=`<section class="panel"><nav><a href="${queryView('map',{layer:'private',region:st.region})}">${t('Marchés privés','Private Markets')}</a></nav><div class="controls">${select('key',t('Indicateur','Indicator'),options,st.key)}
   ${select('y',t('Année','Year'),listY(ys),'y'+y)}${select('mode',t('Affichage','Display'),{level:t('Niveau','Level'),delta:t('Variation annuelle','Annual change')},st.mode)}${per()}</div>
   <div class="grid geography"><div class="canvas">
   ${geo?`<svg viewBox="0 0 1000 ${geo.height}" class="geo" role="group" aria-label="Canada">${codes.map(r=>`<path role="button" tabindex="0" aria-label="${e(desc(r))}" aria-pressed="${r===st.region}" data-region="${r}" fill="${colour(calc(r))}" d="${e(geo.paths[r])}"><title>${e(desc(r))}</title></path>`).join('')}${codes.map(k=>`<text x="${regionLabel[k][0]}" y="${regionLabel[k][1]}">${k}</text>`).join('')}</svg>`:empty}
   <div class="legend">${values.length?Array.from(new Set([lo,(lo+hi)/2,hi,...(values.includes(0)?[0]:[])])).sort((a,b)=>a-b).map(v=>`<span><i class="swatch" style="background:${colour(v)}"></i>${e(pretty(v,u))}</span>`).join(''):''}<span><i class="swatch" style="background:#8994a6"></i>${t('Non disponible','Unavailable')}</span></div>
   <output data-geo-tip aria-live="polite">${e(desc(st.region))}</output>
   <div class="controls coastal">${['NB','PE','NS','NL'].map(k=>`<button data-coast="${k}" aria-label="${e(regionNames[k])}" aria-pressed="${st.region===k}">${k}</button>`).join('')}</div>
   <p><button data-expand aria-label="${t('Plein écran','Fullscreen')}">⛶</button> <small>Natural Earth · 1:50m</small></p></div>
   <div><div class="controls">${chooseRegion()}${horizon()}</div><p>${regLink(st.region)} · <a href="${queryView('compare',{region:st.region})}">${t('Comparer','Compare')}</a></p>${detail(get(st.region,st.key),y)}</div></div>
   <div class="controls"><button data-sort>${t('Trier','Sort')} ↕</button><button data-export>CSV ↓</button></div>
   ${table(heads,sorted.map(r=>[regLink(r),e(pretty(calc(r),u)),annualLabel(get(r,st.key),y),st.mode==='level'?rank(get(r,st.key),y):'—',sourceOf(get(r,st.key))]))}
   <small>${t('Classement décroissant des niveaux disponibles, sans jugement de qualité.','Descending rank of available levels, not a quality assessment.')}</small>${disclaimer}</section>`;
  for(const button of root.querySelectorAll('[data-coast]')){
   button.onclick=()=>{st.region=button.dataset.coast;render();root.querySelector('[data-coast="'+st.region+'"]')?.focus({preventScroll:true})};
  }
  for(const path of root.querySelectorAll('[data-region]')){
   const r=path.dataset.region;
   path.onfocus=path.onpointerenter=()=>root.querySelector('[data-geo-tip]').textContent=desc(r);
   path.onclick=()=>location.assign('/canada/observatoire?view=province&region='+r);
   path.onkeydown=ev=>{if(['Enter',' '].includes(ev.key)){ev.preventDefault();path.onclick()}}
  }
  history(get(st.region,st.key),y)
 }
 function indexView(){
  if(capitals[st.region]){
   const all=data.territorial_index||[],ys=[...new Set(all.map(x=>x.year))].sort((a,b)=>b-a);
   if(!ys.includes(st.y))st.y=ys[0];
   const rows=all.filter(x=>x.year===st.y).sort((a,b)=>b.score-a.score), heads=[t('Territoire','Territory'),t('Indice','Index'),...axes[lang==='en'?1:0].slice(0,6)];
   heads[3]=t('Chômage ↓','Unemployment ↓');
   heads[4]=t('Dette / PIB ↓','Debt / GDP ↓');
   csv=[heads,...rows.map(x=>[x.region,x.score,...x.components])];
   root.innerHTML=`<section class="panel"><div class="controls">${chooseRegion()}${select('y',t('Millésime','Year'),listY(ys),'y'+st.y)}${horizon()}<button data-export>CSV ↓</button></div>
   <h2>${t('Indice territorial','Territorial index')} · ${e(st.y)} · ${rows.length}/3</h2>
   <p>${t('Échelle distincte de −1 à +1. Six indicateurs complets par territoire sont requis. L’IPC de la capitale ne décrit pas le territoire.','Separate scale from −1 to +1. Six complete indicators required in all territories. Capital city CPI does not represent the territory.')}</p>
   ${rows.length?table(heads,rows.map(x=>[regLink(x.region),fmt(x.score,3),...x.components.map(v=>fmt(v))])):empty}
   <div id="timeline"></div>
   <p>${t('Pour chaque indicateur, moyenne de deux comparaisons (+1 favorable, 0 égal, −1 défavorable). Croissance du PIB réel, chômage et dette nette/PIB inversés, solde/PIB, croissance de la population et de l’investissement nominal. Poids respectifs 20, 20, 20, 15, 10, 10 sur 95. Le petit groupe rend les rangs sensibles aux révisions.','Each indicator averages two comparisons (+1 favourable, 0 equal, −1 adverse). Real GDP growth, inverse unemployment and net debt/GDP, balance/GDP, population growth and nominal investment growth. Weights 20, 20, 20, 15, 10, 10 out of 95. The small peer group is sensitive to revisions.')}</p>${disclaimer}</section>`;
   const lines=ys.filter(y=>y<=st.y&&y>st.y-st.years).reverse().map(y=>[y,...rows.map(x=>all.find(r=>r.region===x.region&&r.year===y)?.score)]);
   if(lines.length>1)plot(root.querySelector('#timeline'),lines,rows.map(x=>regionNames[x.region]),ctx,{colors:colors(rows.map(x=>x.region)),domain:[-1,1]});
   return
  }
  const ys=years('net_debt_gdp').filter(y=>scores(get,y).length);
  if(!ys.includes(st.y))st.y=ys[0];
  const rows=scores(get,st.y),current=rows.find(v=>v.r===st.region),a=axes[lang==='en'?1:0];
  const lines=ys.slice(0,st.years).reverse().map(y=>[y,scores(get,y).find(v=>v.r===st.region)?.total]);
  const heads=[t('Région','Region'),'Anatole /100',...a];
  csv=[heads,...rows.map(v=>[v.r,v.total,...v.parts])];
  root.innerHTML=`<section class="panel"><div class="controls">${chooseRegion()}${select('y',t('Millésime','Year'),listY(ys),'y'+st.y)}${horizon()}<button data-export>CSV ↓</button></div>
   <h2>${t('Indice interne Anatole','Internal Anatole index')} · ${e(st.y)} · ${rows.length}/10 provinces</h2>
   <a href="${queryView('index',{region:'YT'})}">${t('Comparer les trois territoires','Compare the three territories')} →</a>
   ${current?`<div class="grid"><article>${stat(regionNames[current.r],fmt(current.total,1)+' / 100',t('Rang','Rank')+' '+(rows.indexOf(current)+1)+' / '+rows.length)}${radar(a,[current.components],colors([st.region]))}</article>
   <article><h3>${t('Contribution par rapport au milieu du classement','Contribution relative to midrank')}</h3>
   ${table(['',t('Poids','Weight'),'Pts','Δ'],a.map((n,i)=>[e(n),weights[i]+' %',fmt(current.parts[i]),fmt(current.parts[i]-weights[i]/2)]))}
   <div id="timeline"></div></article></div>`:`<p class="notice">${t('Couverture insuffisante. Les capitales ne remplacent pas les territoires pour l’IPC.','Insufficient coverage. Capital city CPI is not a territorial CPI.')}</p>`}
   ${table(heads,rows.map(v=>[regLink(v.r),fmt(v.total,1),...v.parts.map(x=>fmt(x,1))]))}
   <details><summary>${t('Méthode, poids et limites','Method, weights and limits')}</summary>
   ${t('Pour chaque millésime, rang centile avec ex æquo au rang moyen, de 0 à 100, parmi au moins six régions complètes. PIB réel en croissance (20 %), chômage inversé (20 %), dette nette/PIB inversée (20 %), solde/PIB (15 %), croissance démographique (10 %), croissance de la formation de capital nominale (10 %), proximité de l’inflation à 2 % (5 %). Moyenne pondérée. Les ratios budgétaires sont ceux de l’exercice ouvert dans l’année. Le groupe varie selon la couverture. Ce score relatif ne constitue ni une notation de crédit ni une prévision.','Annual percentile rank with average ties, 0 to 100, for at least six fully covered regions. Real GDP growth (20%), inverse unemployment (20%), inverse net debt/GDP (20%), balance/GDP (15%), population growth (10%), nominal capital formation growth (10%) and inflation proximity to 2% (5%). Weighted mean. Fiscal ratios refer to the fiscal year starting that year. Peer coverage may vary. Neither a credit rating nor a forecast.')}
   </details>${disclaimer}</section>`;
  if(current&&lines.length>1)plot(root.querySelector('#timeline'),lines,[regionNames[st.region]],ctx,{domain:[0,100],unit:'/ 100',colors:colors([st.region])})
 }
 function compare(){
  const checks=(list,options,type,max)=>Object.entries(options).map(([k,v])=>`<label><input type="checkbox" data-set="${type}" value="${e(k)}" ${list.includes(k)?'checked':list.length>=max?'disabled':''}>${e(v)}</label>`).join('');
  const picked=st.picked;
  const rows=[],series=[];
  const scoresByYear=years('net_debt_gdp').map(y=>[y,scores(get,y)]).find(([,ls])=>picked.length&&picked.every(r=>ls.some(v=>v.r===r)));
  for(const k of st.keys){
   const list=picked.map(r=>get(r,k));
   const ys=years(k).filter(y=>list.length&&list.every(s=>finite(getVal(s,y)))&&list.every(s=>s.basis===list[0].basis&&s.scope===list[0].scope&&s.phase===list[0].phase&&s.unit===list[0].unit)).slice(0,st.years).reverse();
   const raw=ys.map(y=>[y,...list.map(s=>getVal(s,y))]);
   const data=st.base?base100(raw):raw;
   series.push({k,data,u:st.base?'Base 100':unit(list[0]),list});
   rows.push(...data.map(x=>[k,st.base?'Base 100':unit(list[0]),...x]))
  }
  csv=[['Key','Unit','Year',...picked],...rows];
  root.innerHTML=`<section class="panel"><h2>${t('Jusqu’à six régions','Up to six regions')}</h2><div class="controls">${checks(picked,Object.fromEntries(codes.map(k=>[k,regionNames[k]])),'picked',6)}</div>
  <details><summary>${t('Choisir les indicateurs (5 maximum)','Select indicators (up to 5)')}</summary><div class="controls">${checks(st.keys,options,'keys',5)}</div></details>
  <div class="controls">${horizon()}${per()}${choice('base','Base 100',st.base)}<button data-save>${t('Enregistrer','Save')}</button><button data-export>CSV ↓</button></div>
  <span role="status"></span><small>${t('Périodes communes seulement. La base 100 commence à la première date commune strictement positive.','Aligned periods only. Base 100 starts at the first strictly positive common date.')}</small>
  ${disclaimer}</section>
  ${series.map(({k,data,u,list},i)=>`<section class="panel"><h2>${e(options[k])} · ${e(u)}</h2>${data.length?`<p class="muted">${e(method(list[0]))} · ${e(annualLabel(list[0],data[0][0]))} → ${e(annualLabel(list[0],data.at(-1)[0]))}</p><div id="compare-${i}"></div>${table([t('Période','Period'),...picked.map(r=>regionNames[r])],data.slice().reverse().map(([y,...vs])=>[annualLabel(list[0],y),...vs.map((x,i)=>e(exact(x,'',st.base||st.person))+(st.base?'':'<br><small>'+t('Rang','Rank')+' '+rank(list[i],y)+'</small>'))]))}<p>${list.map(sourceOf).join(' · ')}</p>`:empty}</section>`).join('')}
  ${scoresByYear?`<section class="panel"><h2>Radar · Anatole ${scoresByYear[0]}</h2><div class="legend">${picked.map(legend).join('')}</div>${radar(axes[lang==='en'?1:0],picked.map(r=>scoresByYear[1].find(v=>v.r===r).components),colors(picked))}</section>`:''}`;
  series.forEach(({data,u,list},i)=>{
   if(!data.length)return;
   const box=root.querySelector('#compare-'+i);
   box.nextElementSibling.querySelectorAll('th').forEach((th,j)=>{if(j)th.innerHTML=legend(picked[j-1])});
   if(data.length>1)plot(box,data,picked.map(r=>regionNames[r]),ctx,{
    unit:u,colors:colors(picked),codes:picked,exportNames:picked,period:y=>annualLabel(list[0],y),
    phase:list[0].phase==='estimate'?t('Estimation','Estimate'):''
   })
  })
 }
 function render(){
  if(view==='map')mapView();else if(view==='compare')compare();else if(view==='index')indexView();else profile();
 }
 if(view==='compare'&&codes.includes(params.get('region'))&&!st.picked.includes(st.region))st.picked=[st.region,...st.picked].slice(0,6);
 root.onchange=event=>{
  const el=event.target,k=el.dataset.set;
  if(k){st[k]=el.checked?[...st[k],el.value]:st[k].filter(x=>x!==el.value)}
  else if(el.name==='y')st.y=Number(el.value.slice(1));
  else if(el.name)st[el.name]=el.type==='checkbox'?el.checked:el.name==='years'?+el.value:el.value;
  else return;
  const name=el.name;
  const expanded=root.querySelector('details[open]')!=null;
  render();if(expanded&&view==='compare')root.querySelector('details').open=true;
  if(name)root.querySelector('[name="'+name+'"]')?.focus({preventScroll:true});
 };
 root.onclick=event=>{
  const b=event.target.closest('button');if(!b)return;
  if(b.hasAttribute('data-export'))return download(csv,'Anatole-'+view);
  if(b.hasAttribute('data-save')){
   root.querySelector('[role=status]').textContent=save(pref,st)?t('Préférences enregistrées sur cet appareil.','Saved on this device.'):t('Stockage indisponible.','Storage unavailable.');return
  }
  if(b.dataset.tab!=null)st.tab=Number(b.dataset.tab);
  else if(b.dataset.metric)st.key=b.dataset.metric;
  else if(b.hasAttribute('data-sort'))st.sort*=-1;
  else return;
  render();if(b.dataset.metric)root.querySelector('#detail')?.scrollIntoView({block:'start'})
 };
 render()
}
async function privateMap(root,{api,t,lang,params}){
 const periods=['1M','3M','6M','YTD','1Y','3Y','5Y','MAX'];
 const p={period:periods.includes(params.get('period'))?params.get('period'):'MAX',sector:params.get('sector')||''};
 const [d,geo,ui,visual]=await Promise.all([
  api('/private-markets/map?'+new URLSearchParams({...p,lang})),api('/canada/boundaries'),import('./pm-ui.mjs'),import('./pm-visual.mjs')
 ]);
 const home=ui.link(queryView('map'),t('Finances publiques','Public finances'));
 if(!d?.meta){root.innerHTML=home+' · '+t('Marchés privés indisponibles','Private markets unavailable');return}
 const c={...ui.context(lang),p};
 if(codes.includes(params.get('region')))p.province=params.get('region');
 const layer=await visual.map(c,d,geo||{});
 root.innerHTML=`<section class="panel"><nav>${home}${c.more('method')}</nav>
 <h2>${t('Marchés privés','Private Markets')}</h2>
 <form class="controls"><input type="hidden" name="view" value="map"><input type="hidden" name="layer" value="private">
 ${select('region',c.l('province'),regions(lang),p.province)}
 ${select('period',t('Période','Period'),Object.fromEntries(periods.map(k=>[k,k.replace(/(\d)Y/,'$1'+t('A','Y'))])),p.period)}
 ${select('sector',c.l('sector'),{'':t('Tous','All'),...Object.fromEntries(d.meta.sectors.map(x=>[x,x]))},p.sector)}
 <button>${t('Appliquer','Apply')}</button></form>
 <small>${t('Couverture partielle','Partial coverage')} · ${c.date(d.meta.start)} – ${c.date(d.meta.end)} · ${t('Mise à jour','Updated')} ${c.date(d.meta.updated_at)}</small>
 ${layer.replace('class="pm-grid"','class="grid"').replace('class="pm-geo"','class="geo pm-geo"')}</section>`;
 visual.bind(root,c,d);
}

export async function mount(root,ctx){
 if(ctx.view==='map'&&ctx.params.get('layer')==='private')return privateMap(root,ctx);
 const [data,geo]=await Promise.all([ctx.api('/canada/public-finance'),ctx.view==='map'?ctx.api('/canada/boundaries'):null]);
 if(!data?.series?.length)throw Error('Missing official series');
 layer(root,ctx,data,geo)
}
