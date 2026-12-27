import {escape as e} from './eco-utils.mjs';
import {base,context,href,link,icon,list,join,markets} from './pm-ui.mjs';

const tabs='overview companies deals investors support radar news'.split(' ');
const tools=['screener','compare','network','map'];
const keys='period q province city region sector subsector year stage min_amount max_amount min_total min_valuation min_investors investor aid since until universe radar kind status sort page ids scope market origin asset country investor_type business instrument quarter share partner direction back'.split(' ');

export function params(search){
 return Object.fromEntries([...new URLSearchParams(search)].filter(([k,v])=>keys.includes(k)&&v&&v.length<=(k==='ids'?760:140)));
}

export function retryDelay(value){
 const ms=/^\d+$/.test(value)?+value*1000:Date.parse(value)-Date.now();
 return Number.isFinite(ms)?Math.max(ms,1000):5000;
}

// Keep calendar dates intact. Only timestamps denote instants in Toronto.
export function indexDate(ctx,value){
 if(!value||!Number.isFinite(Date.parse(value)))return '—';
 if(/^\d{4}-\d{2}-\d{2}$/.test(value))return ctx.date(value);
 return new Intl.DateTimeFormat(ctx.lang+'-CA',{dateStyle:'medium',timeStyle:'short',timeZone:'America/Toronto'}).format(new Date(value))+' '+ctx.t('HE','ET');
}

function header({t,l,view}){
 const home=t('Marchés privés','Private Markets'),current=({company:'companies',investor:'investors'})[view]||view;
 const title=k=>k==='watch'?t('Mon suivi','Watchlist'):l(k);
 const item=(v,id)=>`<a href="${href(v)}" ${v===current?'aria-current="page"':''}>${id?icon(id):''}${title(v)}</a>`;
 return `<header class="pm-head">
 <div class="pm-row"><div><div class="pm-trail">${link('/canada','Canada 360')} ${icon('ChevronRight')} ${link(href('overview'),home)}</div>
 <h1 tabindex="-1">${view==='overview'?home:title(view)}</h1></div>
 <div class="pm-actions">${item('method','BookOpen')}${item('watch','Star')}</div></div>
 <nav aria-label="${home}"><div class="pm-tabs">${list(tabs,v=>item(v))}</div>
 <details class="pm-tools"><summary>${icon('Layers3')}${tools.includes(view)?l(view):t('Outils','Tools')} ${icon('ChevronDown')}</summary>
 <div>${list([...tools,...tabs],(v,i)=>item(v,['SlidersHorizontal','GitCompareArrows','Network','Flag'][i]))}</div></details></nav>
 </header>`;
}

const scoped=['overview','map','deals','network'];

export function supported(view,p,m){
 if(!scoped.includes(view))return true;
 if(!p.until&&!p.universe&&!p.market&&p.sector!=='_'&&p.province!=='_')return true;
 return m?.scope_version===6&&m.selection?.market===(p.market||'all')&&
  m.selection.universe===(p.universe||'')&&m.selection.status===(p.status||'')&&(!p.until||m.end<=p.until);
}

