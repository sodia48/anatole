import {escape as esc, finite, stat, table, source, select, field, read, save, download} from './eco-utils.mjs';
import {plot,base100,slope,corr} from './eco-plot.mjs';

const blackRock = id=>'https://www.blackrock.com/ca/investors/en/products/'+id+'/';
const bmo = (id,name)=>'https://df.bmogam.com/assets/static/etf-profiles-pdfs/BMO%20'+encodeURIComponent(name+' Bond Index ETF')+'_Factsheet_EN_'+id+'.pdf';
const vg = 'https://www.vanguard.ca/en/product/etf/fixed-income/';
// Only identities and mandate descriptions. A dated holding mix is not inferred from a mandate.
export const bondFunds={
  XBB:['iShares','Univers canadien','Canadian universe',blackRock('239493')],
  ZAG:['BMO','Marché canadien agrégé','Canadian aggregate',bmo('ZAG','Aggregate')],
  VAB:['Vanguard','Marché canadien agrégé','Canadian aggregate',vg+'9552/vanguard-canadian-aggregate-bond-index-etf'],
  XSB:['iShares','Court terme','Short term',blackRock('239491')],
  XLB:['iShares','Long terme','Long term',blackRock('239489')],
  ZFL:['BMO','Fédéral long terme','Long federal',bmo('ZFL','Long Federal')],
  ZCS:['BMO','Sociétés à court terme','Short corporate',bmo('ZCS','Short Corporate')],
  XCB:['iShares','Sociétés canadiennes','Canadian corporate',blackRock('239485')],
  XGB:['iShares','Gouvernements canadiens','Canadian government',blackRock('239486')],
  VSB:['Vanguard','Court terme','Short term',vg+'9553/vanguard-canadian-short-term-bond-index-etf'],
};

export function prices(snapshot,ticker,period){
  if(!snapshot||snapshot.status!=='available'||snapshot.ticker!==ticker||snapshot.range!==period||
    snapshot.native_currency!=='CAD'||snapshot.currency!=='CAD'||snapshot.interval!=='1d'||
    snapshot.return_basis!=='price'||snapshot.normalized_symbol!==ticker+'.TO')return [];
  const byDate=new Map();
  for(const point of snapshot.points??[]){
    const date=point.timestamp?.slice(0,10);
    if(!/^\d{4}-\d\d-\d\d$/.test(date)||!finite(point.close)||point.close<=0)continue;
    const day=Date.parse(date);
    if(finite(day)&&day<=Date.now()&&new Date(day).toISOString().startsWith(date))byDate.set(date,point.close);
  }
  return [...byDate.entries()].sort(([a],[b])=>a.localeCompare(b));
}

export function alignPrices(lists,benchmark) {
  const indices=lists.map(s=>new Map(s));
  const aligned=[];
  for(const [date,rate] of benchmark){
    if(!finite(rate)||!indices.length)continue;
    const row=indices.map(m=>m.get(date));
    if(row.every(n=>finite(n)&&n>0))aligned.push([date,rate,...row]);
  }
  return aligned;
}

export function priceRisk(aligned,i) {
  if(aligned.length<2)return null;
  const close=aligned.map(r=>r[i+2]);
  const samples=[];
  let peak=close[0],dd=0;
  for(let j=1;j<aligned.length;j++){
    peak=Math.max(peak,close[j]);dd=Math.min(dd,100*(close[j]/peak-1));
    if(Date.parse(aligned[j][0])-Date.parse(aligned[j-1][0])>7*86400000)continue;
    samples.push([aligned[j][1]-aligned[j-1][1],100*(close[j]/close[j-1]-1)]);
  }
  // Yield differences in percentage points, price moves in percent. No fund duration inferred.
  const mean=samples.reduce((sum,v)=>sum+v[1],0)/samples.length;
  return {move:100*(close.at(-1)/close[0]-1),dd,count:samples.length,
    volatility:samples.length>=30?Math.sqrt(252*samples.reduce((s,row)=>s+(row[1]-mean)**2,0)/(samples.length-1)):null,
    sensitivity:slope(samples,30),correlation:corr(samples,30)};
}

export function shockPrice(face,duration,move) {
  if(!finite(face)||face<=0||!finite(duration)||duration<=0||!finite(move))return null;
  return -face*duration*move/10000;
}

