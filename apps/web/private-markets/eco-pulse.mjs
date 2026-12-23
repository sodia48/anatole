import {api,formatter,finite,escape as e,change} from './eco-utils.mjs';
function growth(series){
 const [a,b]=series?.history?.slice(-2)||[];
 if(!a||!b)return;
 const days=(Date.parse(b[0])-Date.parse(a[0]))/86400000;
 return days>=90&&days<=92?{date:b[0],latest:change(b[1],a[1])}:null
}
function mini(points,t){
 const values=points.map(x=>x.latest).filter(finite);
 if(values.length<2)return t('Courbe indisponible','Curve unavailable');
 const low=Math.min(...values)-.1,high=Math.max(...values)+.1;
 const coords=values.map((v,i)=>(16+i*228/(values.length-1))+','+(64-(v-low)*48/(high-low)));
 return '<svg viewBox="0 0 260 80" role="img" aria-label="'+t('Mini courbe des taux fédéraux','Federal yield mini curve')+'"><polyline points="'+coords.join(' ')+'" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>'
}
async function card(root){
 const lang=root.dataset.cycle,fmt=formatter(lang),t=(a,b)=>lang==='fr'?a:b;
 const pct=n=>finite(n)?n.toLocaleString(lang+'-CA',{minimumFractionDigits:2,maximumFractionDigits:2})+' %':'—';
 const bp=n=>finite(n)?(n>0?'+':'')+fmt(n,1)+t(' pb',' bp'):'—';
 const c=await api('/fixed-income/canada/curve');
 if(!root.isConnected)return;
 const points=c?.points||[];
 const tenors=['2Y','5Y','10Y','Long'].map(x=>{
  const p=points.find(row=>row.tenor===x);
  return '<div class="canada-rates-tenor"><span>'+x+'</span><strong>'+pct(p?.latest)+'</strong><small>'+bp(p?.bp_change)+'</small></div>'
 });
 const shape={normal:t('normale','normal'),flat:t('plate','flat'),inverted:t('inversée','inverted')}[c?.curve_shape]||t('inconnue','unknown');
 const status=!c?t('Source momentanément indisponible','Source temporarily unavailable'):c.quality?.freshness==='stale'?t('Dernière donnée connue','Last known data'):t('Banque du Canada · données de clôture','Bank of Canada · closing data');
 const tags={ten_year_move:t('Mouvement du 10 ans','10Y move'),curve_zero_cross:t('2s10s franchit zéro','2s10s crossed zero'),curve_shape_change:t('Forme de courbe modifiée','Curve shape changed')};
 const signals=(c?.signals||[]).map(x=>'<span title="'+e(x.observed_at)+' · '+e(x.source_url)+'">'+e(tags[x.kind]||t('Taux directeur modifié','Policy rate changed'))+'</span>');
 root.innerHTML='<div class="canada-rates-content"><div class="canada-rates-tenors">'+tenors.join('')+'</div><div class="canada-rates-curve">'+mini(points,t)+'</div></div>'+
 '<div class="canada-rates-meta"><span>2s10s <strong>'+bp(c?.spread_2s10s_bps)+'</strong></span><span>'+t('Forme','Shape')+' <strong>'+e(shape)+'</strong></span><span>'+t('Taux directeur','Policy rate')+' <strong>'+pct(c?.policy_rate?.latest)+'</strong></span><span>'+status+' · '+e(c?.quality?.observed_at?.slice(0,10))+'</span><a href="/canada/observatoire?view=monitor">'+t('Conjoncture','Business cycle')+'</a></div>'+
 (signals.length?'<div class="canada-rates-signals" aria-label="'+t('Signaux de taux descriptifs','Descriptive rate signals')+'">'+signals.join('')+'</div>':'');
 observer.observe(root)
}
const seen=new WeakSet();
const observer=new IntersectionObserver(entries=>entries.forEach(({target:root,isIntersecting})=>{
 if(!isIntersecting)return;
 observer.unobserve(root);const el=root.querySelector("a");if(!el)return;
 const lang=root.dataset.cycle==='en'?'en':'fr',fmt=formatter(lang),fr=lang==='fr';
 const fields=[];
 const write=()=>{if(fields.filter(Boolean).length)el.textContent=fields.filter(Boolean).join(' · ')};
 const fill=(i,key,s)=>{if(Number.isFinite(s?.latest))fields[i]=key+' '+fmt(s.latest)+' % ('+s.date.slice(0,7)+')';write()};
 api('/fixed-income/rates?history=false').then(x=>fill(0,'Inflation',x?.series?.CPI));
 api('/canada/economic-series').then(x=>{
  fill(1,fr?'Chômage':'Unemployment',x?.series?.Unemployment);
  fill(2,fr?'PIB réel t/t':'Real GDP q/q',growth(x?.series?.RealGDP))
 });
 api('/fixed-income/decisions').then(x=>{
  const d=x?.upcoming?.[0]?.date;
  if(d)fields[3]=(fr?'Décision BdC ':'BoC decision ')+d;write()
 });
 api('/discovery/calendar?lang='+lang).then(x=>{
  fields[4]=(x?.events||[]).filter(v=>v.starts_at&&Date.parse(v.starts_at)>=Date.now()).sort((a,b)=>a.starts_at.localeCompare(b.starts_at)).slice(0,2).map(v=>v.starts_at.slice(0,10)+' '+v.title).join(' · ');write()
 })
}),{rootMargin:'80px'});
function boot(){for(const a of document.querySelectorAll('[data-cycle]'))if(!seen.has(a)){seen.add(a);card(a)}}
boot();
new MutationObserver(boot).observe(document.documentElement,{attributes:true,attributeFilter:['data-cycle'],subtree:true});
