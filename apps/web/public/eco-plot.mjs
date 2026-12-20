import {palette,escape,finite,avg,chip,download} from './eco-utils.mjs';

export function corr(pairs,need=6){
 if(pairs.length<need)return null;
 const x=avg(pairs.map(p=>p[0])),y=avg(pairs.map(p=>p[1]));
 let xy=0,xx=0,yy=0;
 for(const [a,b] of pairs){xy+=(a-x)*(b-y);xx+=(a-x)**2;yy+=(b-y)**2}
 return xx&&yy?Math.max(-1,Math.min(1,xy/Math.sqrt(xx*yy))):null;
}
export function slope(pairs,need=12){
 if(pairs.length<need)return null;
 const x=avg(pairs.map(p=>p[0])),y=avg(pairs.map(p=>p[1]));
 const xx=pairs.reduce((s,[a])=>s+(a-x)**2,0);
 return xx?pairs.reduce((s,[a,b])=>s+(a-x)*(b-y),0)/xx:null;
}
export function base100(rows){
 const anchor=rows.find(r=>r.slice(1).every(n=>finite(n)&&n>0));
 if(!anchor)return [];
 return rows.slice(rows.indexOf(anchor)).map(([d,...v])=>[d,...v.map((n,i)=>finite(n)?100*n/anchor[i+1]:null)]);
}
export function radar(labels,series){
 const xy=(i,r)=>[170+Math.sin(i*2*Math.PI/labels.length)*r,153-Math.cos(i*2*Math.PI/labels.length)*r];
 const poly=values=>values.map((v,i)=>xy(i,v)).join(' ');
 return `<svg class="chart" viewBox="0 0 340 310" role="img" aria-label="Radar">${[25,50,75,100].map(r=>`<polygon points="${poly(labels.map(()=>r))}" stroke="var(--border)" fill="none"/>`).join('')}
 ${series.map((v,i)=>`<polygon points="${poly(v)}" stroke-width="2" stroke="${palette[i]}" fill="${palette[i]}" fill-opacity=".1"/>`).join('')}
 ${labels.map((l,i)=>{let [x,y]=xy(i,124);return `<text x="${x}" y="${y}" text-anchor="middle" font-size="11" fill="var(--text)">${escape(l)}</text>`}).join('')}</svg>`
}
export function plot(box,rows,names,ctx,{dual=false,annotations=[],recessions=[],unit='',area=false,label='Anatole'}={}){
 const {fmt,t}=ctx;
 if(!box)return;
 rows=rows.filter(r=>r.slice(1).some(finite));
 if(rows.length<2){box.textContent=t('Deux observations sont nécessaires au tracé.','Two observations are needed for a chart.');return}
 const width=box.clientWidth<520?370:820, h=width<520?245:285, margin=width<520?54:74, span=width-margin*2;
 const gx=i=>margin+i/(rows.length-1)*span;
 const vals=rows.flatMap(r=>r.slice(1)).filter(finite);
 const scales=names.map((_,i)=>{
  let list=dual?rows.map(r=>r[i+1]).filter(finite):vals;
  if(!list.length)return null;
  let min=Math.min(...list),max=Math.max(...list);
  if(min===max){min-=1;max+=1}
  return {min,max,y:x=>15+(max-x)/(max-min)*(h-40)}
 });
 const short=n=>new Intl.NumberFormat(ctx.lang+'-CA',{notation:'compact',maximumFractionDigits:2}).format(n);
 const band=d=>rows.findIndex(r=>String(r[0]).slice(0,7)>=d);
 const shades=recessions.map(([a,b])=>{
  if(b<String(rows[0][0]).slice(0,7)||band(a)<0)return '';
  return `<rect x="${gx(band(a))}" y="15" width="${Math.max(1,gx(band(b)<0?rows.length-1:band(b))-gx(band(a)))}" height="${h-40}" fill="var(--muted)" opacity=".18"/>`
 }).join('');
 const marks=[...new Set(annotations.map(d=>String(d).slice(0,7)))].map(d=>{
  const i=rows.findIndex(r=>String(r[0]).slice(0,7)===d);
  return i<0?'':`<path d="M${gx(i)},15v${h-40}" stroke="var(--muted)" opacity=".36" stroke-dasharray="3 4"/>`
 }).join('');
 const ticks=[0,.25,.5,.75,1].map(q=>{
  const y=15+q*(h-40);
  return `<path d="M${margin},${y}h${span}" stroke="var(--border)"/>`+scales.slice(0,dual?2:1).map((s,i)=>s?`<text x="${i?width-margin+5:margin-5}" y="${y+4}" text-anchor="${i?'start':'end'}">${escape(short(s.max-q*(s.max-s.min)))}</text>`:'').join('');
 }).join('');
 const lines=scales.map((s,k)=>{
  if(!s)return '';
  const pts=rows.map((r,i)=>finite(r[k+1])?gx(i).toFixed(1)+','+s.y(r[k+1]).toFixed(1):null);
  const d=pts.map((p,i)=>p?(pts[i-1]?'L':'M')+p:'').join('');
  return (area&&k===0&&pts.every(Boolean)?`<path d="${d}L${gx(pts.length-1)},${h-25}L${margin},${h-25}Z" fill="${palette[k]}" opacity=".09"/>`:'')+
    `<path d="${d}" fill="none" stroke="${palette[k]}" stroke-width="2.4" vector-effect="non-scaling-stroke"/>`+pts.map((p,i)=>p&&(pts.length<18||!pts[i-1]||!pts[i+1])?`<circle cx="${gx(i)}" cy="${s.y(rows[i][k+1])}" r="3" fill="${palette[k]}"/>`:'').join('');
 }).join('');
 box.classList.add('viz');
 box.innerHTML=`<div class="legend">${names.map(chip).join('')} ${escape(unit)}</div>
 <svg class="chart" aria-label="${escape(names.join(' / '))}" role="img" viewBox="0 0 ${width} ${h}">${shades+ticks+marks+lines}
 <path data-marker d="M0,15v${h-40}" stroke="var(--text)" stroke-dasharray="5 3"/>
 <text x="${margin}" y="${h-4}">${escape(rows[0][0])}</text><text x="${width-margin}" y="${h-4}" text-anchor="end">${escape(rows.at(-1)[0])}</text></svg>
 <output aria-live="polite"></output><input type="range" aria-label="${t('Observation','Observation')}" min="0" max="${rows.length-1}" value="${rows.length-1}">
 <div class="controls"><button type="button" data-download>CSV ↓</button><button type="button" data-expand>${t('Plein écran','Fullscreen')} ⛶</button></div>`;
 const slider=box.querySelector('input'),svg=box.querySelector('svg');
 function show(i){
  const r=rows[i],text=[r[0],...names.map((n,j)=>n+' '+fmt(r[j+1]))].join(' · ');
  box.querySelector('output').textContent=text;
  box.querySelector('[data-marker]').setAttribute('transform','translate('+gx(i)+' 0)');
  slider.value=String(i);slider.setAttribute('aria-valuetext',text);
 }
 slider.oninput=()=>show(slider.valueAsNumber);
 svg.onpointerdown=svg.onpointermove=e=>{
  const p=svg.createSVGPoint();p.x=e.clientX;p.y=e.clientY;
  const x=p.matrixTransform(svg.getScreenCTM().inverse()).x;
  show(Math.round(Math.max(0,Math.min(1,(x-margin)/span))*(rows.length-1)))
 };
 box.querySelector('[data-download]').onclick=()=>download([['Date',...names],...rows],label);
 show(rows.length-1)
}
