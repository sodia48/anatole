import {priceBond,solveYield,mortgage,ladder,due,scenarios,shock} from './eco-math.mjs';
import {plot,slope} from './eco-plot.mjs';
import {escape as e,field,select,values,stat,table,source,finite,change,read,period} from './eco-utils.mjs';
import {regions,matrix} from './eco-finance.mjs';

export function configureRiskFields(el){
 const useRate=el.mode.value==='rate';
 el.price.disabled=el.price.parentElement.hidden=useRate;
 el.yieldPct.disabled=el.yieldPct.parentElement.hidden=!useRate
}
function setup(root,{t},body,draw){
 root.innerHTML=`<section class="panel"><h2>${t("Hypothèses","Assumptions")}</h2><p class="notice">${t('Simulation en CAD · Modifiez les hypothèses illustratives. Hors fiscalité, frais et défaut.','CAD simulation · Edit illustrative assumptions. Excludes tax, fees and default.')}</p><form><div class="controls">${body}</div><button class="primary">${t('Calculer','Calculate')}</button></form></section><h2>${t("Résultats simulés","Simulated results")}</h2><div class="result" aria-live="polite"></div>`;
 const form=root.querySelector('form'),result=root.querySelector('.result');
 function render(){
  result.innerHTML='';
  if(form.elements.mode)configureRiskFields(form.elements);
  if(form.checkValidity()){
   try{draw(values(form),result,form);return}catch(err){if(!(err instanceof RangeError))throw err}
  }
  result.innerHTML='<p class="notice">'+t('Vérifiez les hypothèses et les durées.','Check assumptions and terms.')+'</p>'
 }
 form.onsubmit=ev=>{ev.preventDefault();render()};
 form.onchange=render;render();return form
}
function risk(root,ctx){
 const {t,fmt}=ctx,price=t('Prix propre','Clean price'),yieldName=t('Rendement à échéance','Yield to maturity');
 setup(root,ctx,select('mode',t('Entrée','Input'),{rate:yieldName,price},'rate')+
 field('face',t('Nominal (CAD)','Face value (CAD)'),1000,1,1e10)+field('coupon','Coupon (%)',4,0,100)+field('years',t('Années depuis le dernier coupon jusqu’au terme','Years from last coupon to maturity'),5,0.5,60,0.5)+
 select('freq',t('Coupons par an','Coupons per year'),{1:1,2:2,4:4,12:12},2)+field('elapsed',t('Période courue (%)','Elapsed period (%)'),0,0,99.999)+field('yieldPct',yieldName+' (%)',4,-10,100)+field('price',price,1000,.01,1e12),
 (v,out)=>{
  v.frequency=+v.freq;v.elapsed/=100;
  if(v.mode==='price')v.yieldPct=solveYield(v,v.price);
  if(!finite(v.yieldPct))throw RangeError();
  const b=priceBond(v);
  const items=[[price,b.clean],[t('Prix plein','Dirty price'),b.dirty],[t('Intérêts courus','Accrued interest'),b.accrued],[yieldName+' (%)',v.yieldPct],[t('Rendement courant (%)','Current yield (%)'),b.current],['Macaulay',b.mac],[t('Duration modifiée','Modified duration'),b.modified],[t('Convexité','Convexity'),b.convexity],['DV01 · CAD',b.dv01]];
  const a=Array.from({length:25},(_,i)=>{const bp=i*25-300;return [bp,priceBond({...v,yieldPct:v.yieldPct+bp/100}).dirty]});
  out.innerHTML=`<div class="stats">${items.map(([k,x])=>stat(k,fmt(x,4))).join('')}</div><section class="panel"><h2>${t('Sensibilité du prix plein · choc en pb','Dirty price sensitivity · shock in bp')}</h2><div class="viz"></div>${table([t('Choc','Shock'),t('Prix plein','Dirty'),t('Écart CAD','CAD change'),'Δ %'],a.map(([bp,x])=>[bp,fmt(x),fmt(x-b.dirty),fmt(change(x,b.dirty))]))}
 <p>${t('Coupon fixe, remboursement au pair, périodes régulières. Le taux nominal est composé à la fréquence du coupon. Prorata couru saisi, hors conventions de calendrier. DV01 en valeur absolue au premier ordre. Le graphique réévalue tous les flux.','Fixed coupons, par repayment and regular periods. Nominal rate compounded at coupon frequency. Enter the elapsed fraction manually, excluding day-count adjustments. DV01 is a first-order magnitude. The chart reprices all cash flows.')}</p></section>`;
  const xLabel=t('Choc (pb)','Shock (bp)');
  plot(out.querySelector('.viz'),a,[t('Prix plein','Dirty price')],ctx,{unit:'CAD',colors:['var(--fi-curve)'],interval:25,xLabel,period:x=>fmt(x)+' '+t('pb','bp')})
 })
}
function renewal(root,ctx){
 const {t,fmt}=ctx,comp={2:t('Fixe · semestriel','Fixed · semi-annual'),12:t('Variable · mensuel','Variable · monthly')};
 setup(root,ctx,field('balance',t('Solde (CAD)','Balance (CAD)'),250000,1,1e9)+field('old',t('Taux en cours (%)','Current rate (%)'),3,0,50)+select('c',t('Contrat actuel','Current contract'),comp,2)+field('fixed',t('Nouveau taux fixe (%)','New fixed rate (%)'),4,0,50)+field('variable',t('Nouveau taux variable (%)','New variable rate (%)'),4.25,0,50)+field('years',t('Amortissement restant (ans)','Remaining amortization (years)'),20,1,50,1)+field('term',t('Terme (ans)','Term (years)'),5,1,50,1)+select('freq',t('Fréquence','Frequency'),{12:t('Mensuel','Monthly'),24:t('Bimensuel','Twice a month'),26:t('Aux deux semaines','Biweekly'),52:t('Hebdomadaire','Weekly')},12),
 (v,out)=>{
 const labels=[t('Actuel','Current'),t('Fixe','Fixed'),t('Variable','Variable')];
 const a=[v.old,v.fixed,v.variable].map((r,i)=>mortgage(v.balance,r,v.years,+v.freq,v.term,[+v.c,2,12][i]));
 const diff=a.map(x=>x.annual-a[0].annual);
 out.innerHTML=`<div class="stats">${a.map((x,i)=>stat(labels[i]+' · '+fmt([v.old,v.fixed,v.variable][i],6)+' %',fmt(x.payment)+' CAD',i?'Δ '+(diff[i]>0?'+':'')+fmt(diff[i]/12)+' CAD / '+t('mois','month'):v.freq+' × / '+t('an','year'))).join('')}</div><section class="panel">${table(['CAD',...labels],[[t('Paiement','Payment'),a.map(x=>x.payment)],[t('Écart mensuel moyen','Monthly equivalent change'),diff.map(x=>x/12)],[t('Écart annuel','Annual change'),diff],[t('Intérêts sur le terme','Term interest'),a.map(x=>x.interest)],[t('Intérêts supplémentaires','Additional interest'),a.map(x=>x.interest-a[0].interest)],[t('Solde final','End balance'),a.map(x=>x.remaining)]].map(([n,row])=>[n,...row.map(x=>fmt(x))]))}
 <p>${t('Taux constants sur le terme, versements ordinaires de fin de période, sans accélération. Le scénario actuel prolonge le taux existant. Capitalisation semestrielle pour le fixe et mensuelle pour le variable, à vérifier au contrat.','Rates held constant over the term, standard end-of-period payments, no acceleration. Current scenario extends the existing rate. Semi-annual compounding for fixed and monthly for variable, subject to contract.')}</p><a href="/canada/observatoire?view=shopping">${t('Comparer aux repères bancaires','Compare with banking benchmarks')}</a></section>`
 })
}
function cashflows(root,ctx){
 const {t,fmt}=ctx,income=ctx.view==='income';
 const plan=income?field('rate',t('Coupon au pair (%)','Par coupon (%)'),4,0,100)+field('target',t('Objectif mensuel','Monthly target'),500,0,1e9):field('n',t('Obligations','Bonds'),5,1,30,1)+field('renew',t('Taux au renouvellement (%)','Renewal rate (%)'),3,0,100)+'<label><input name="roll" type="checkbox"> '+t('Renouveler pour un an','Roll for one year')+'</label><div data-rungs></div>';
 const now=new Date().toISOString().slice(0,10);
 setup(root,ctx,field('capital',t('Capital initial (CAD)','Principal (CAD)'),100000,1,1e10)+field('years',t('Horizon (ans)','Horizon (years)'),5,1,50,1)+select('freq',t('Coupons par an','Coupons per year'),{1:1,2:2,4:4,12:12},2)+`<label>${t('Date de départ','Start date')}<input required name="start" type="date" min="1900-01-01" max="2200-01-01" value="${now}"></label>`+field('sweep',t('Placement des coupons (%)','Reinvestment rate (%)'),3,0,100)+'<label><input name="reinvest" type="checkbox"> '+t('Réinvestir les coupons','Reinvest coupons')+'</label>'+plan,
 (v,out,f)=>{
  let rungs=[{year:v.years,weight:1,rate:v.rate}];
  if(!income){
   const box=f.querySelector('[data-rungs]');
   if(box.dataset.count!==v.n+'-'+v.years){
    box.dataset.count=v.n+'-'+v.years;
    box.innerHTML=Array.from({length:v.n},(_,i)=>`<div class="controls">${field('y'+i,t('Année','Year')+' #'+(i+1),Math.ceil((i+1)*v.years/v.n),1,50,1)}${field('w'+i,t('Poids','Weight'),v['w'+i]??1,.01,1e6)}${field('r'+i,'Coupon %',v['r'+i]??4,0,100)}</div>`).join('');
    v=values(f)
   }
   rungs=Array.from({length:v.n},(_,i)=>({year:v['y'+i],rate:v['r'+i],weight:v['w'+i]}))
  }
  const rows=ladder({...v,rungs,frequency:+v.freq}),last=rows.at(-1),year=rows[0].coupon*v.freq;
  const flow=[t('Coupons','Coupons'),t('Capital rendu','Principal returned'),t('Renouvelé','Rolled'),t('Intérêts composés','Reinvestment gains')];
  const a=rows.map(x=>[due(v.start,x.month),x.coupon,x.principal,x.rolled,x.gain]);
  out.innerHTML=`<div class="stats">${stat(t('Mois moyen','Average month'),fmt(year/12))}${stat(t('Trimestre moyen','Average quarter'),fmt(year/4))}${stat(t('Coupons · an 1','Year 1 coupons'),fmt(year))}${income?stat(t('Capital requis','Required capital'),v.rate>0?fmt(v.target*1200/v.rate):'—'):''}${stat(t('Total versé','Paid out'),fmt(last.received))}${stat(t('Réinvesti à terme','Reinvested at end'),fmt(last.reserve))}</div>
 <section class="panel"><p>${t('Moyennes de la première année. Obligations au pair avec rendement égal au coupon, poids relatifs. Les dates simulées ci-dessous ne sont pas ajustées pour les congés. Seuls les coupons sont placés au taux de réinvestissement.','First-year averages. Par bonds yielding their coupon, with relative weights. Simulated dates below have no holiday adjustments. Only coupons earn the reinvestment rate.')}</p><div class="viz"></div><div class="viz"></div>${table(['Date',...flow.map(n=>n+' · CAD')],a.map(([d,...v])=>[period(d,t,false,'short'),...v.map(x=>fmt(x))]))}</section>`;
  const charts=out.querySelectorAll('.viz');
  const opts={unit:'CAD',period:d=>period(d,t,false,'short')};
  plot(charts[0],a.map(([d,c,,,g])=>[d,c,g]),[flow[0],flow[3]],ctx,{...opts,colors:['var(--fi-curve)','var(--fi-interest)']});
  plot(charts[1],a.map(([d,,p,r])=>[d,p,r]),flow.slice(1,3),ctx,{...opts,colors:['var(--fi-return)','var(--fi-renew)']})
 })
}
function scenarioNames(t){
 return {moderate:t('Récession modérée','Moderate recession'),severe:t('Récession sévère','Severe recession'),persistent:t('Inflation persistante','Persistent inflation'),cuts:t('Baisse rapide','Rapid cuts'),hikes:t('Hausse rapide','Rapid hikes'),soft:t('Atterrissage en douceur','Soft landing'),custom:t('Personnalisé','Custom')}
}
async function shocks(root,ctx){
 const {t,fmt,api,lang}=ctx;
 const [data,quotes]=await Promise.all([api('/canada/public-finance'),api('/fixed-income/rates?history=false')]);
 const rate=quotes?.series||{},get=matrix(data?.series||[]);
 const labels=[t('Directeur','Policy'),'Canada 10Y',t('Croissance du PIB réel','Real GDP growth'),'Inflation',t('Chômage','Unemployment'),t('Impôts','Taxes'),t('Dépenses','Expenses'),t('Croissance démographique','Population growth'),t('Refinancement · repère CA 5Y','Refinancing · CA 5Y proxy')];
 const keys=['Policy','10Y','real_gdp_growth','inflation','unemployment','taxes','expenses','population_growth','5Y'];
 const amount=i=>i===5||i===6;
 const inputs=keys.map((_,i)=>field('x'+i,labels[i]+(amount(i)?' Δ %':' Δ pp'),scenarios.moderate[i],-50,50)).join('');
 const form=setup(root,ctx,select('region',t('Région','Region'),regions(lang),'CA')+select('scenario',t('Hypothèse','Assumption'),scenarioNames(t),'moderate')+inputs+field('maturing',t('Montant à renouveler uniquement (CAD)','Only principal due for renewal (CAD)'),0,0,1e13),
 (v,out)=>{
  const refs=keys.map(k=>{
   if(['Policy','10Y','5Y'].includes(k))return [rate[k]?.date,rate[k]?.latest,rate[k]?.url];
   const s=get(v.region,k);
   return [...(s?.observations.at(-1)||[]),s?.source_url]
  });
  const base=refs.map(x=>x[1]),moves=keys.map((_,i)=>v['x'+i]),sim=shock(base,moves);
  const scale=Math.max(1,...moves.map(Math.abs));
  const unit=(x,i)=>!finite(x)?'—':amount(i)?fmt(x/1e6)+' M CAD':fmt(x)+' %';
  const rows=labels.map((k,i)=>[source(refs[i][2],k),e(refs[i][0]??'—'),unit(base[i],i),unit(sim[i],i),fmt(moves[i])+(amount(i)?' %':' pp')]);
  out.innerHTML=`<section class="panel"><div class="stats">${stat(t('Surcoût annuel de renouvellement','Annual renewal cost change'),fmt(v.maturing*moves[8]/100)+' CAD')}</div>
   <p>${t('Chocs illustratifs indépendants. Les taux canadiens sont communs aux régions. Les exercices fiscaux sont datés par année d’ouverture. Effet annuel sur le seul montant saisi, au changement de taux indiqué. Aucun mécanisme de prévision.','Independent illustrative shocks. Canadian rates apply across regions. Fiscal years use the opening year. Annual effect only on the specified principal at the rate change entered. No forecasting model.')}</p>
   ${table([t('Indicateur','Metric'),t('Période','Period'),t('Initial','Baseline'),t('Simulé','Scenario'),'Δ'],rows)}
   <h3>${t('Variation des taux et de la croissance · pp','Rate and growth changes · pp')}</h3>
   ${labels.map((k,i)=>!amount(i)&&finite(sim[i])?`<div>${k} · ${fmt(moves[i])}<div class="meter"><i style="margin-left:${50+Math.min(0,moves[i])*50/scale}%;width:${Math.abs(moves[i])*50/scale}%;background:var(--${moves[i]<0?'drop':'rise'})"></i></div></div>`:'').join('')}</section>`
 });
 form.addEventListener('change',ev=>{
  if(ev.target.name==='scenario'){scenarios[ev.target.value].forEach((x,i)=>form.elements['x'+i].value=x);form.requestSubmit()}
  if(ev.target.name.startsWith('x'))form.elements.scenario.value='custom'
 })
}
export function sensitivitySample(rows){
 const recent=rows.slice(-60);
 return {count:recent.length,start:recent[0]?.[0],end:recent.at(-1)?.[0],beta:slope(recent.map(r=>r.slice(1)),24)}
}
export function weightedImpact(rows,move){
 const valid=rows.filter(r=>finite(r.weight)&&r.weight>0&&finite(r.beta));
 const weight=valid.reduce((sum,r)=>sum+r.weight,0);
 if(!weight||weight>100.05||!finite(move))return null;
 return {weight,points:valid.reduce((sum,r)=>sum+r.weight*r.beta*move/100,0)};
}
async function portfolio(root,ctx){
 const {t,fmt,api}=ctx;
 const vars={Policy:t('Directeur (pp)','Policy (pp)'),'5Y':'5Y (pp)','10Y':'10Y (pp)',CADUSD:'CAD/USD (%)',CPI:'IPC / CPI (pp)'};
 let list=[],refs={},returns;
 const form=setup(root,ctx,select('scenario',t('Scénario','Scenario'),scenarioNames(t),'hikes')+select('factor',t('Facteur de marché','Market factor'),vars,'10Y')+field('move',t('Choc','Shock'),1,-20,20)+
 field('face',t('Nominal obligataire distinct (CAD)','Separate bond face amount (CAD)'),1000,1,1e10)+field('coupon','Coupon (%)',4,0,50)+field('years',t('Années','Years'),5,1,50,1)+field('rate',t('Rendement (%)','Yield (%)'),4,0,50)+
 `<p class="muted">${t('Pour les actions, autorisez la demande des cours de vos symboles à l’API Anatole et à Yahoo Finance. Les quantités et montants restent ici. Le calcul obligataire est indépendant.','For equities, allow quotes for your symbols through Anatole and Yahoo Finance. Amounts and quantities stay here. Bond calculations are independent.')}</p><button type="button" data-consent>${t('Utiliser ce portefeuille','Use this portfolio')}</button><small data-info role="status"></small>`,
 (v,out)=>{
  const p={face:v.face,coupon:v.coupon,yieldPct:v.rate,years:v.years};
  const bond=priceBond(p),shift=priceBond({...p,yieldPct:p.yieldPct+v.move});
  const ref=refs[v.factor];
  const estimates=[];
  const rows=list.map(([item,asset])=>{
   const {count,start,end,beta}=sensitivitySample(returns(ref,asset,v.factor==='CADUSD'));
   estimates.push({weight:item.weight_percent,beta});
   return [source(asset?.url,item.ticker),fmt(item.weight_percent)+' %',count,count?e(start+' – '+end):'—',fmt(beta,3),finite(beta)?fmt(beta*v.move)+' %':'—']
  });
  const aggregate=weightedImpact(estimates,v.move);
  out.innerHTML=`<section class="panel"><h2>${t('Obligation à taux fixe','Fixed-rate bond')}</h2>${['5Y','10Y'].includes(v.factor)?stat(t('Effet exact d’un déplacement parallèle','Exact effect of a parallel shift'),fmt(shift.dirty-bond.dirty)+' CAD',t('Coupon semestriel, au lendemain du versement (couru nul).','Semiannual coupons, zero accrued interest.')):t('Sélectionnez le 5 ou 10 ans pour réévaluer les flux.','Select 5Y or 10Y to reprice cash flows.')}
  <h2>${t('Positions · estimation statistique','Positions · statistical estimate')}</h2>
  ${aggregate?`<div class="stats" data-weighted>${stat(t('Contribution estimée','Estimated contribution'),fmt(aggregate.points,3)+' pp',t('Hors obligation simulée','Excludes simulated bond'))}${stat(t('Poids couvert','Weight covered'),fmt(aggregate.weight)+' %',t('Sans extrapolation','No extrapolation'))}</div>`:''}
  ${rows.length?table([t('Titre','Symbol'),t('Poids','Weight'),t('Mois','Months'),t('Période commune','Common period'),'β','Δ %'],rows):t('Aucune position chargée.','No positions loaded.')}
  ${rows.length&&ref?`<p>${source(ref.url,vars[v.factor]+' · '+(ref.source||'—'))} · ${e(ref.date||'—')}${ref.freshness==='stale'?t(' · archive',' · stale'):''}</p>`:''}
  <small>${t('Sensibilité linéaire par titre sur 24 à 60 variations mensuelles communes, en devise native, hors dividendes. Dernier mois parfois partiel. Un facteur à la fois. Le change mesure la réaction du cours, hors conversion de devise. Les chocs ne constituent pas des prévisions.','Per-security linear sensitivity over 24 to 60 common monthly changes, native prices excluding dividends. Latest month may be partial. One factor at a time. FX measures price response before currency translation. Shocks are not forecasts.')}</small></section>`
 });
 form.addEventListener('change',ev=>{
  const v=values(form);
  if(['scenario','factor'].includes(ev.target.name)){
   const i={Policy:0,'5Y':1,'10Y':1,CPI:3}[v.factor];
   form.elements.move.value=i===undefined?0:scenarios[v.scenario][i];form.requestSubmit()
  }else if(ev.target.name==='move')form.elements.scenario.value='custom'
 });
 const b=form.querySelector('[data-consent]'),info=form.querySelector('[data-info]');
 b.onclick=async()=>{
  const positions=read('anatole:portfolio:v1',[]);
  const cache=read('anatole:portfolio:snapshot:v3',null);
  const fingerprint=Array.isArray(positions)&&positions.length&&positions.every(x=>x?.symbol)&&JSON.stringify([localStorage.getItem('anatole:portfolio:owner')||'', 'CAD',positions.filter(x=>!x.statement).map(x=>[x.symbol,x.market??'CA',x.quantity,x.average_cost,x.account??''])]);
  const age=Date.now()-cache?.saved_at;
  if(!fingerprint||cache?.fingerprint!==fingerprint||!Array.isArray(cache.snapshot?.positions)||!cache.snapshot.positions.length||!Number.isFinite(cache.saved_at)||age<0||age>86400000){
   info.textContent=t('Actualisez les positions dans Portefeuille puis revenez.','Refresh your holdings in Portfolio and return.');return
  }
  b.disabled=true;info.textContent=t('Analyse en cours…','Analyzing…');
  const {returns:changes}=await import('./eco-charts.mjs');returns=changes;
  refs=(await api('/fixed-income/rates'))?.series||{};
  list=[];
  const holdings=cache.snapshot.positions.filter(x=>x?.ticker&&/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(x.ticker));
  for(let i=0;i<holdings.length&&root.isConnected;i+=3){
   list.push(...await Promise.all(holdings.slice(i,i+3).map(async x=>[x,await api('/canada/macro-prices?ticker='+encodeURIComponent(x.ticker))])));
   info.textContent=list.length+' / '+cache.snapshot.positions.length;
   form.requestSubmit()
  }
  b.disabled=false
 }
}
export async function mount(root,ctx){
 return ({ladder:cashflows,income:cashflows,risk,shock:shocks,portfolio,renewal})[ctx.view](root,ctx)
}
