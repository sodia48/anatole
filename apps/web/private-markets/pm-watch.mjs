import {escape as e,select} from './eco-utils.mjs';
import {box,small,icon,list,link,href,entity,join,enums} from './pm-ui.mjs';

export async function send(account,body){
 if(!account)throw Error();
 const r=await fetch('/api/notifications/private-markets',{
  method:body?'POST':'GET',headers:{'X-Anatole-Account':account,'Content-Type':'application/json'},
  credentials:'same-origin',cache:'no-store',body:JSON.stringify(body),signal:AbortSignal.timeout(25000)
 });
 if(!r.ok)throw Error();
 return r.json();
}

function login({t}){
 return link('/parametres?section=account',icon('Star')+t('Se connecter pour gérer ses favoris, alertes et recherches','Sign in to manage your favorites, alerts and searches'),'pm-more');
}
const button=(act,id,txt)=>`<button data-action="${act}" data-key="${e(id)}">${txt}</button>`;
function listener(root,{account,t},draw){
 let busy=false;
 root.onclick=async ev=>{
  const btn=ev.target.closest('[data-action]');
  if(!btn||busy)return;
  const {action,key:id}=btn.dataset;
  let body={action,id};
  if(action==='alert')body={action,target_id:id,kind:root.querySelector('select').value};
  if(action==='favorite'||action==='unfavorite')body={action,target_id:id};
  if(action==='save'){
   const input=root.querySelector('input');
   if(!input.reportValidity()||!input.value.trim())return;
   const q=new URLSearchParams(location.search);
   q.delete('view');
   q.delete('page');
   body={action,name:input.value.trim(),query:q.toString()};
  }
  busy=btn.disabled=true;
  const msg=root.querySelector('[role=status]');
  msg.textContent=t('Enregistrement…','Saving…');
  try{
   const data=await send(account,body);
   if(!root.isConnected)return;
   draw(data);
   root.querySelector('[role=status]').textContent=t('Enregistré','Saved');
  }catch{msg.textContent=t('Échec de l’enregistrement. Vérifiez votre connexion.','Could not save. Check your connection.')}
  finally{busy=btn.disabled=false}
 };
}
const status='<small role="status"></small>';

export function saving(root,c){
 const {account,t,more}=c;
 root.innerHTML=account?`<div class="pm-actions"><label>${t('Nom de la recherche','Search name')}<input maxlength="60" required></label>
 ${button('save','',icon('Save')+t('Enregistrer','Save'))}${more('watch')}${status}</div>`:login(c);
 if(account)listener(root,c,()=>{});
}

export async function follow(root,c){
 const {id,account,t,opts,more}=c;
 if(!account){root.innerHTML=login(c);return}
 const draw=d=>{
  const found=d.favorites.some(x=>x.id===id);
  root.innerHTML=`<div class="pm-actions">
  ${button(found?'unfavorite':'favorite',id,icon('Star')+(found?t('Retirer des favoris','Unfavorite'):t('Ajouter aux favoris','Add to favorites')))}
  ${select('alert',t('Événement','Event'),opts(enums.alert))}
  ${button('alert',id,icon('BellPlus')+t('Créer une alerte','Create alert'))}${more('watch')}${status}</div>`;
 };
 try{draw(await send(account));listener(root,c,draw)}
 catch{root.innerHTML=login(c)}
}

function panel({t,l,date,more},d){
 const remove=(action,id)=>button(action,id,t('Retirer','Remove'));
 const show=(title,xs,row,other)=>box(title,list(xs,x=>`<article>${row(x)}</article>`)||small(t('Aucun élément','No items')),other);
 return status+`<div class="pm-grid">${show(t('Favoris','Favorites'),d.favorites,x=>entity(x,x.kind==='investor')+remove('unfavorite',x.id),more('companies'))}
 ${show(t('Recherches enregistrées','Saved searches'),d.searches,x=>link(href('screener',Object.fromEntries(new URLSearchParams(x.query))),e(x.name))+remove('remove_search',x.id),more('screener'))}</div>`+
 show(t('Mes alertes','My alerts'),d.alerts,x=>`<b>${join([e(x.name),l(x.kind)])}</b>
 <div class="pm-actions">${button('toggle_alert',x.id,x.active?t('Suspendre','Pause'):t('Activer','Enable'))}${remove('remove_alert',x.id)}</div>`,link('/alertes',t('Centre d’alertes','Alerts center')))+
 show(t('Historique','History'),d.history,x=>small(date(x.date))+(x.company_id?entity({id:x.company_id,name:x.title}):e(x.title)));
}

export async function render(c){
 return c.account?panel(c,await send(c.account)):box(c.l('watch'),login(c));
}

export function bind(root,c){
 if(c.account)listener(root,c,d=>{root.innerHTML=panel(c,d)});
}