const pref='anatole.fi.v3.bonds';
const tickers=Object.keys(bondFunds);
const selectedKey=(el,key)=>el.querySelector('[name="'+key+'"]');
function terms(t){
  return {
    ytm:t('Rendement à échéance (%)','Yield to maturity (%)'),
    distribution:t('Taux de distribution (%)','Distribution yield (%)'),
    mer:t('RFG (%)','MER (%)'),
    duration:t('Duration modifiée (ans)','Modified duration (years)'),
    maturity:t('Échéance moyenne (ans)','Average maturity (years)'),
    government:t('Gouvernements (%)','Government (%)'),
    corporate:t('Sociétés (%)','Corporate (%)'),
    quality:t('Qualité de crédit publiée','Published credit quality'),
  };
}
function documentForm(root,ctx,ticker,initial){
  const {t}=ctx,[manager,fr,en,url]=bondFunds[ticker];
  const fields=Object.entries(terms(t)).map(([key,title])=>{
    const spec=key==='quality'?'type="text" maxlength="36"':`type="number" min="${key==='ytm'?-10:0}" max="100" step="any"`;
    return `<label>${title}<input ${spec} name="${key}" value="${esc(initial?.[key])}"></label>`;
  }).join('');
  root.innerHTML=`<details><summary>${ticker} · ${manager} · ${t(fr,en)}</summary>
    <div class="controls">${source(url,t('Document officiel','Official disclosure'))}
      <a href="/etf/${ticker}">${t('Historique Anatole','Anatole history')}</a></div>
    <div class="controls"><label>${t('Date du document','Document date')}<input type="date" name="asOf" value="${esc(initial?.asOf)}" max="${new Date().toISOString().slice(0,10)}"></label>${fields}</div></details>`;
}

