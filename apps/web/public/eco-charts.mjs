import {avg,change,finite,escape as e,select,source,stat,table,values} from './eco-utils.mjs';
import {corr,plot,base100} from './eco-plot.mjs';

export const pairs=[['Policy','CPI'],['Policy','Unemployment'],['5Y','Mortgage5Y'],['Mortgage','Housing'],['Policy','Prices'],['Policy','Insolvencies'],['Policy','Consumption'],['10Y','Growth'],['CA-US-10Y','CADUSD'],['Business','Investment']];
export const month=d=>+d.slice(0,4)*12+Number(d.slice(5,7))-1;
const iso=m=>Math.floor(m/12)+'-'+String(1+m%12).padStart(2,'0');
function names(t){
 return {Policy:t('Taux directeur','Policy rate'),CPI:t('Inflation annuelle','Annual CPI'),Unemployment:t('Chômage','Unemployment'),Employment:t('Emploi','Employment'),Housing:t('Mises en chantier · rythme annualisé','Housing starts · annual rate'),Prices:t('Indice des prix des logements neufs','New housing price index'),Insolvencies:t('Insolvabilités commerciales','Business insolvencies'),Consumption:t('Consommation réelle','Real consumption'),Growth:t('PIB réel · variation trimestrielle','Real GDP · quarterly change'),Investment:t('Investissement privé réel','Real private investment'),Retail:t('Ventes au détail réelles','Real retail sales'),Business:t('Crédit aux entreprises','Business lending'),Mortgage:t('Hypothèques non assurées','Uninsured mortgages'),Mortgage5Y:t('Fixe affiché 5 ans','Posted fixed 5Y'),'2Y':'Canada 2Y','5Y':'Canada 5Y','10Y':'Canada 10Y','CA-US-10Y':'CA − US 10Y',CADUSD:'CAD/USD','10Y-2Y':'10Y − 2Y',RealGDP:t('PIB réel','Real GDP'),Prime:t('Préférentiel','Prime')}
}
const periods={daily:1,weekly:1,monthly:1,quarterly:3,annual:12};
function ordered(s){
 const days=new Map();
 for(const [d,n] of s?.history||[]){
  if(!finite(n)||typeof d!=='string'||!/^\d{4}-(0[1-9]|1[0-2])(-\d{2})?$/.test(d))continue;
  const date=d.length===7?d+'-01':d;
  if(!finite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)continue;
  days.set(date,days.has(date)&&days.get(date)!==n?null:n)
 }
 return [...days].filter(([,n])=>finite(n)).sort(([a],[b])=>a<b?-1:1)
}
export function aggregate(s,step=1,close=false){
 const buckets=new Map();
 const cadence=periods[s?.frequency];
 if(!cadence||step%cadence)return buckets;
 for(const [d,n] of ordered(s)){
  const m=month(d),k=m-m%step;
  if(!buckets.has(k))buckets.set(k,new Map());
  const b=buckets.get(k);
  const p=m-m%cadence;
  if(!b.has(p))b.set(p,[]);
  b.get(p).push(n)
 }
 const map=new Map();
 for(const [k,g] of buckets){
  if(g.size*cadence!==step||(!['daily','weekly'].includes(s.frequency)&&[...g.values()].some(v=>v.length>1)))continue;
  const a=[...g.values()].flat();
  map.set(k,close?a.at(-1):avg(a))
 }
 return map
}
export function align(a,b,lag=0,step=Math.max(periods[a?.frequency]||1,periods[b?.frequency]||1),includeGaps=false){
 if(!Number.isInteger(lag)||![1,3,12].includes(step)||lag%step)return [];
 const x=aggregate(a,step),y=aggregate(b,step),out=[];
 if(!x.size||!y.size)return out;
 const end=Math.min(Math.max(...x.keys())+lag,Math.max(...y.keys()));
 for(let m=Math.max(Math.min(...x.keys())+lag,Math.min(...y.keys()));m<=end;m+=step){
  if(includeGaps||(x.has(m-lag)&&y.has(m)))out.push([iso(m),x.get(m-lag)??null,y.get(m)??null])
 }
 return out
}
export function growth(series){
 const g=ordered(series);
 const history=g.flatMap(([d,v],i)=>i&&month(d)-month(g[i-1][0])===3&&g[i-1][1]>0?[[d,change(v,g[i-1][1])]]:[]);
 return {...series,frequency:'quarterly',history,unit:'%',latest:history.at(-1)?.[1],date:history.at(-1)?.[0]}
}
export function returns(a,b,fx=false){
 const x=aggregate(a,1,true),y=aggregate(b,1,true),points=[];
 for(const [k,n] of y){
  if(!(x.has(k)&&x.has(k-1)&&y.get(k-1)>0))continue;
  const dx=fx?change(x.get(k),x.get(k-1)):x.get(k)-x.get(k-1);
  if(finite(dx))points.push([iso(k),dx,change(n,y.get(k-1))])
 }
 return points
}
const valid=p=>p.filter(r=>r.slice(1).every(finite)).map(r=>r.slice(1));
export function rolling(rows,n){
 return rows.map(([d],i)=>[d,i<n-1?null:corr(valid(rows.slice(i-n+1,i+1)),n)])
}
function provenance(s,n,t){
 return source(s?.url,n)+' · '+e(s?.source||'—')+' · '+e(s?.date||s?.history?.at(-1)?.[0]||'—')+' · '+(s?.freshness==='stale'?t('archive','stale'):t('dernière observation','last observation'))
}
function transmission(root,ctx,data,events){
 const {fmt,t}=ctx,L=names(t);
 let v={a:'Policy',b:'CPI',lag:'0',years:'10',mode:'dual',window:'12'},offset=0;
 root.innerHTML=`<section class="panel"><div class="controls">${select('pair',t('Explorer une relation','Explore a relationship'),Object.fromEntries(pairs.map(([a,b],i)=>[i,L[a]+' × '+L[b]])),0)}<a href="/canada/observatoire?view=compare">${t('Comparer les provinces','Compare provinces')}</a></div><form class="controls"></form></section><section class="panel" data-plots></section>`;
 const form=root.querySelector('form'),out=root.querySelector('[data-plots]'),pair=root.querySelector('[name=pair]');
 function controls(){
  form.innerHTML=select('a',t('A · gauche','A · left'),L,v.a)+select('b',t('B · droite','B · right'),L,v.b)+select('lag',t('Avance de A (mois)','Lead of A (months)'),{0:0,3:3,6:6,12:12,24:24},v.lag)+select('years',t('Années','Years'),{1:1,3:3,5:5,10:10,20:20,100:'Max'},v.years)+select('mode',t('Échelle','Scale'),{dual:t('Double axe','Dual axis'),base:'Base 100'},v.mode)+select('window',t('Fenêtre (obs.)','Window (obs.)'),{6:6,12:12,24:24,36:36},v.window)
 }
 function show(){
  const a=data[v.a],b=data[v.b],rows=align(a,b,+v.lag,undefined,true);
  if(!rows.length){out.innerHTML=t('Aucune période commune disponible.','No common period available.')+' '+provenance(a,L[v.a],t)+' · '+provenance(b,L[v.b],t);return}
  const step=Math.max(periods[a.frequency],periods[b.frequency]);
  const m=Math.max(0,rows.length-1-offset),count=12*Number(v.years)/step;
  const clip=rows.slice(Math.max(0,m-count+1),m+1),n=+v.window,matched=valid(clip);
  const windowed=rolling(rows.slice(Math.max(0,m-count-n+2),m+1),n).slice(-clip.length);
  const base=v.mode==='base',points=base?base100(clip):clip;
  const notes=events.map(({date})=>iso(month(date)-month(date)%step));
  out.innerHTML=`<div class="controls"><button data-back ${m<count?'disabled':''}>← ${t('Plus tôt','Earlier')}</button><button data-next ${offset===0?'disabled':''}>${t('Plus tard','Later')} →</button><strong>${clip[0][0]} — ${clip.at(-1)[0]}</strong></div><div class="viz"></div>
  <p class="muted">${step===3?t('Trimestres · premier mois','Quarters · first month'):t('Mois','Months')} · ${t('Moyenne des observations disponibles à la fréquence la plus lente. Dernière période parfois partielle. A précède B de','Mean of available observations at the slower frequency. Latest period may be partial. A leads B by')} ${v.lag} ${t('mois.','months.')} ${base?t('Base à la première paire strictement positive.','Base at first strictly positive pair.'):''}</p>
  <p>${t('Pointillés · décisions BdC connues. Zones grisées · récessions canadiennes de 2008 et 2020.','Dashed · known BoC decisions. Shading · Canadian recessions in 2008 and 2020.')} ${source('https://cdhowe.org/council/business-cycle-council/','C.D. Howe')}</p>
  <div class="stats">${stat(t('Corrélation des niveaux','Level correlation'),fmt(corr(matched),3),matched.length+'/'+clip.length+' '+t('paires · min. 6','pairs · min. 6'))}${stat(t('Mobile','Rolling'),fmt(windowed.at(-1)?.[1],3),n+' '+t('périodes consécutives','consecutive periods'))}</div>
  ${matched.length<clip.length?`<small>${t('Les lacunes ne sont pas comblées. Le calcul mobile reprend après une fenêtre complète.','No gaps are filled. Rolling calculations resume after a complete window.')}</small>`:''}
  <div class="viz"></div><p class="notice">${t('Pearson sur les valeurs d’origine. Tendances communes et révisions possibles. Une corrélation ne démontre aucune causalité.','Pearson on original values. Common trends and revisions are possible. Correlation does not establish causality.')}</p>
  <p>${provenance(a,L[v.a],t)}</p><p>${provenance(b,L[v.b],t)}</p>`;
  const [chart,seriesPlot]=out.querySelectorAll('.viz');
  plot(chart,points,[v.a,v.b].map(k=>L[k]+(base?'':' · '+data[k].unit)),ctx,{dual:!base,step,unit:base?"Base 100":"",annotations:notes,recessions:[['2008-10','2009-05'],['2020-02','2020-04']]});
  plot(seriesPlot,windowed,[t('Corrélation mobile','Rolling correlation')],ctx,{domain:[-1,1],step});
  out.querySelector('[data-back]').onclick=()=>{offset+=Math.min(m-count+1,Math.ceil(count/2));show()};
  out.querySelector('[data-next]').onclick=()=>{offset=Math.max(0,offset-Math.ceil(count/2));show()}
 }
 pair.onchange=()=>{[v.a,v.b]=pairs[+pair.value];offset=0;controls();show()};
 form.onchange=()=>{v=values(form);pair.selectedIndex=pairs.findIndex(([a,b])=>v.a===a&&v.b===b);offset=0;show()};
 controls();show()
}
export function signals(data){
 // Quarter-start keys. Monthly and daily series get one mean per full quarter.
 const rules=[['10Y-2Y','< 0',0,x=>x<0],['Unemployment','Δ ≥ 0.3 pp',1,x=>x>=.3],['Employment','Δ < 0',1,x=>x<0],['RealGDP','Δ < 0',1,x=>x<0],['Retail','Δ < 0',1,x=>x<0],['Housing','Δ < 0',1,x=>x<0],['Insolvencies','Δ 1Y > 0',4,x=>x>0],['Business','Δ ≥ 0.25 pp',1,x=>x>=.25],['CPI','< 1% / > 3%',0,x=>x<1||x>3],['Investment','Δ < 0',1,x=>x<0]];
 const a=rules.map(([k])=>aggregate(data[k],3));
 const dates=[...new Set(a.flatMap(x=>[...x.keys()]))].sort((x,y)=>x-y);
 return dates.map(d=>{
  const items=rules.map(([k,label,n,fn],i)=>{
   const val=a[i].get(d),before=n?a[i].get(d-3*n):null;
   const delta=n?val-before:val;
   return {k,label,val,before,bad:finite(delta)?fn(Math.round(delta*1e8)/1e8):null}
  });
  const valid=items.filter(x=>x.bad!==null),hits=valid.filter(x=>x.bad).length;
  const ratio=hits/valid.length;
  return {date:iso(d),items,hits,n:valid.length,ratio,state:valid.length<8?null:ratio<.3?0:ratio<.5?1:ratio<.7?2:3}
 })
}
function monitor(root,ctx,data){
 const {t,fmt}=ctx,L=names(t);
 const states=[t('Expansion','Expansion'),t('Vigilance','Watch'),t('Ralentissement','Slowdown'),t('Contraction','Contraction')];
 const all=signals(data).filter(x=>x.state!==null),latest=all.at(-1);
 if(!latest)throw Error('No comparable quarters');
 root.innerHTML=`<div class="stats">${stat(t('Lecture Anatole','Anatole reading'),states[latest.state],latest.date)}${stat(t('Signaux de tension','Stress signals'),latest.hits+' / '+latest.n,t('Trimestre · premier mois','Quarter · first month'))}</div><section class="panel">
 <div class="viz"></div>${table([t('Indicateur','Indicator'),t('Valeur','Value'),t('Précédent','Previous'),t('Critère','Criterion'),t('Tension','Stress')],latest.items.map(({k,label,val,before,bad})=>[source(data[k]?.url,L[k]),fmt(val)+' '+e(data[k]?.unit),fmt(before)+' '+e(data[k]?.unit),label,bad===null?'—':bad?t('Oui','Yes'):t('Non','No')]))}
 <p>${t('Moyennes trimestrielles, variation sur le trimestre sauf insolvabilités sur un an. Même poids par signal observable. Au moins huit séries. Vigilance à 30 %, ralentissement à 50 %, contraction à 70 % de tensions. Règles descriptives internes, sensibles aux révisions et aux dates de publication. Aucune probabilité de récession.','Quarterly means, quarter-over-quarter change except insolvencies year over year. Equal weights across at least eight available signals. Watch at 30%, slowdown at 50%, contraction at 70% stressed. Internal descriptive rules subject to revisions and release lags. No recession probability.')}</p></section>`;
 plot(root.querySelector('.viz'),all.slice(-48).map(x=>[x.date,x.ratio*100]),[t('Tensions (%)','Stress (%)')],ctx,{area:true,domain:[0,100],step:3})
}
export function reactions(asset,events){
 const hist=asset?.history||[];
 return events.map(({date,change_bps,url})=>{
  const i=hist.findIndex(([d])=>d===date);
  return [source(url,date),change_bps,i>0&&Date.parse(date)-Date.parse(hist[i-1][0])<=4*86400000?change(hist[i][1],hist[i-1][1]):null]
 })
}
async function focus(root,ctx,data,events){
 const {params,fmt,t,api}=ctx,L=names(t);
 const raw=params.get('ticker')?.toUpperCase()||'';
 const ticker=/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(raw)?raw:'';
 root.innerHTML=`<section class="panel"><form class="controls"><input type="hidden" name="view" value="focus"><label>${t('Symbole complet, par ex. RY.TO','Exact symbol, e.g. RY.TO')}<input name="ticker" required maxlength="20" value="${e(ticker)}"></label><button class="primary">${t('Comparer','Compare')}</button></form><div data-results></div></section>`;
 if(!ticker)return;
 const result=root.querySelector('[data-results]');result.textContent=t('Lecture des clôtures…','Loading closes…');
 const x=await api('/canada/macro-prices?ticker='+encodeURIComponent(ticker));
 if(!x?.history?.length){result.textContent=t('Cours réels indisponibles pour ce symbole.','Real prices unavailable for this symbol.');return}
 const keys=['Policy','2Y','5Y','10Y','CPI','CADUSD'],a=keys.map(k=>returns(data[k],x,k==='CADUSD'));
 result.innerHTML=`<p>${provenance(x,ticker,t)}</p>${select('indicator',t('Série','Series'),Object.fromEntries(keys.map((k,i)=>[i,L[k]])),0)}<div class="viz"></div>
 ${table([t('Série','Series'),t('Mois','Months'),t('Corrélation','Correlation')],keys.map((k,i)=>[source(data[k]?.url,L[k]),a[i].length,fmt(corr(valid(a[i])),3)]))}
 <p>${t('Clôtures mensuelles en devise du titre, hors dividendes. Variations des taux et de l’inflation en points, change en %. Dernier mois parfois partiel. Réactions du jour de décision depuis la clôture précédente, sans attribution causale.','Month-end closes in trading currency, excluding dividends. Rates and CPI changes in points, FX in %. Last month may be partial. Decision-day moves from previous close, with no causal attribution.')}</p>
 ${table([t('Décision','Decision'),'Δ bp',ticker+' %'],reactions(x,events).map(([d,b,n])=>[d,fmt(b),fmt(n)]))}`;
 const q=result.querySelector('select');
 q.onchange=()=>plot(result.querySelector('.viz'),a[q.value],[L[keys[q.value]]+(+q.value===5?' %':' Δ pp'),ticker+' %'],ctx,{dual:true});
 q.onchange()
}
export async function mount(root,ctx){
 const [r,d,s,c]=await Promise.all([ctx.api('/fixed-income/references'),ctx.api('/canada/economic-series'),ctx.view==='focus'?null:ctx.api('/fixed-income/spreads'),ctx.view==='monitor'?null:ctx.api('/fixed-income/decisions')]);
 const data={...r?.series,...d?.series,...s?.series};
 data.Growth=growth(data.RealGDP);
 return ({transmission,monitor,focus})[ctx.view](root,ctx,data,c?.decisions||[])
}
