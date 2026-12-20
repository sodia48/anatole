import {select,table,field,escape as e,stat,source,finite,read,save} from './eco-utils.mjs';
import {matrix,scores,regions} from './eco-finance.mjs';
const days=(a,b)=>(Date.parse(a)-Date.parse(b))/86400000;
export function premium(offer,ref){
 if(!finite(offer.nominal_rate)||offer.status!=='current'||offer.term_months!==60||offer.rate_type!=='fixed'||!ref?.history?.length||ref.freshness==='stale')return null;
 const d=offer.fetched_at?.slice(0,10);
 const x=ref.history.findLast(([day])=>day<=d);
 return x&&finite(x[1])&&days(d,x[0])<=4?[x[0],x[1],(offer.nominal_rate-x[1])*100]:null
}
async function shopping(root,ctx){
 const {api,t,fmt,lang}=ctx;
 const labels={Policy:t('Directeur','Policy'),Prime:t('Préférentiel','Prime'),'5Y':'Canada 5Y',Mortgage5Y:t('Affiché · fixe 5 ans','Posted · 5Y fixed'),Mortgage:t('Nouveaux prêts hypothécaires non assurés','New uninsured mortgages'),MortgageInsured:t('Hypothèques assurées','Insured mortgages'),Loans:t('Prêts personnels','Personal loans'),'3M':t('Bon 3 mois','3-month bill'),'6M':t('Bon 6 mois','6-month bill'),'1Y':t('Bon 1 an','1-year bill')};
 const [quotes,offers]=await Promise.all([api('/fixed-income/references'),api('/shopping/mortgages')]);
 const data=quotes?.series||{};
 const cards=Object.entries(labels).filter(([k])=>finite(data[k]?.latest)).map(([k,n])=>stat(n,fmt(data[k].latest,3)+' %',data[k].date+(data[k].freshness==='stale'?t(' · archive',' · stale'):'')));
 const m=offers?.offers||[];
 root.innerHTML=`<section class="panel"><h2>${t('Banque du Canada · repères statistiques','Bank of Canada · statistics')}</h2>
 <div class="stats">${cards.join('')||t('Séries indisponibles','Series unavailable')}</div>
 <details><summary>${t('Sources des repères','Benchmark sources')}</summary><div class="legend">${Object.keys(labels).filter(k=>data[k]?.url).map(k=>source(data[k].url,labels[k])).join('')}</div></details></section>
 <section class="panel"><h2>${t('Offres commerciales · hypothèques','Commercial mortgage offers')}</h2>
 <p>${t('Écart indicatif des offres fixes à 5 ans sur le Canada 5 ans, dernière observation au plus tard le jour de collecte (4 jours maximum). Conditions, assurance et frais diffèrent. Les moyennes ne sont pas des offres.','Indicative 5Y fixed offer spread over the 5Y Canada yield observed on or before retrieval (4 days maximum). Conditions, insurance and fees vary. Averages are not offers.')}</p>
 ${m.length?table([t('Produit','Product'),t('Taux nominal','Nominal rate'),t('Collecte','Retrieved'),'Canada 5Y',t('Écart · pb','Spread · bp'),t('Conditions','Conditions')],m.map(x=>{
  const h=premium(x,data['5Y']);return [source(x.source_url,x.institution+' · '+x['name_'+lang]),fmt(x.nominal_rate,3)+' %',e(x.fetched_at?.slice(0,10))+(x.status==='stale'?t(' · archive',' · stale'):''),h?fmt(h[1])+' % · '+e(h[0]):'—',h?fmt(h[2]):'—',e(x['eligibility_'+lang])]
 })):t('Aucune offre vérifiée disponible.','No verified offers available.')}<a href="/assistant">${t('Mon parcours Magasiner','My shopping journey')}</a></section>`
}
const key='anatole:alerts:macro:v1';
const stats=['inflation','unemployment','real_gdp_growth','net_debt_gdp','score'];
const dates=['budget','issue','auction','maturity','decision'],plain=['change','normal','inverse'];
const stale=row=>row?.stale||row?.freshness==='stale'||row?.freshness==='unavailable';
export function evaluate(rule,input,now){
 const {kind:k,region:r,tenor}=rule;
 const {rates,finance,issues,auctions,calendar,events}=input;
 const points=rates?.[tenor]?.history;
 let x,date,unit='%',active=null,tag;
 if(stats.includes(k)){
  if(stale(finance))return null;
  const get=matrix((finance?.series||[]).filter(row=>!stale(row)));
  if(k==='score'){
   const end=get(r,'net_debt_gdp')?.observations?.at(-1)?.[0];
   for(let y=end;y>=end-3;y--){
    const current=scores(get,y).find(a=>a.r===r),prev=scores(get,y-1).find(a=>a.r===r);
    if(current&&prev){x=current.total-prev.total;date=y;unit='Δ';break}
   }
  }else [date,x]=get(r,k)?.observations.at(-1)||[]
 }else if(k==='yield'||k==='bps'){
  if(stale(rates?.[tenor]))return null;
  [date,x]=points?.at(-1)||[];
  if(k==='bps'){const prev=points?.at(-2)?.[1];unit='bp';x=finite(x)&&finite(prev)?(x-prev)*100:null}
 }else if(k==='inverse'||k==='normal'){
  if(stale(rates?.['2Y'])||stale(rates?.['10Y']))return null;
  const two=new Map(rates?.['2Y']?.history);
  const last=rates?.['10Y']?.history?.filter(([d])=>two.has(d)).slice(-2);
  if(last?.length===2&&last.every(([d,v])=>finite(v)&&finite(two.get(d)))){
   [date,x]=last[1];x=(x-two.get(date))*100;unit='bp';
   const prev=last[0][1]-two.get(last[0][0]);
   active=k==='inverse'?x<0&&prev>=0:x>=0&&prev<0
  }
 }else if(k==='decision'||k==='change'){
  if(stale(events))return null;
  const v=(k==='decision'?events?.upcoming?.find(a=>days(a.date,now)>=0):events?.decisions?.filter(a=>a.date<=now).sort((a,b)=>b.date.localeCompare(a.date))[0]);
  if(v&&!stale(v)){date=v.date;x=k==='decision'?days(date,now):v.change_bps;unit=k==='decision'?'d':'bp';if(finite(x))active=k==='decision'?x<=rule.level:x!==0&&days(now,date)<=7}
 }else{
  const upcoming=k==='maturity'||k==='auction';
  const rows=k==='auction'?auctions?.filter(x=>!stale(x)).map(x=>[x.auction_date,x.isin||x.term]):k==='budget'?calendar?.filter(v=>!stale(v)&&v.kind==='budget'&&v.region===r).map(a=>[a.day,r]):issues?.filter(v=>!stale(v)&&v.jurisdiction===r).map(v=>[k==='maturity'?v.maturity_date:v.issue_date,v.isin||v.cusip||v.issuer]);
  const all=rows?.filter(([d])=>d&&days(d,now)*(upcoming?1:-1)>=0).sort(([a],[b])=>a.localeCompare(b)*(upcoming?1:-1));
  if(all?.length){
   date=all[0][0];x=Math.abs(days(date,now));unit='d';active=x<=rule.level;
   tag=[...new Set(all.filter(([d])=>d===date).map(([,v])=>v).filter(Boolean))].sort().join(', ')
  }
 }
 if(!finite(x))return null;
 // Keep decimal boundaries inclusive after subtracting rates and converting to basis points.
 x=Math.round(x*1e8)/1e8;
 if(active===null)active=rule.dir==='above'?x>=rule.level:x<=rule.level;
 // A countdown changes every day, but the event is the same. Thresholds rearm on exit only.
 const token=dates.includes(k)||plain.includes(k)?[date,tag].join('|'):'threshold';
 return {date,x,active,unit,tag,token:active?token:''}
}
export function configureAlertFields(el){
 const k=el.kind.value;
 el.region.parentElement.hidden=![...stats,'budget','issue','maturity'].includes(k);
 el.tenor.parentElement.hidden=!['yield','bps'].includes(k);
 el.days.parentElement.hidden=!dates.includes(k);
 el.level.parentElement.hidden=el.dir.parentElement.hidden=dates.includes(k)||plain.includes(k);
 for(const field of [el.region,el.tenor,el.days,el.level,el.dir])field.disabled=field.parentElement.hidden
}
async function alerts(root,ctx){
 const {t,fmt,api,lang}=ctx;
 const kinds={yield:t('Rendement (%)','Yield (%)'),bps:t('Variation de rendement (pb)','Yield change (bp)'),inverse:t('Inversion 2–10','2–10 inversion'),normal:t('Normalisation 2–10','2–10 normalization'),change:t('Taux directeur modifié · 7 j','Policy rate change · 7 days'),decision:t('Décision à venir','Next decision'),issue:t('Nouvelle émission','New issue'),auction:t('Adjudication à venir','Upcoming auction'),maturity:t('Échéance à venir','Upcoming maturity'),budget:t('Budget publié','Budget published'),inflation:t('Inflation annuelle (%)','Annual inflation (%)'),unemployment:t('Chômage annuel (%)','Annual unemployment (%)'),real_gdp_growth:t('Croissance annuelle du PIB réel (%)','Annual real GDP growth (%)'),net_debt_gdp:t('Dette nette / PIB (%)','Net debt / GDP (%)'),score:t('Variation du score annuel','Annual score change')};
 const all=regions(lang),terms=['1M','3M','6M','1Y','2Y','3Y','5Y','7Y','10Y','Long'];
 let busy=false;
 root.innerHTML=`<section class="panel"><form class="controls">
 ${select('kind',t('Surveiller','Monitor'),kinds,'yield')}${select('region',t('Région','Region'),all,'QC')}${select('tenor',t('Échéance','Term'),Object.fromEntries(terms.map(x=>[x,x])),'10Y')}${select('dir',t('Condition','Condition'),{above:'≥',below:'≤'},'above')}${field('level',t('Seuil','Threshold'),3,-10000,10000)}${field('days',t('Fenêtre (jours)','Window (days)'),7,0,365,1)}<button class="primary">${t('Ajouter','Add')}</button>
 </form><div class="controls"><button data-notify>${t('Notifications du navigateur','Browser notifications')}</button><a href="/alertes">${t('Mes autres alertes','My other alerts')}</a></div>
 <p class="muted">${t('Règles locales vérifiées toutes les cinq minutes pendant l’ouverture de cette page. Derniers relevés disponibles, parfois différés. Pour les événements, date la plus proche dans la fenêtre. Les avis budgétaires couvrent les publications recensées.','Local rules checked every five minutes while this page is open. Latest available observations, possibly delayed. Closest event in window. Budget monitoring covers recorded releases.')}</p><p role="status"></p></section><section class="panel" data-list></section>`;
 const form=root.querySelector('form'),el=form.elements,msg=root.querySelector('[role=status]'),box=root.querySelector('[data-list]');
 const rules=()=>{const a=read(key,[]);return Array.isArray(a)?a.filter(x=>x&&Object.hasOwn(kinds,x.kind)):[]};
 form.onchange=()=>configureAlertFields(el);form.onchange();
 const saveRules=a=>{if(!save(key,a))msg.textContent=t('Enregistrement impossible.','Unable to save.')};
 async function run(){
  if(busy||!root.isConnected)return;
  const list=rules();
  if(!list.length){box.textContent=t('Aucune alerte macro sur cet appareil.','No macro alerts on this device.');return}
  busy=true;box.setAttribute('aria-busy','true');
  try{
   const need=(...ks)=>list.some(x=>ks.includes(x.kind));
   const [rates,f,i,a,c,d]=await Promise.all([need('yield','bps','inverse','normal')&&api('/fixed-income/rates'),need(...stats)&&api('/canada/public-finance'),need('maturity','issue')&&api('/fixed-income/registry'),need('auction')&&api('/fixed-income/auctions'),need('budget')&&api('/fixed-income/publications'),need('change','decision')&&api('/fixed-income/decisions')]);
   if(!root.isConnected)return;
   if(JSON.stringify(list)!==JSON.stringify(rules())){setTimeout(run,0);return}
   const now=new Date().toLocaleDateString('sv-SE',{timeZone:'America/Toronto'});
   const rows=list.map((r,index)=>{
    const h=e([kinds[r.kind],r.tenor,r.region,plain.includes(r.kind)?'':dates.includes(r.kind)?r.level+' d':(r.dir==='above'?'≥':'≤')+' '+r.level].join(' '));
    const obs=evaluate(r,{rates:rates?.series,finance:f,issues:i?.issues,auctions:a?.auctions,calendar:c?.events,events:d},now);
    const state=obs?.active?t('Déclenchée','Triggered'):obs?t('Veille','Watching'):t('En attente de données à jour','Awaiting current data');
    const detail=obs?fmt(obs.x)+' '+obs.unit+' · '+obs.date+' '+(obs.tag||''):'';
    if(obs&&!obs.active)r.token='';
    if(obs?.active&&r.token!==obs.token&&window.Notification?.permission==='granted'){
     try{new Notification('Anatole · '+kinds[r.kind],{body:detail,tag:'eco-'+r.id});r.token=obs.token}catch{msg.textContent=t('Affichage dans la page uniquement.','In-page notifications only.')}
    }
    return [h,state,e(detail),`<button data-delete="${index}">${t('Retirer','Remove')}</button>`]
   });
   saveRules(list);
   box.innerHTML=table([t('Règle','Rule'),t('État','Status'),t('Observation','Observation'),''],rows)
  }finally{busy=false;box.removeAttribute('aria-busy')}
 }
 root.querySelector('[data-notify]').onclick=async()=>{
  const ok=window.Notification&&await Notification.requestPermission()==='granted';
  msg.textContent=ok?t('Notifications permises.','Notifications allowed.'):t('Affichage dans la page uniquement.','In-page notifications only.');run()
 };
 form.onsubmit=ev=>{
  ev.preventDefault();const k=el.kind.value;
  if(k==='score'&&el.region.value==='CA'){msg.textContent=t('Choisissez une région pour le score.','Choose a region for the score.');return}
  const item={kind:k,region:el.region.parentElement.hidden?'':el.region.value,tenor:el.tenor.parentElement.hidden?'':el.tenor.value,dir:el.dir.parentElement.hidden?'':el.dir.value,level:plain.includes(k)?null:dates.includes(k)?+el.days.value:+el.level.value};
  const id=JSON.stringify(item),a=rules();
  if(a.some(x=>x.id===id)){msg.textContent=t('Règle déjà enregistrée.','Already saved.');return}
  msg.textContent='';saveRules([...a,{...item,id}]);run()
 };
 box.onclick=ev=>{if(ev.target.hasAttribute('data-delete')){saveRules(rules().filter((_,i)=>i!==+ev.target.dataset.delete));run()}};
 const timer=setInterval(()=>{if(root.isConnected)run();else clearInterval(timer)},300000);
 await run()
}
export async function mount(root,ctx){return ctx.view==='shopping'?shopping(root,ctx):alerts(root,ctx)}
