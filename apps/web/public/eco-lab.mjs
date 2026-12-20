import {escape, formatter, api, download, select, read, save} from './eco-utils.mjs';

const modules = {
  'eco-quality':['quality'],
  'fi-curves':['curve','heatmap','international','decisions','real','spreads'],
  'fi-registry':['registry','auctions','sustainable','wall'],
  'eco-finance':['finance','map','province','index','compare'],
  'eco-charts':['transmission','monitor','focus'],
  'eco-calendar':['calendar','news'],
  'eco-funds':['funds'],
  'eco-sim':['shock','ladder','income','risk','portfolio','renewal'],
  'eco-markets':['shopping','alerts']
};
async function openLab(container) {
  const panel=container.querySelector('[data-lab-panel][data-ready]');
  if(!panel)return;
  const view=container.dataset.economic;
  const lang=document.documentElement.dataset.language==='en'?'en':'fr';
  const id=[view,lang,location.search,panel.dataset.account||''].join(':');
  if(panel.dataset.mounted===id)return;
  const name=Object.keys(modules).find(k=>modules[k].includes(view));
  if(!name)return;
  container.dataset.mounted=panel.dataset.mounted=id;
  const active=container.querySelector('header nav [aria-current]');
  if(active&&active.parentElement.scrollWidth>active.parentElement.clientWidth){
    const nav=active.parentElement;
    nav.scrollLeft+=active.getBoundingClientRect().left-nav.getBoundingClientRect().left-6;
  }
  const root=document.createElement('div');
  root.className="lab-content";
  const t=(a,b)=>lang==='fr'?a:b;
  root.innerHTML='<p role="status" class="panel">'+t('Chargement des observations…','Loading observations…')+'</p>';
  panel.replaceChildren(root);
  const ctx={view,lang,t,api,escape,fmt:formatter(lang),download,select,read,save,account:panel.dataset.account,params:new URLSearchParams(location.search)};
  try{
    if(name.startsWith('fi-')&&!document.querySelector('link[data-lab-css="'+name+'"]')){
      const css=document.createElement('link');css.rel='stylesheet';css.href='/'+name+'.css';css.dataset.labCss=name;document.head.append(css);
    }
    const mod=await import('./'+name+'.mjs');
    await mod.mount(root,ctx);
  }catch{
    root.innerHTML='<div class="notice" role="alert">'+t('Cette vue est momentanément indisponible.','This view is temporarily unavailable.')+' <a href="'+escape(location.pathname+location.search)+'">'+t('Réessayer','Try again')+'</a></div>';
  }
}
function boot(){document.querySelectorAll('[data-economic]').forEach(openLab)}
boot();
new MutationObserver(boot).observe(document.documentElement,{attributes:true,attributeFilter:['data-language']});
new MutationObserver(boot).observe(document.documentElement,{attributes:true,attributeFilter:['data-ready'],subtree:true});
window.addEventListener('pageshow',boot);
document.addEventListener('click',async event=>{
 const b=event.target.closest('[data-expand]');
 if(!b)return;
 const target=b.closest('.viz,.canvas');
 if(!target)return;
 if(document.fullscreenElement)await document.exitFullscreen();
 else if(target.requestFullscreen)await target.requestFullscreen().catch(()=>target.classList.toggle('big'));
 else target.classList.toggle('big');
});