function boot(){
 const host=document.querySelector('[data-pm][data-ready]');
 if(!host)return;
 const {id,account,view:initial}=host.dataset;
 const lang=document.documentElement.dataset.language==='en'?'en':'fr';
 const view=id?initial:new URLSearchParams(location.search).get('view');
 const key=[id,lang,account,location.search].join('|');
 if(host.dataset.mounted===key)return;
 host.dataset.mounted=key;
 const p=params(location.search);
 const ctx={...context(lang),id,account,view:[...tabs,...tools,'watch','method',...(id?['company','investor']:[])].includes(view)?view:'overview',p};
 const {t,l,date}=ctx,v=ctx.view,root=document.createElement('div');
 const part=['company','investor','compare','method'].includes(v)?'profile':v==='watch'?'watch':['overview','map','network'].includes(v)?'visual':'browse';
 if(v==='overview'){p.period||='YTD';p.market||='target'}
 const path=({screener:'companies',company:'companies/'+encodeURIComponent(id),investor:'investors/'+encodeURIComponent(id)})[v]||v;
 let timer,request;
 const loading=t('Chargement…','Loading…');
 root.innerHTML=header(ctx)+`<div data-fields></div><div class="pm-main" role="region" aria-label="${l(v)}"><p role="status">${loading}</p></div>`;
 host.replaceChildren(root);
 const out=root.lastElementChild,nav=root.querySelector('.pm-tabs'),active=nav.querySelector('[aria-current]');
 if(active)nav.scrollLeft=active.offsetLeft-10;
 const loadingIndex=t('Reconstruction de l’index en cours.','Rebuilding index.');
 const retryLink=()=>link(e(location.pathname+location.search),t('Réessayer','Retry'));
 async function refresh(first,tries=0){
  request?.abort();
  const pending=request=new AbortController();
  const signal=AbortSignal.any([pending.signal,AbortSignal.timeout(30000)]);
  const again=ms=>setTimeout(()=>{if(root.isConnected&&!pending.signal.aborted)refresh(first,tries+1)},ms);
  const args={...p,lang};
  if(v==='map'){
   if(args.province)args.project_region=args.province;
   delete args.province;
  }
  out.setAttribute('aria-busy','true');
  try{
   const [module,r,investors]=await Promise.all([import('./pm-'+part+'.mjs'),v==='watch'?null:fetch('/api/anatole/api/v1/private-markets/'+path+'?'+new URLSearchParams(args),{signal}),['investor','investors'].includes(v)&&import('./pm-investors.mjs')]);
   signal.throwIfAborted();
   if(r?.status===503&&tries<12){
    const ms=retryDelay(r.headers.get('Retry-After'));
    out.innerHTML=`<p role="status">${loading} ${t('Nouvel essai dans','Retry in')} ${Math.ceil(ms/1000)} s</p>`;
    again(ms);
    return;
   }
   if(r&&!r.ok)throw Error();
   const d=r?await r.json():{};
   signal.throwIfAborted();
   if(!root.isConnected)return;
   // Never present the small bootstrap directory as the selected universe.
   if(d.meta?.initializing&&scoped.includes(v)){
    out.innerHTML='<p role="status">'+loadingIndex+' '+t('Actualisation automatique…','Refreshing automatically…')+'</p>';
    if(tries>=90)throw Error();
    again(10000);
    return;
   }
   if(!supported(v,p,d.meta)){
    out.innerHTML='<p class="pm-card" role="alert">'+t('Filtres indisponibles. Totaux masqués.','Filters unavailable. Totals hidden.')+' '+retryLink()+'</p>';
    out.setAttribute('aria-busy','false');
    return;
   }
   const modern=investors&&(d.origins||d.investor?.members);
   if(first&&!modern&&module.filters)root.querySelector('[data-fields]').innerHTML=module.filters(ctx,d.meta);
   if(d[v]?.name)root.querySelector('h1').textContent=d[v].name;
   const m=d.meta;
   const activeScope=scoped.includes(v)?join([
    markets(t)[p.market],p.universe==='ma'?t('Fusions et acquisitions','Mergers and acquisitions'):p.universe==='funding'?l('funding'):'',
    p.status&&l(p.status),p.province==='_'?t('Province inconnue','Unknown province'):e(p.province),
    p.sector==='_'?t('Secteur non renseigné','Unclassified sector'):e(p.sector),p.kind&&l(p.kind)]):'';
   const stamp=m?`<div class="pm-row pm-stamp"><span>${join([activeScope,m.start&&m.end?(modern?t('Fenêtre de recherche · ','Search window · '):'')+date(m.start)+' – '+date(m.end):'',t('Couverture partielle','Partial coverage')])}</span>
    <span role="status">${icon('Clock3')}${m.initializing?t('Index partiel du','Partial index dated'):m.index_blocked?t('Reprise bloquée ·','Recovery blocked ·'):m.index_state==='stale'?t('Actualisation en attente · index du','Refresh pending · index dated'):m.updated_at?t('Index actualisé','Index updated'):t('Données au','As of')} ${indexDate(ctx,m.updated_at||(!m.index_state&&m.as_of))}</span></div>`:'';
   const panel=modern&&investors.render({...ctx,e},d);
   const html=v==='investor'&&panel||await module.render(ctx,d,panel);
   signal.throwIfAborted();
   if(!root.isConnected)return;
   out.innerHTML=stamp+(m?.initializing?`<p role="status">${loadingIndex} ${link(e(location.pathname+location.search),t('Actualiser','Refresh'))}</p>`:'')+html;
   out.style.paddingBottom='9rem';
   module.bind?.(out,ctx,d);
   if(modern&&['#activity','#deals'].includes(location.hash))out.querySelector(location.hash)?.scrollIntoView();
   out.setAttribute('aria-busy','false');
  }catch{
   if(signal.reason?.name==='AbortError')return;
   out.innerHTML=`<div role="alert" class="pm-card">${t('Données indisponibles pour cette demande.','Data unavailable for this request.')} ${retryLink()} ${link(href(v),t('Réinitialiser','Reset'))}</div>`;
   out.setAttribute('aria-busy','false');
  }
 }
 function filter(form){
  if(!root.isConnected||!form.reportValidity())return;
  Object.assign(p,params(new URLSearchParams(new FormData(form))));
  for(const el of form.elements)if(!el.value)delete p[el.name];
  delete p.page;
  const advanced=form.querySelector('a[href*="view=screener"]');
  if(v==='companies'&&advanced)advanced.href=base+'?'+new URLSearchParams({view:'screener',...p});
  const search='?'+new URLSearchParams({view:v,...p});
  history.replaceState(null,'',base+search);
  host.dataset.mounted=[id,lang,account,search].join('|');
  refresh(false);
 }
 root.oninput=ev=>{
  const field=ev.target;
  if(!field.closest('[data-filter]')||ev.isComposing)return;
  // WebKit ports without a date picker expose the field as text and ignore min.
  if(field.name==='until'&&field.min&&field.type==='text'){
   const x=field.value;
   field.setCustomValidity(x&&(x<field.min||new Date(x).toJSON()?.slice(0,10)!==x)
    ?t('Date invalide','Invalid date')+' ≥ '+field.min:'');
  }
  // Only refresh() supersedes a request, after filter() validates the form.
  clearTimeout(timer);
  timer=setTimeout(()=>filter(field.form),field.tagName==='SELECT'?0:320);
 };
 root.onsubmit=ev=>{
  if(ev.target.matches('[data-filter]')){ev.preventDefault();clearTimeout(timer);filter(ev.target)}
 };
 const money=(ev,open)=>{
  const b=ev.target.closest('[data-money]');
  if(!b)return;
  b.dataset.short||=b.textContent;
  b.textContent=open?b.dataset.money:b.dataset.short;
 };
 root.onpointerover=ev=>money(ev,true);
 root.addEventListener('focusin',root.onpointerover);
 root.onpointerout=ev=>{if(ev.target!==document.activeElement)money(ev,false)};
 root.addEventListener('focusout',ev=>money(ev,false));
 root.onclick=ev=>{
  money(ev,true);
  const a=ev.target.closest('a');
  if(!id&&a?.pathname===base&&a.origin===location.origin&&!ev.metaKey&&!ev.ctrlKey&&!ev.shiftKey&&!ev.altKey&&!ev.button){
   ev.preventDefault();
   history.pushState(null,'',a.href);
   host.dataset.mounted='';
   boot();
   host.querySelector('h1')?.focus();
  }
 };
 root.onkeydown=ev=>{if(ev.key==='Escape')root.querySelector('.pm-tools').open=false};
 refresh(true);
}

if(typeof window!=='undefined'){
 boot();
 new MutationObserver(boot).observe(document.documentElement,{attributes:true,attributeFilter:['data-ready','data-language','data-account','data-view','data-id'],subtree:true});
 for(const event of ['pageshow','popstate'])window.addEventListener(event,boot);
}