export async function mount(root,ctx){
  const {t,fmt,api}=ctx, defaultSet=['XBB','VAB','ZAG'];
  const stored=read(pref,defaultSet),selection=Array.isArray(stored)?tickers.filter(k=>stored.includes(k)).slice(0,5):[];
  const attributes=terms(t), draft={}, proposed=ctx.params?.get('ticker')?.toUpperCase();
  const selected=tickers.includes(proposed)?[proposed,...selection.filter(k=>k!==proposed)].slice(0,5):selection.length?selection:defaultSet;
  const tenors={'2Y':t('2 ans','2 years'),'5Y':t('5 ans','5 years'),'10Y':t('10 ans','10 years'),Long:t('Long terme','Long term')};
  const pct=v=>finite(v)?fmt(v)+' %':'—';
  const money=v=>finite(v)?fmt(v)+' CAD':'—';
  root.innerHTML=`<section class="panel">
    <h2>${t('FNB obligataires canadiens','Canadian bond ETFs')}</h2>
    <p class="muted">${t('Choisissez jusqu’à cinq FNB de Toronto. La composition du mandat ne garantit pas les pondérations actuelles.','Select up to five Toronto-listed ETFs. Fund mandates do not specify current holding weights.')}</p>
    <div class="grid">${tickers.map(k=>{const [manager,fr,en]=bondFunds[k];return `<label><input type="checkbox" name="ticker" value="${k}" ${selected.includes(k)?'checked':''}>${k} · ${manager} · ${t(fr,en)}</label>`;}).join('')}</div>
    <div class="controls">${select('term',t('Obligation fédérale de référence','Federal benchmark bond'),tenors,'5Y')}
      ${select('span',t('Période','Period'),{'3mo':t('3 mois','3 months'),'6mo':t('6 mois','6 months'),'1y':t('1 an','1 year'),'3y':t('3 ans','3 years')},'1y')}
      <button type="button" class="primary" data-compare>${t('Comparer','Compare')}</button></div>
    <output role="status" data-status></output>
    </section><section class="panel" data-results></section>
    <section class="panel"><h2>${t('Caractéristiques et simulation','Characteristics and simulation')}</h2>
    <p class="notice">${t('Ces caractéristiques ne sont pas importées automatiquement. Relevez-les sur la fiche de chaque gestionnaire. Les valeurs saisies restent dans cet onglet et sont identifiées comme manuelles.','These metrics are not imported automatically. Enter them from each manager’s disclosure. Inputs stay in this tab and are identified as manual.')}</p>
    <div data-documents></div>
    <div class="controls">${field('capital',t('Capital par FNB (CAD)','Capital per ETF (CAD)'),10000,1,100000000)}
    ${field('shift',t('Choc parallèle (pb)','Parallel shock (bp)'),100,-300,300,1)}
    <button type="button" data-calculate>${t('Simuler','Simulate')}</button></div>
    <div data-analysis></div>
    <details><summary>${t('Méthodes et limites','Methods and limits')}</summary>
    <p>${t('La duration modifiée mesure la sensibilité à une variation parallèle des taux. Variation approximative = −capital × duration × choc / 10 000. L’approximation ignore convexité, crédit et rééquilibrages.','Modified duration measures sensitivity to a parallel yield shift. Approximate change = −capital × duration × shock / 10,000. This ignores convexity, credit and rebalancing.')}</p>
    <p>${t('Le rendement à échéance porte sur les obligations détenues. Les distributions dépendent de la politique du fonds. Le RFG est un coût annuel indicatif, déjà reflété dans les cours publiés. Les variations de cours excluent les distributions.','Yield to maturity describes bonds held. Distributions depend on fund policy. MER is an indicative annual cost already reflected in published prices. Price changes exclude distributions.')}</p>
    </details></section>`;
  const status=root.querySelector('[data-status]'),documents=root.querySelector('[data-documents]'),results=root.querySelector('[data-results]');
  const box=root.querySelector('[data-analysis]'),compare=root.querySelector('[data-compare]');
  const choices=[...root.querySelectorAll('[name=ticker]')];
  const chosen=()=>choices.filter(c=>c.checked).map(c=>c.value);
  let revision=0;
  function sync(){
    const active=chosen();
    for(const item of choices)item.disabled=!item.checked&&active.length>=5;
    compare.disabled=!active.length;
    for(const group of documents.children){
      draft[group.dataset.symbol]=Object.fromEntries([...group.querySelectorAll('input')].map(e=>[e.name,e.value]));
    }
    documents.replaceChildren();
    for(const k of active){
      const el=document.createElement('div');el.dataset.symbol=k;documents.append(el);
      documentForm(el,ctx,k,draft[k]);
    }
    box.innerHTML='';
  }
  function invalidate(){
    revision++;
    compare.disabled=!chosen().length;
    results.hidden=true;
    results.replaceChildren();
    status.textContent=t('Validez avec Comparer pour actualiser le tableau.','Use Compare to update the table.');
  }
  for(const f of choices)f.onchange=()=>{sync();invalidate();};
  for(const key of ['span','term'])selectedKey(root,key).onchange=invalidate;
  documents.oninput=()=>box.replaceChildren();
  for(const key of ['capital','shift'])selectedKey(root,key).oninput=()=>box.replaceChildren();
  root.querySelector('[data-calculate]').onclick=()=>{
    const principal=selectedKey(root,'capital'),change=selectedKey(root,'shift');
    if(!principal.reportValidity()||!change.reportValidity())return;
    const amount=principal.valueAsNumber,shift=change.valueAsNumber;
    const rows=[],errors=[];
    for(const el of documents.children){
      const k=el.dataset.symbol, fields=[...el.querySelectorAll('input')];
      if(!fields.some(input=>input.value))continue;
      const vals=Object.fromEntries(fields.map(input=>[input.name,input.type==='number'?(input.value?input.valueAsNumber:null):input.value.trim()]));
      if(fields.some(input=>!input.checkValidity())||!vals.asOf||(vals.corporate??0)+(vals.government??0)>100.01||vals.duration===0||
        !Object.keys(attributes).some(key=>finite(vals[key])||vals[key])){
        errors.push(k);continue;
      }
      const shock=shockPrice(amount,vals.duration,shift);
      rows.push([k,vals.asOf,...Object.keys(attributes).map(f=>f==='quality'?esc(vals[f]||'—'):fmt(vals[f],3)),
        money(shock),money(finite(vals.mer)?amount*vals.mer/100:null)]);
    }
    const heads=[t('FNB · manuel','ETF · manual'),'Date',...Object.values(attributes),t('Effet simulé','Simulated effect'),t('RFG annuel estimé','Estimated annual MER')];
    box.innerHTML=(errors.length?`<p class="notice" role="alert">${errors.join(', ')} · ${t('Vérifiez la date, les valeurs et les pondérations (total ≤ 100 %).','Check the date, values and weights (sum ≤ 100%).')}</p>`:'')+
      (rows.length?table(heads,rows):`<p>${t('Ajoutez une caractéristique datée depuis une fiche officielle.','Enter a dated metric from an official disclosure.')}</p>`);
  };
  async function calculate(){
    const token=++revision, set=chosen(), tenor=selectedKey(root,'term').value, period=selectedKey(root,'span').value;
    save(pref,set);
    status.textContent=t('Lecture des clôtures et des taux publiés…','Reading published closing prices and rates…');
    results.hidden=true;compare.disabled=true;
    const [rates,...snapshots]=await Promise.all([api('/fixed-income/rates'),...set.map(k=>api('/discovery/etfs/'+k+'/history?range='+period))]);
    if(token!==revision||!root.isConnected)return;
    compare.disabled=false;
    const bond=rates?.series?.[tenor], funds=set.map((k,i)=>({k,s:snapshots[i],history:prices(snapshots[i],k,period)}));
    const valid=funds.filter(f=>f.history.length>1);
    const absent=funds.filter(f=>f.history.length<2).map(f=>f.k);
    const aligned=alignPrices(valid.map(f=>f.history),bond?.history??[]);
    results.hidden=false;
    status.textContent=absent.length?t('Cours CAD non vérifiés pour ','Unverified CAD quotes for ')+absent.join(', ')+'.':'';
    const dataSources=valid.map(f=>source(f.s.source_url,f.k+' · '+f.history.at(-1)[0]+(f.s.stale?t(' · périmé',' · stale'):'')));
    if(bond?.url)dataSources.push(source(bond.url,t('Banque du Canada','Bank of Canada')+(bond.freshness==='stale'?t(' · périmé',' · stale'):'')));
    results.innerHTML=`<h2>${t('Cours et sensibilité observée','Prices and observed sensitivity')}</h2>
      ${bond&&finite(bond.latest)?stat(tenors[tenor],pct(bond.latest),esc(bond.date)):''}
      <div data-price></div><div data-graph></div>
      <p class="muted">${t('Risque calculé sur les variations de cours en CAD, hors distributions. La sensibilité est la pente historique de la variation du cours (%) par point de pourcentage de variation du taux. Ce coefficient diffère de la duration publiée et n’est pas une prévision. Seuil de 30 variations communes. Volatilité annualisée sur 252 séances.','Risk uses CAD price changes excluding distributions. Sensitivity is the historical slope of price changes (%) per percentage point yield change. It differs from published duration and does not forecast performance. At least 30 common changes are required. Annualised volatility uses 252 sessions.')}</p>
      <div class="legend">${dataSources.join(' · ')}</div>`;
    const panel=results.querySelector('[data-price]');
    if(aligned.length<2){
      panel.innerHTML=`<p class="notice">${t('Clôtures communes insuffisantes pour le calcul.','Too few matching closes for a calculation.')}</p>`;
      return;
    }
    const last=aligned.at(-1), names=valid.map(f=>f.k);
    const metrics=valid.map((f,i)=>priceRisk(aligned,i));
    const headers=[t('FNB','ETF'),t('Cours CAD','Price CAD'),t('Variation','Change'),t('Volatilité','Volatility'),t('Repli max.','Max drawdown'),t('Sensibilité','Sensitivity'),t('Corrélation','Correlation'),t('Échantillon','Sample')];
    const rows=metrics.map((r,i)=>[names[i],money(last[i+2]),pct(r.move),pct(r.volatility),pct(r.dd),fmt(r.sensitivity),fmt(r.correlation),r.count]);
    panel.innerHTML=`<p>${aligned[0][0]} → ${last[0]} · ${aligned.length} ${t('clôtures communes','matching closes')} · ${tenors[tenor]} ${pct(last[1])}</p>${table(headers,rows)}<button type="button" data-risk>CSV ↓</button>`;
    panel.querySelector('[data-risk]').onclick=()=>download([headers,...rows],'Anatole-FNB');
    plot(results.querySelector('[data-graph]'),base100(aligned.map(([day,,...closes])=>[day,...closes])),names,ctx,{unit:t('Cours · base 100','Prices · base 100'),label:'Anatole ETF'});
  }
  compare.onclick=calculate;
  sync();await calculate();
}
