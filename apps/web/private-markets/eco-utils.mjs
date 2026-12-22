export const escape = v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const formatter=lang=>(n,d=2)=>Number.isFinite(n)?n.toLocaleString(lang+'-CA',{maximumFractionDigits:d}):'—';
export const finite=Number.isFinite;
export const avg=v=>v.length?v.reduce((s,x)=>s+x,0)/v.length:null;
export const change=(x,y)=>finite(x)&&finite(y)&&y!==0?(x/y-1)*100:null;
export function read(key,other){try{return JSON.parse(localStorage.getItem(key))??other}catch{return other}}
export function save(key,value){try{localStorage.setItem(key,JSON.stringify(value));return true}catch{return false}}
const requests=new Map();
export async function api(path){
 if(!/^\/[a-z][a-z0-9-]*\//.test(path)||path.includes('..'))return null;
 const old=requests.get(path);
 if(old&&Date.now()-old.at<(path.startsWith("/fixed-income/decisions")?15000:120000))return old.data;
 const data=fetch('/api/anatole/api/v1'+path,{signal:AbortSignal.timeout(22000),credentials:'omit'}).then(r=>r.ok?r.json():null).catch(()=>null);
 requests.set(path,{at:Date.now(),data});
 const result=await data;
 if(!result&&requests.get(path)?.data===data)requests.delete(path);
 return result;
}
export function select(name,label,items,current){
 return `<label>${escape(label)}<select name="${escape(name)}">${Object.entries(items).map(([k,v])=>`<option value="${escape(k)}" ${String(current)===k?'selected':''}>${escape(v)}</option>`).join('')}</select></label>`;
}
export const field=(k,label,x,min=-100,max=100,step='any')=>`<label>${escape(label)}<input required type="number" name="${k}" value="${escape(x)}" min="${min}" max="${max}" step="${step}"></label>`;
export const stat=(k,v,extra='')=>`<div class="stat"><small>${escape(k)}</small><strong>${escape(v)}</strong><small>${escape(extra)}</small></div>`;
export function source(url,label){
 try{if(new URL(url).protocol==='https:')return `<a href="${escape(url)}" target="_blank" rel="noopener noreferrer">${escape(label)} ↗</a>`}catch{}
 return escape(label);
}
export function download(rows,name='Anatole'){
 const csv=rows.map(r=>r.map(x=>{let s=String(x??'');if(typeof x==='string'&&/^[\s]*[=+@-]/.test(x))s="'"+s;return '"'+s.replaceAll('"','""')+'"'}).join(',')).join('\r\n');
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}));a.download=name+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
}
export const palette=['#109982','#4486df','#d18a24','#d05a89','#9261dd','#169cb5'];
export const chip=(label,i,color)=>`<span><i class="swatch" style="background:${typeof color==='string'?color:palette[i%6]}"></i>${escape(label)}</span>`;
export const table=(heads,rows)=>`<div class="scroll" tabindex="0"><table data-mobile-scroll><thead><tr>${heads.map(x=>'<th scope="col">'+escape(x)+'</th>').join('')}</tr></thead><tbody>${rows.map(r=>'<tr>'+r.map(v=>'<td>'+v+'</td>').join('')+'</tr>').join('')}</tbody></table></div>`;
export function values(form){return Object.fromEntries([...form.elements].filter(i=>i.name).map(i=>[i.name,i.type==='number'?i.valueAsNumber:i.type==='checkbox'?i.checked:i.value]))}
export function queryView(view,params={}){
 const proc=new URLSearchParams({view,...params});return '/canada/observatoire?'+escape(String(proc))
}

const names={CA:['Canada','Canada'],QC:['Québec','Quebec'],ON:['Ontario','Ontario'],BC:['Colombie-Britannique','British Columbia'],AB:['Alberta','Alberta'],SK:['Saskatchewan','Saskatchewan'],MB:['Manitoba','Manitoba'],NB:['Nouveau-Brunswick','New Brunswick'],NS:['Nouvelle-Écosse','Nova Scotia'],PE:['Île-du-Prince-Édouard','Prince Edward Island'],NL:['Terre-Neuve-et-Labrador','Newfoundland and Labrador'],NT:['Territoires du Nord-Ouest','Northwest Territories'],NU:['Nunavut','Nunavut'],YT:['Yukon','Yukon']};
export function regions(lang){return Object.fromEntries(Object.entries(names).map(([k,v])=>[k,v[lang==='en'?1:0]]))}
export function period(date,t,quarterly=false,month="long") {
  if(!date || !/^\d{4}-\d{2}(-\d{2})?$/.test(date))return date;
  if(quarterly)return t("T","Q")+Math.ceil(Number(date.slice(5,7))/3)+" "+date.slice(0,4);
  const day=date.length===10;
  const instant=new Date(date+(day?"":"-01")+"T00:00:00Z");
  if(!finite(instant.getTime()))return date;
  return instant.toLocaleDateString(t("fr-CA","en-CA"),{
    timeZone:"UTC",month,year:"numeric",day:day?"numeric":undefined
  });
}

export function notify(title,body,tag){
 try{if(window.Notification?.permission==='granted'){new Notification('Anatole · '+title,{body,tag});return true}}catch{}
 return false;
}
