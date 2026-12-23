import {api,read,save,notify,formatter} from './eco-utils.mjs';
const key='anatole:alerts:ratewatch:1';
const en=()=>document.documentElement.dataset.language==='en';
export function transition(rule,data){
 const confirmed=data.last.date===rule.date;
 const panel=data.meeting?.date===rule.date&&data.panel;
 const above=panel?.shares&&panel.shares[rule.index]>=rule.level;
 const lead=panel?.leaders?.join();
 const fire=!!(confirmed||lead&&rule.lead&&lead!==rule.lead||above&&rule.above===false);
 return {confirmed,lead,above,fire};
}
function bind(root){
 const one=q=>root.querySelector(q),form=one('[data-alert]'),time=Date.parse(root.dataset.rw);
 // React owns the server fallback. Live text must not alter the hydrated children.
 const live=q=>one(q)?.attachShadow({mode:'open'});
 const timer=live('[data-timer]'),label=live('[data-status]');
 const message=(a,b)=>label.textContent=en()?b:a;
 let next=0;
 if(form){
  const button=one('[data-arm]'),stop=one('[data-off]'),field=one('[data-alert] input'),select=one('[data-alert] select');
  const sync=()=>{
   const rule=read(key,null);
   button.hidden=field.disabled=select.disabled=!!rule;stop.hidden=!rule;
   if(rule){select.selectedIndex=rule.index;field.value=rule.level;label.textContent='RateWatch · '+rule.date+' · '+rule.level+' %'}
   else label.textContent='';
  };
  stop.onclick=()=>{if(save(key,null))sync()};
  button.onclick=async()=>{
   if(!field.reportValidity())return;
   if(!save(key,{index:select.selectedIndex,level:+field.value,date:form.dataset.alert}))return message("Stockage indisponible","Storage unavailable");
   sync();
   await window.Notification?.requestPermission().catch(()=>{});
   next=0;
   tick();
  };
  if(read(key,null))sync();
  const inputs=[...root.querySelectorAll('[data-sim] input')];
  one('[data-sim]').oninput=async()=>{
   const {mortgage}=await import('./eco-math.mjs');
   const [decision,loan,rate,years,client,amount,duration,move]=inputs.map(i=>i.validity.valid?i.valueAsNumber:NaN);
   const payment=r=>mortgage(loan,r,years,12,1).payment;
   const out=root.querySelectorAll('[data-effect]'),fmt=formatter(en()?'en':'fr'),dv=amount*duration/10000;
   const target=one('[data-sim]').dataset.sim;
   one('[data-target]').textContent=target&&Number.isFinite(decision)?fmt(+target+decision/100)+' %':'—';
   out[0].textContent=Number.isFinite(decision+loan+rate+years+client)&&rate+client/100>=0?fmt(payment(rate+client/100)-payment(rate))+' CAD':'—';
   out[1].textContent=Number.isFinite(decision+dv+move)?fmt(dv)+' / '+fmt(-move*dv)+' CAD':'—';
  };
 }
 async function tick(){
  if(!root.isConnected){clearInterval(handle);return}
  if(document.hidden)return;
  const now=Date.now(),minutes=Math.ceil((time-now)/60000);
  const display=minutes>0?Math.floor(minutes/1440)+(en()?' d ':' j ')+Math.floor(minutes/60)%24+' h '+minutes%60+' min':
   en()?'Awaiting statement':'En attente du communiqué';
  if(timer.textContent!==display)timer.textContent=display;
  const rule=form&&read(key,null);
  const distance=(Date.parse(root.dataset.next)-now)/1000;
  const near=distance<=900&&distance>=-7200;
  if(now<next||!rule&&!near)return;
  next=now+(near?30000:300000);
  const data=await api('/fixed-income/decisions?watch=true'+(rule?'&meeting='+rule.date:''));
  if(!data?.last||!root.isConnected)return;
  if(rule&&read(key,null)?.date===rule.date){
   const {confirmed,lead,above,fire}=transition(rule,data);
   if(fire){
    const body=(confirmed?(en()?'Confirmed':'Décision confirmée'):(en()?'Scenario changed':'Scénario modifié'))+' · '+rule.date;
    label.textContent=body;notify('RateWatch',body,'rw-'+rule.date)
   }
   if(confirmed){save(key,null);one('[data-off]').hidden=true;one('[data-arm]').hidden=false;form.querySelectorAll(':disabled').forEach(x=>x.disabled=false)}
   else if(lead)save(key,{...rule,lead,above});
  }
  if(data.last.date!==root.dataset.seen||data.upcoming?.[0]?.at!==root.dataset.next)location.reload()
 }
 const handle=setInterval(tick,15000);
 tick();
}
if(typeof document!=='undefined'){
 const boot=()=>document.querySelectorAll('[data-rw]').forEach(x=>{if(!x._watch){x._watch=true;bind(x)}});
 boot();
 new MutationObserver(boot).observe(document.body,{childList:true,subtree:true});
}
