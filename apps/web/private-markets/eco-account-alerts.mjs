import {escape as e, table} from './eco-utils.mjs';

// Credentials stay in the same-origin HttpOnly cookie. A stale tab cannot address a new session.
export function accountAlerts(host,{t,fmt,lang,account},kinds,local){
 const states={pending:t('En attente','Pending'),triggered:t('Déclenchée','Triggered'),waiting:t('En veille','Watching'),suspended:t('En pause','Paused'),unavailable:t('Source à actualiser','Source pending'),muted:t('Désactivée','Muted')};
 const label=r=>e([kinds[r.kind],r.region,r.tenor,r.dir==='above'?'≥':r.dir==='below'?'≤':'',r.level??''].filter(x=>x!=='').join(' '));
 const date=x=>x?e(new Date(x).toLocaleString(lang+'-CA')):'—';
 const observation=v=>v?e([fmt(v.x,4),v.unit,v.date,v.tag].join(' ')):'—';
 const button=(key,txt,id='')=>`<button type="button" data-act="${key}" data-id="${e(id)}">${txt}</button>`;
 let model,offset=0,working=false;
 host.innerHTML=`<div class="controls"><h2>${t('Suivi automatique','Automatic monitoring')}</h2><span data-unread></span>${button('refresh',t('Actualiser','Refresh'))}</div>
 <p>${t('Le serveur surveille les règles du compte même navigateur fermé. Les règles locales restent sur cet appareil tant que vous ne les copiez pas.','Account rules run on the server even with the browser closed. Local rules stay on this device unless you copy them.')}</p>
 <p role="status" aria-live="polite"></p><div data-cloud></div>`;
 const msg=host.querySelector('[role=status]'),body=host.querySelector('[data-cloud]');
 function render(){
  const {rules,muted,unread_count,history,history_count,push_public_key,notifications_enabled}=model;
  host.querySelector('[data-unread]').textContent=unread_count+t(' non lues',' unread');
  const push=push_public_key&&'PushManager' in window&&'serviceWorker' in navigator;
  const open=body.querySelector('details')?.open;
  body.innerHTML=`${notifications_enabled?'':`<p class="notice">${t('Réactivez les alertes et la réception dans Anatole depuis vos notifications.','Enable alerts and in-app delivery in notification settings.')}</p>`}
  ${rules.length?table([t('Règle','Rule'),t('État','Status'),t('Dernier relevé','Latest data'),t('Vérification','Checked'),t('Dernier avis','Last sent'),''],rules.map(r=>[
   label(r)+'<br><small>'+date(r.created_at)+'</small>',states[r.state]||'—',observation(r.observation),date(r.last_checked_at),date(r.last_notified_at),
   button('toggle',r.active?t('Suspendre','Pause'):t('Réactiver','Resume'),r.id)+button('delete',t('Retirer','Remove'),r.id)
  ])):t('Aucune règle enregistrée sur ce compte.','No account rules yet.')}
  <div class="controls">${button('copy',t('Copier mes règles locales vers ce compte','Copy local rules into this account'))}<a href="/notifications">${t('Toutes mes notifications','All my notifications')}</a></div>
  <details ${open?'open':''}><summary>${t('Catégories et avis','Categories and delivery')}</summary>
  <div class="controls">${Object.keys(kinds).map(k=>`<label><input type="checkbox" data-kind="${k}" ${muted.includes(k)?'':'checked'}>${e(kinds[k])}</label>`).join('')}</div>
  ${push?button('push',t('Autoriser Web Push sur cet appareil','Allow Web Push on this device'))+button('stop',t('Désactiver sur cet appareil','Disable on this device')):t('Web Push indisponible. Les avis du compte restent accessibles ici.','Web Push unavailable. Account notifications remain accessible here.')}</details>
  <h3>${t('Historique','History')} · ${history_count}</h3>
  ${history.length?table([t('Déclenchement','Triggered'),t('Alerte','Alert'),t('Relevé','Observation')],history.map(h=>[date(h.created_at),(!h.read_at?'● ':'')+label(h),observation(h)])):t('Aucun déclenchement.','No events yet.')}
  <div class="controls">${unread_count?button('read',t('Tout marquer comme lu','Mark all as read')):''}${offset>0?button('new',t('Plus récentes','Newer')):''}${offset+50<history_count?button('old',t('Plus anciennes','Older')):''}</div>`;
 }
 async function request(path='',method='GET',payload){
  if(working||!host.isConnected)return false;
  working=true;host.setAttribute('aria-busy','true');msg.textContent=t('Vérification…','Checking…');
  try{
   const response=await fetch('/api/notifications/macro'+path,{method,cache:'no-store',credentials:'same-origin',headers:{'X-Anatole-Account':account,'Content-Type':'application/json'},body:payload?JSON.stringify(payload):undefined,signal:AbortSignal.timeout(15000)});
   if(!response.ok){
    if([401,403,409].includes(response.status)){body.replaceChildren();host.querySelector('[data-unread]').textContent='';model=null}
    throw new Error();
   }
   model=await response.json();
   if(!host.isConnected)return false;
   offset=method==='GET'?Number(new URL(response.url,location.href).searchParams.get('offset')):0;
   render();msg.textContent=method==='GET'?'':t('Enregistré sur ce compte.','Saved to this account.');
   return true;
  }catch{msg.textContent=t('Opération non confirmée. Vérifiez la connexion au compte, les seuils et la limite de 100 règles, puis actualisez.','Operation unconfirmed. Check your session, thresholds and the 100-rule limit, then refresh.');return false}
  finally{host.removeAttribute('aria-busy');working=false}
 }
 const refresh=()=>request('?offset='+offset);
 const add=rule=>request('/rules','POST',{rules:[rule]});
 host.onclick=async ev=>{
  const b=ev.target.closest('[data-act]');
  if(!b||working)return;
  const {act,id}=b.dataset;
  if(act==='refresh')return refresh();
  if(!model)return;
  if(act==='copy'){
   const rules=local().map(({kind,region,dir,tenor,level})=>({kind,region,dir,tenor,level}));
   if(!rules.length){msg.textContent=t('Aucune règle locale.','No local rules.');return}
   return request('/rules','POST',{rules});
  }
  if(act==='toggle')return request('/rules/'+id,'PATCH',{active:!model.rules.find(r=>r.id===id).active});
  if(act==='delete')return request('/rules/'+id,'DELETE');
  if(act==='read')return request('/read-all','POST');
  if(act==='old'||act==='new')return request('?offset='+(offset+(act==='old'?50:-50)));
  if(act==='push'||act==='stop'){
   try{
    if(act==='push'&&await Notification.requestPermission()!=='granted')throw new Error();
    const sw=await navigator.serviceWorker.register('/macro-push.js',{scope:'/macro-notices/'});
    if(!sw.active)await new Promise((ok,no)=>{const timer=setTimeout(no,8000);sw.installing?.addEventListener('statechange',ev=>{if(ev.target.state==='activated'){clearTimeout(timer);ok()}})});
    let sub=await sw.pushManager.getSubscription();
    if(act==='stop'){
     if(sub&&await request('/push','DELETE',{endpoint:sub.endpoint}))await sub.unsubscribe();
    }else{
     const fresh=!sub;
     sub??=await sw.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:model.push_public_key});
     if(!await request('/push','PUT',{endpoint:sub.endpoint,consent:true})&&fresh)await sub.unsubscribe();
    }
   }catch{msg.textContent=t('Abonnement non confirmé. Vérifiez les permissions de cet appareil.','Subscription not confirmed. Check device permissions.')}
  }
 };
 host.onchange=async ev=>{
  if(!ev.target.dataset.kind||!model)return;
  const muted=[...body.querySelectorAll('[data-kind]:not(:checked)')].map(x=>x.dataset.kind);
  if(!await request('/preferences','PUT',{muted})&&model)render();
 };
 const timer=setInterval(()=>{if(!host.isConnected)clearInterval(timer);else if(!document.hidden&&!host.contains(document.activeElement))void refresh()},60000);
 return {add,refresh}
}
