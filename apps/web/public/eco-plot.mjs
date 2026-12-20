import {period as dateLabel,palette,escape as e,finite,avg,chip,download} from './eco-utils.mjs';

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
export function radar(labels,series,colors=palette){
 const xy=(i,r)=>[170+Math.sin(i*2*Math.PI/labels.length)*r,153-Math.cos(i*2*Math.PI/labels.length)*r];
 const poly=values=>values.map((v,i)=>xy(i,v)).join(' ');
 return `<svg class="chart" viewBox="0 0 340 310" role="img" aria-label="Radar">${[25,50,75,100].map(r=>`<polygon points="${poly(labels.map(()=>r))}" stroke="var(--border)" fill="none"/>`).join('')}
 ${series.map((v,i)=>`<polygon points="${poly(v)}" stroke-width="2.6" stroke="${colors[i]}" fill="${colors[i]}" fill-opacity=".1"/>`).join('')}
 ${labels.map((l,i)=>{let [x,y]=xy(i,124);return `<text x="${x}" y="${y}" text-anchor="middle" font-size="14" fill="var(--text)">${e(l)}</text>`}).join('')}</svg>`
}
// Reflow the existing SVG on resize, including fullscreen changes.
const layouts=new WeakMap();
let observer;
export function plot(box,rows,names,ctx,options={}){
 if(!box)return;
 const {fmt,t,lang}=ctx;
 const {dual=false,annotations=[],recessions=[],unit='',area=false,label='Anatole',
   colors=palette,codes=[],exportNames=names,period=String,phase='',bars=false,domain,step}=options;
 const valid=rows.filter(r=>r.slice(1).some(finite));
 if(valid.length<2){box.textContent=t('Deux observations sont nécessaires au tracé.','Two observations are needed for a chart.');return}
 const canada=['province','finance','index','compare','map','monitor','transmission'].includes(ctx.view);
 const rates=['ladder','income','risk','funds'].includes(ctx.view);
 const values=rows.flatMap(r=>r.slice(1)).filter(finite);
 const scales=names.map((_,k)=>{
   const list=dual?rows.map(r=>r[k+1]).filter(finite):values;
   if(!list.length)return null;
   let min=Math.min(...list),max=Math.max(...list);
   if(bars){min=Math.min(0,min);max=Math.max(0,max)}
   const pad=(max-min)*.06||Math.abs(max)*.05||1;
   if(domain)return domain;
   if(bars&&min===0&&max===0)return [0,1];
   return [bars&&min===0?0:min-pad,bars&&max===0?0:max+pad];
 });
 const short=new Intl.NumberFormat(lang+'-CA',{notation:'compact',maximumSignificantDigits:4});
 // Derived ratios have no meaningful precision at the floating point limit.
 const derived=unit==='Base 100'||/\/(hab\.|person|pers\.)/.test(unit)||domain||step;

 const detail=(n)=>derived&&n!==0&&Math.abs(n)<.0001?n.toLocaleString(lang+'-CA',{maximumSignificantDigits:4}):fmt(n,derived?4:20);
 const legend=names.map((name,k)=>{
   const side=dual?(k?t('Droite','Right'):t('Gauche','Left'))+' · ':'';
   return chip(side+name,k,colors[k]);
 }).join('');
 box.classList.add('viz');
 box.innerHTML=`<div class="legend">${legend} ${e(unit)} ${e(phase)}</div>
 <svg class="chart" role="img" aria-label="${e(names.join(' / '))}"></svg>
 <output aria-live="polite"></output><input type="range" aria-label="Observation" min="0" max="${rows.length-1}" value="${rows.indexOf(valid.at(-1))}">
 <div class="controls"><button type="button" data-download>CSV ↓</button><button type="button" data-expand>${t('Plein écran','Fullscreen')} ⛶</button></div>`;
 const find=q=>box.querySelector(q),slider=find('input'),svg=find('svg'),output=find('output');
 const date=d=>step===12?d.slice(0,4):step?dateLabel(d.slice(0,7),t,step===3,"short"):period(d);
 let left,spacing,previousWidth,active;
 function show(i){
   if(active===i)return;
   active=i;
   const row=rows[i];
   const content=[date(row[0]),phase,...names.map((n,j)=>n+'  '+(finite(row[j+1])?(canada?detail(row[j+1]):fmt(row[j+1]))+' '+unit:'—'))].filter(Boolean);
   output.textContent=content.join(' · ');
   find('[data-marker]').setAttribute('transform','translate('+(left+spacing*i)+' 0)');
   slider.value=String(i);slider.setAttribute('aria-valuetext',output.textContent);
 }
 function draw(){
   const w=svg.clientWidth;
   if(!w||previousWidth===w)return;
   previousWidth=w;
   const h=canada?(w<550?336:w<850?380:446):rates?(w<550?326:360):Math.min(420,Math.max(245,w*.36));
   const bottom=h-34,top=18;
   const margin=w<400?(rates?66:54):76;
   const right=w-(dual?margin:codes.length&&w>560?55:12);
   const span=right-margin;
   spacing=span/(rows.length-(bars?0:1));
   left=margin+(bars?spacing/2:0);
   const x=i=>left+spacing*i;
   const y=(v,[lo,hi])=>top+(hi-v)/(hi-lo)*(bottom-top);
   svg.setAttribute('viewBox',`0 0 ${w} ${h}`);
   const parts=[],add=html=>parts.push(html);
   for(const [a,b] of recessions){
     const i=rows.findIndex(r=>r[0]>=a),j=rows.findLastIndex(r=>String(r[0]).slice(0,7)<=b);
     if(i>=0&&i<=j)add(`<rect x="${x(i)}" y="${top}" width="${Math.max(1,x(j)-x(i))}" height="${bottom-top}" fill="var(--muted)" opacity=".14"/>`);
   }
   const markOpacity=annotations.length>span/10 ? .18 : .4;
   const marks=new Set(annotations.map(d=>String(d).slice(0,7)));
   rows.forEach(([d],i)=>{if(marks.has(String(d).slice(0,7)))add(`<path d="M${x(i)} ${top}V${bottom}" stroke="var(--muted)" opacity="${markOpacity}" stroke-dasharray="3 5"/>`)});
   for(let i=0;i<=5;i++){
     const cy=top+i*(bottom-top)/5;
     add(`<path d="M${margin} ${cy}H${right}" stroke="var(--border)" opacity=".6"/>`);
     scales.slice(0,dual?2:1).forEach((s,k)=>{
       if(!s)return;
       const val=s[1]-(s[1]-s[0])*i/5;
       add(`<text x="${k?right+5:margin-5}" y="${cy+4}" text-anchor="${k?'start':'end'}">${e(short.format(Math.abs(val)<1e-12?0:val))}</text>`);
     });
   }
   let count=Math.min(rows.length-1,Math.max(1,Math.floor(span/115)));
   // Rounding tick indices can squeeze two dates into a single observation gap.
   while(rates&&count>1&&Math.floor((rows.length-1)/count)*spacing<136)count--;
   for(let i=0;i<=count;i++){
     const index=Math.round(i*(rows.length-1)/count);
     add(`<text x="${i===0?3:i===count?w-3:x(index)}" y="${h-8}" text-anchor="${i===0?'start':i===count?'end':'middle'}">${e(date(rows[index][0]))}</text>`);
   }
   const labels=[];
   scales.forEach((s,k)=>{
     if(!s)return;
     const color=colors[k%colors.length]||palette[k%palette.length],zero=y(0,s);
     if(!dual&&!k&&zero>=top&&zero<=bottom)add(`<path d="M${margin} ${zero}H${right}" stroke="var(--muted)"/>`);
     let d='',continuous=false;
     const last=rows.findLastIndex(row=>finite(row[k+1]));
     rows.forEach((row,i)=>{
       const v=row[k+1];
       if(!finite(v)){continuous=false;return}
       const cx=x(i),cy=y(v,s);
       if(bars){
         add(`<rect x="${cx-spacing*.34}" width="${spacing*.68}" y="${Math.min(zero,cy)}" height="${Math.abs(zero-cy)}" fill="${color}" opacity=".88"/>`);
         return;
       }
       const gap=i>0&&(typeof row[0]==='number'?row[0]-rows[i-1][0]>(options.interval??1):step&&((Date.parse(row[0])-Date.parse(rows[i-1][0]))/86400000>step*32));
       d+=(continuous&&!gap?'L':'M')+cx.toFixed(2)+','+cy.toFixed(2);
       continuous=true;
       if(i===last||rows.length<18||gap||!finite(rows[i-1]?.[k+1]))add(`<circle cx="${cx}" cy="${cy}" r="${i===last?4.5:3}" fill="${color}" stroke="var(--panel)"/>`);
       if(i===rows.length-1&&w>560&&codes[k]&&labels.every(n=>Math.abs(cy-n)>18)){
         labels.push(cy);
         add(`<text x="${cx+10}" y="${cy+4}" font-weight="700">${e(codes[k])}</text>`);
       }
     });
     if(area&&!k&&d.indexOf('M',1)<0&&valid.length===rows.length&&!bars)add(`<path d="${d}L${right},${bottom}L${left},${bottom}Z" fill="${color}" opacity=".08"/>`);
     if(!bars)add(`<path d="${d}" fill="none" stroke="${color}" stroke-linejoin="round" stroke-width="${names.length>3?2.4:3}"/>`);
   });
   svg.innerHTML=parts.join('')+`<path data-marker d="M0,${top}V${bottom}" stroke="var(--text)" stroke-dasharray="4 4"/>`;
   active=null;show(slider.valueAsNumber);
 }
 slider.oninput=()=>show(slider.valueAsNumber);
 svg.onpointerdown=svg.onpointermove=e=>{
   if(!spacing)return;
   const point=svg.createSVGPoint();point.x=e.clientX;point.y=e.clientY;
   const px=point.matrixTransform(svg.getScreenCTM().inverse()).x;
   show(Math.max(0,Math.min(rows.length-1,Math.round((px-left)/spacing))));
 };
 find('[data-download]').onclick=()=>download([[options.xLabel??'Date',...exportNames],...valid],label);
 observer??=new ResizeObserver(entries=>entries.forEach(({target})=>{
   if(target.isConnected)layouts.get(target)?.();
   else observer.unobserve(target);
 }));
 layouts.set(svg,draw);
 observer.observe(svg);
 draw();
}
