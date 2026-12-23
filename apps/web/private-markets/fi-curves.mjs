// Financial calendars use publication dates, never the user's local midnight.
import { escape as esc, finite, formatter, stat, table, source, select, period as dateLabel, download, save, read } from './eco-utils.mjs';

const bills = ['1M','3M','6M','1Y'];
const bonds = ['2Y','3Y','5Y','7Y','10Y','Long'];
const tenors = [...bills,...bonds];
// Keep a visual discontinuity when an intermediate published term is absent.
const gaps = (keys,all)=>keys.map((k,i)=>i>0&&all.indexOf(k)!==all.indexOf(keys[i-1])+1);
const common = tenors.filter(k => k !== 'Long');
const periods = ['1D','1W','1M','3M','6M','YTD','1Y','3Y','5Y','10Y'];
const dates = r => r.history.map(([date])=>date);
const data = r => r?.history ?? [];
const values = r => new Map(data(r));
const usable = r => finite(r?.latest);
const options = (names,label) => Object.fromEntries(names.map(k=>[k,label(k)]));
const signed = (v, fmt) => finite(v) ? (v>0?'+':'')+fmt(v,4) : '—';
const when=(day,t)=>dateLabel(day,t,false,'short');
const empty = t => `<p class="notice" role="status">${t('Aucune observation vérifiable pour cette sélection. Essayez une autre période.','No verifiable observations for this selection. Try another period.')}</p>`;
const missing = (t, labels) => labels.length ? `<p class="muted">${t('Données indisponibles','Unavailable')}: ${esc(labels.join(', '))}.</p>` : '';
const single = (root,name) => root.querySelector(`[name="${name}"]`);
const slot = (root,name) => root.querySelector(`[data-fi="${name}"]`);
const fresh = (s,t) => s?.freshness==='stale' ? ' · '+t('Données périmées','Stale data') : '';
const short = (s,t) => s?.freshness==='stale' ? ' ⚠ '+t('Périmé','Stale') : '';
const asOf = (s,t) => s?.date ? (s.frequency==='monthly' ? s.date.slice(0,7) : s.date)+fresh(s,t) : '—';
const csv = '<button type="button" data-export>CSV ↓</button>';
const prefs = 'anatole.fi.v3.';
const preference = (name,allowed,fallback) => {
  const v=read(prefs+name,null);
  return allowed.includes(v)?v:fallback;
};
const watch = (root,name,update,remember=true) => {
  const input=single(root,name);
  input.onchange=()=>{ if(remember) save(prefs+name,input.value); update(input.value); };
  return input;
};
function labels({lang,t,fmt}) {
  const names = {
    ...Object.fromEntries(tenors.map(k=>[k,k.replace('Y',' '+t('ans','yr')).replace('M',' '+t('mois','mo'))])),
    '1Y':t('1 an','1 yr'), Long:t('Long terme','Long term'), Policy:t('Taux directeur','Policy rate'),
    'Real Long':t('Obligation indexée','Real return bond'), '20Y':t('20 ans','20 yr'), '30Y':t('30 ans','30 yr'),
    CPI:t('IPC sur 12 mois','CPI year over year'), InflationSpread:t('Écart nominal–réel','Nominal–real spread'),
    CA:t('Canada','Canada'),US:t('États-Unis','United States'),GB:t('Royaume-Uni','United Kingdom'),DE:t('Allemagne','Germany'),
    CH:t('Suisse','Switzerland'),FR:'France',AU:t('Australie','Australia'),JP:t('Japon','Japan'),
  };
  const label = k=>names[k] ?? k;
  const period = k=>lang==='fr' ? k.replace('YTD','Début année').replace(/(\d)D/,'$1J').replace(/(\d)W/,'$1S').replace(/(\d)Y/,'$1A') : k;
  const bp=t('pb','bp');
  const pct = n => finite(n)?fmt(n,6)+' %':'—';
  const delta = n => finite(n)?signed(n,fmt)+' '+bp:'—';
  const rate = (s,k)=>stat(label(k),pct(s.latest),asOf(s,t));
  return {label,period,bp,pct,delta,rate};
}

export function commonDates(series) {
  if (!series.length) return [];
  const others=series.slice(1).map(s=>new Set(dates(s)));
  return dates(series[0]).filter(d=>others.every(x=>x.has(d)));
}
export function matchedDifference(first,second) {
  if (!first || !second || first.frequency!==second.frequency || first.unit!=='%' || second.unit!=='%') return [];
  const other = values(second);
  return data(first).filter(([d,x])=>finite(x)&&finite(other.get(d))).map(([d,x])=>[d,Math.round((x-other.get(d))*1e6)/1e4]);
}
export function statistics(history) {
  const numbers = history.map(([,v])=>v).filter(finite);
  const last=numbers.at(-1);
  if (!numbers.length) return null;
  return {last,max:Math.max(...numbers),min:Math.min(...numbers),
    mean:numbers.reduce((a,b)=>a+b,0)/numbers.length,
    percentile:100*numbers.filter(v=>v<=last).length/numbers.length};
}
export function fisher(nominal,cpi) {
  return finite(nominal) && finite(cpi) && cpi>-100 ? 100*((1+nominal/100)/(1+cpi/100)-1) : null;
}
export function windowRows(points,period) {
  if (!points.length||period==='MAX') return points;
  const [y,m,d]=points.at(-1)[0].split('-').map(Number);
  const shift=period==='YTD'?new Date(Date.UTC(y-1,11,31)):new Date(Date.UTC(y,m-1-parseInt(period)*(period.endsWith('Y')?12:1),1));
  if(period!=='YTD')shift.setUTCDate(Math.min(d,new Date(Date.UTC(shift.getUTCFullYear(),shift.getUTCMonth()+1,0)).getUTCDate()));
  const start=shift.toISOString().slice(0,10);
  return points.filter(([day])=>day>=start);
}

let sizes;
function trace(root,ctx,{axis,lines,title,unit='%',indexed=false,domain,breaks=[]}) {
  const {fmt,t}=ctx;
  const nums=domain||lines.flatMap(l=>l.points.filter(finite));
  if(!nums.length||!axis.length){root.innerHTML=empty(t);return;}
  const hi=Math.max(...nums),lo=Math.min(...nums),pad=Math.max((hi-lo)*.14,unit==='%'?.025:1);
  const offsets=axis.map((day,i)=>indexed?i:Date.parse(day));
  const last=axis.length-1;
  const id=(l,i)=>`data-ink="${esc(l.id||i)}"`;
  const amount=(l,n)=>finite(n)?fmt(n,6)+' '+(l.unit||unit):'—';
  let svg=root.querySelector('svg');
  if(!svg){
    root.innerHTML=`<div class="viz fi-viz">
      <div class="fi-head"><div class="legend"></div><button type="button" data-expand>${t('Plein écran','Full screen')} ⛶</button></div>
      <svg class="chart" role="slider" tabindex="0" aria-valuemin="1"></svg>
      <output aria-live="off"></output></div>`;
    svg=root.querySelector('svg');
    sizes??=new ResizeObserver(entries=>entries.forEach(({target})=>target.isConnected?target.redraw():sizes.unobserve(target)));
    sizes.observe(svg);
  }
  const out=root.querySelector('output');
  const set=(k,v)=>svg.setAttribute('aria-'+k,v);
  set('label',title+' · '+unit);
  set('valuemax',axis.length);
  root.querySelector('.legend').innerHTML=lines.map((l,i)=>`<span ${id(l,i)}>${esc(l.label)}</span>`).join('');
  let selected=indexed?Math.min(last,(+svg.getAttribute('aria-valuenow')||axis.length)-1):last,x,y,cursor,bottom,left;
  function show(i) {
    selected=Math.min(last,Math.max(0,i));
    const X=x(selected),n=lines[0].points[selected];
    cursor.innerHTML=`<path d="M${X} 12V${bottom}${finite(n)?'M'+left+' '+y(n)+'H'+X:''}"/>`+
      lines.map((l,k)=>finite(l.points[selected])?`<circle ${id(l,k)} cx="${X}" cy="${y(l.points[selected])}" r="6"/>`:'').reverse().join('');
    out.innerHTML='<strong>'+esc(indexed?axis[selected]:dateLabel(axis[selected],t))+'</strong> '+
      lines.map((l,k)=>`<span ${id(l,k)}>${esc(l.label)} <b>${amount(l,l.points[selected])}</b></span>`).join(' ');
    set('valuenow',selected+1);
    set('valuetext',out.textContent);
  }
  let w,h;
  svg.redraw=()=>{
    const width=svg.clientWidth,height=svg.clientHeight;
    if(w===width&&h===height)return;
    w=width;h=height;
    const tilt=indexed&&width<axis.length*88+20;
    left=unit==='%'?59:75;
    const right=width-(indexed&&!tilt?42:12),top=18;
    bottom=height-(tilt?94:36);
    const round=n=>Math.round(n*10)/10;
    x=i=>round(left+(right-left)*(last?(offsets[i]-offsets[0])/(offsets[last]-offsets[0]):.5));
    y=n=>round(top+(bottom-top)*(hi+pad-n)/(hi-lo+2*pad));
    let html='',prev=-Infinity;
    for(let i=0;i<=5;i++){
      const n=hi+pad-(hi-lo+2*pad)*i/5;
      html+=`<path d="M${left} ${y(n)}H${right}"/><text x="${left-7}" y="${y(n)+4}" text-anchor="end">${fmt(n)}${unit==='%'?'%':''}</text>`;
    }
    axis.forEach((s,i)=>{
      const X=x(i);
      if(!indexed&&i&&i!==last&&(X-prev<124||right-X<124))return;
      prev=X;
      const anchor=indexed?tilt?'end':'middle':!i?'start':i===last?'end':'middle';
      html+=`<text transform="translate(${X} ${bottom+20}) rotate(${tilt?-64:0})" text-anchor="${anchor}">${esc(indexed||width<420?s:when(s,t))}</text>`;
    });
    if(lo<=0&&hi>=0)html+=`<path class="fi-zero" d="M${left} ${y(0)}H${right}"/>`;
    function draw(l,k) {
      let path='',dots='',previous=false;
      l.points.forEach((n,i)=>{
        if(!finite(n)){previous=false;return;}
        const gap=breaks[i]||!indexed&&(offsets[i]-offsets[i-1])>86400000*(l.monthly?42:7);
        const X=x(i),Y=y(n);
        path+=(previous&&!gap?'L':'M')+X+' '+Y;
        if(indexed||i===last||last<19||gap||!previous)dots+=`<circle cx="${X}" cy="${Y}" r="4"/>`;
        if(indexed&&!k&&!tilt&&amount(l,n).length<11){
          // Keep the first value on the plot side of the vertical axis.
          const anchor=i===0?'start':i===last?'end':'middle';
          const below=finite(lines[1]?.points[i])&&n<lines[1].points[i];
          dots+=`<text x="${X}" y="${Y+(below?23:-14)}" text-anchor="${anchor}">${amount(l,n)}</text>`;
        }
        previous=true;
      });
      return `<g ${id(l,k)}><path d="${path}"/>${dots}</g>`;
    }
    svg.innerHTML=`<g class="fi-grid">${html}</g>${lines.map(draw).reverse().join('')}<g class="fi-hair"></g>`;
    cursor=svg.lastElementChild;
    show(selected);
  };
  svg.redraw();
  svg.onkeydown=e=>{
    const targets={ArrowLeft:selected-1,ArrowRight:selected+1,ArrowDown:selected-1,ArrowUp:selected+1,Home:0,End:last};
    if(Object.hasOwn(targets,e.key)){e.preventDefault();show(targets[e.key]);}
  };
  svg.onpointermove=svg.onpointerdown=e=>{
    const px=e.clientX-svg.getBoundingClientRect().left;
    let a=0,b=last;
    while(a<b){const mid=(a+b)>>1;if ((x(mid)+x(mid+1))/2<px) a=mid+1;else b=mid;}
    if(a!==selected)show(a);
  };
}

function sourceList(entries,ctx) {
  const {t}=ctx;
  return `<details><summary>${t('Sources, dates et fraîcheur','Sources, dates and freshness')}</summary>
    <p class="muted">${t('Données publiées en différé. La date est celle de l’observation, pas celle de la consultation.','Delayed published data. The observation date differs from the retrieval date.')}</p>
    <ul class="fi-list">${entries.filter(([,s])=>s).map(([label,s])=>`<li>${source(s.url,label+' · '+s.source+' · '+s.id)}<small>${esc(asOf(s,t))}${s.checked_at?' · '+t('Vérifié le ','Checked ')+esc(s.checked_at.slice(0,10)):''}</small></li>`).join('')}</ul></details>`;
}
function noData(t) {
  return `<p class="notice" role="status">${t('La source officielle ne fournit pas d’observations vérifiables pour le moment.','The official source has no verifiable observations at this time.')}</p>`;
}

function curve(root,ctx,model) {
  const {t,fmt}=ctx,{label,delta,pct,period,rate,bp}=labels(ctx);
  const S=model.series;
  const ordered=tenors.filter(k=>usable(S[k]));
  if(!ordered.length){root.innerHTML=noData(t);return;}
  const commonDays=commonDates(ordered.map(k=>S[k]));
  const days=commonDays.length?commonDays:[...new Set(ordered.flatMap(k=>dates(S[k])))].sort();
  const marks=Object.fromEntries(ordered.map(k=>[k,values(S[k])]));
  if(!days.length){root.innerHTML=noData(t);return;}
  const breaks=gaps(ordered,tenors);
  const bounds=ordered.flatMap(k=>[...marks[k].values()].filter(finite));
  const domain=bounds.length&&[Math.min(...bounds),Math.max(...bounds)];
  const last=days.length-1;
  let index=last,timer=null;
  const initial=Math.max(0,last-21);
  const speedOptions={'1200':'0.5×','600':'1×','300':'2×','150':'4×'};
  const dateField=(name,text,d)=>`<label>${text}<input type="date" name="${name}" min="${days[0]}" max="${days[last]}" value="${days[d]}"></label>`;
  const title=t('Évolution de la courbe fédérale','Federal curve over time');
  const shape=(date)=>{
    const a=marks['2Y']?.get(date),b=marks['10Y']?.get(date);
    if(!finite(a)||!finite(b))return '';
    const diff=Math.round(1e5*(b-a))/1e3;
    const kind=diff < -5?t('Inversée','Inverted'):diff>5?t('Normale','Normal'):t('Plate','Flat');
    return `<b>${kind}</b> ${label('10Y')} − ${label('2Y')} <b>${delta(diff)}</b>`;
  };
  const events=(model.crossings??[]).filter(e=>days.includes(e.date)).reverse();
  const eventLabel=e=>e.date+' · '+(e.kind==='inversion'?t('Inversion','Inversion'):t('Normalisation','Normalization'))+' '+delta(e.bps);
  const fav=preference('speed',Object.keys(speedOptions),'600');
  root.innerHTML=`<div class="stats">${['Policy','2Y','5Y','10Y','Long'].filter(k=>usable(S[k])).map(k=>rate(S[k],k)).join('')}</div>
    <section class="panel fi-main"><div class="fi-head"><h2>${title}</h2><strong data-fi="shape"></strong></div>
    <div class="controls">
      ${dateField('close',t('Observation','Observation'),last)}${dateField('reference',t('Référence','Reference'),initial)}
      ${select('speed',t('Vitesse','Speed'),speedOptions,fav)}
      <button type="button" class="primary" data-fi="play"></button>${csv}
    </div>
    <div data-fi="plot"></div>
    <label>${t('Séance de bourse','Trading session')}<input type="range" name="scrub" min="0" max="${last}" step="1" value="${last}"></label>
    <div class="fi-head muted"><span>${when(days[0],t)}</span><span data-fi="progress"></span><span>${when(days[last],t)}</span></div>
    ${events.length?select('cross',t('Passages du 10 ans − 2 ans par zéro','10Y − 2Y zero crossings'),{'':t('Choisir un changement de signe','Choose a sign change'),...Object.fromEntries(events.map(e=>[e.date,eventLabel(e)]))},''):''}
    <p class="muted">${t('Échéances en ordre croissant, à intervalles graphiques égaux. Plate entre −5 et +5 pb. Les changements de signe sont datés de la première clôture de signe opposé.','Maturities in ascending order at equal chart intervals. Flat between −5 and +5 bp. Crossings use the first close with the opposite sign.')}</p>
    <p data-fi="selected" class="muted"></p>
    </section>
    <section class="panel"><h2>${t('Dernières observations par échéance','Latest observations by maturity')}</h2>
      <p class="muted">${t('Chaque ligne porte sa propre date. La courbe utilise les séances communes disponibles, sans report artificiel.','Each row has its own date. The curve uses common observations without forward filling.')}</p>
      ${missing(t,tenors.filter(k=>!usable(S[k])).map(label))}
      ${[bills,bonds].map((keys,i)=>`<h3>${i?t('Obligations fédérales de référence','Benchmark federal bonds'):t('Bons du Trésor · rendement moyen acheteur-vendeur','Treasury bills · mid-market yield')}</h3>
      ${table([t('Durée','Term'),t('Taux','Yield'),'Date',...['1D','1W','1M','1Y'].map(p=>period(p)+' · '+bp)],keys.filter(k=>usable(S[k])).map(k=>[
        label(k),pct(S[k].latest),esc(asOf(S[k],t)),...['1D','1W','1M','1Y'].map(p=>signed(S[k].changes[p]?.bps,fmt))
      ]))}`).join('')}
      <div data-fi="zero"></div>
      ${sourceList(ordered.concat('Policy').map(k=>[label(k),S[k]]),ctx)}
    </section>`;
  const scrub=single(root,'scrub'),day=single(root,'close'),ref=single(root,'reference'),play=slot(root,'play'),cross=single(root,'cross');
  const closest=value=>{const n=days.findLastIndex(d=>d<=value);return n<0?0:n;};
  function pause(){
    clearInterval(timer);timer=null;
    play.textContent='▶ '+t('Lecture','Play');
    play.setAttribute('aria-pressed','false');
  }
  function update(n){
    index=Math.max(0,Math.min(last,n));
    const d=days[index],r=ref.value;
    day.value=d;scrub.value=String(index);scrub.setAttribute('aria-valuetext',d);
    slot(root,'progress').textContent=when(d,t)+' · '+(index+1)+' / '+days.length;
    slot(root,'shape').innerHTML=shape(d);
    if(cross)cross.value=events.some(e=>e.date===d)?d:'';
    const lines=[d,r].map((date,i)=>({date,label:(i?t('Référence','Reference'):t('Observation','Observation'))+' · '+when(date,t),points:ordered.map(k=>marks[k].get(date))}));
    trace(slot(root,'plot'),ctx,{axis:ordered.map(label),lines,title,indexed:true,breaks,domain:timer&&domain});
    root.querySelector('[data-export]').onclick=()=>{const exported=d===r?lines.slice(0,1):lines;download([[t('Durée','Term'),...exported.map(l=>l.date+' (%)')],...ordered.map((k,i)=>[label(k),...exported.map(l=>l.points[i])])],'Anatole-CA-'+d);};
  }
  function choose(input) {
    pause();
    const requested=input.value||days[last], i=closest(requested);
    input.value=days[i];
    slot(root,'selected').textContent=days[i]===requested?'':t('Séance publiée retenue : ','Selected published close: ')+days[i];
    update(input===day?i:index);
  }
  day.onchange=()=>choose(day);ref.onchange=()=>choose(ref);
  if(cross)cross.onchange=()=>{if(cross.value){pause();update(days.indexOf(cross.value));}};
  scrub.oninput=()=>{pause();update(Number(scrub.value));};
  function start(){
    pause();
    play.textContent='Ⅱ Pause';
    play.setAttribute('aria-pressed','true');
    timer=setInterval(()=>{
      if(!root.isConnected||document.hidden||index===last){pause();return;}
      update(index+1);if(index===last)pause();
    },Number(single(root,'speed').value));
    update(index===last?0:index);
  }
  watch(root,'speed',()=>{if(timer)start();});
  play.onclick=()=>timer?pause():start();play.disabled=last===0;
  pause();update(last);
  moreZero(root,ctx,false);
}

async function moreZero(root,ctx,heat) {
  const box=slot(root,'zero'),{t,api}=ctx,{period,delta,pct}=labels(ctx);
  box.innerHTML=`<p class="muted" role="status">${t('Chargement du zéro-coupon à 30 ans…','Loading the 30-year zero coupon…')}</p>`;
  const response=await api('/fixed-income/rates/zero-coupon?history=false'), s=response?.series?.['30Y'];
  const term=t('30 ans · zéro-coupon','30 yr · zero coupon');
  if(!box.isConnected)return;
  if(!usable(s)){
    box.innerHTML=missing(t,[term]);
    return;
  }
  box.innerHTML=`<h3>${source(s.url,term)} · ${pct(s.latest)} · ${esc(asOf(s,t))}</h3>
    <p class="muted">${t('Estimation distincte de la Banque du Canada. Publication hebdomadaire décalée d’environ deux semaines. Hors courbe des obligations de référence.','Separate Bank of Canada estimate, published weekly with an approximately two-week lag. Excluded from the benchmark curve.')}</p>
    <div class="legend">${(heat?periods:['1D','1W','1M','1Y']).map(k=>`<span>${period(k)} <strong>${delta(s.changes[k]?.bps)}</strong></span>`).join('')}</div>`;
}

function heatmap(root,ctx,model) {
  const {t,fmt}=ctx,{label,bp,period,pct,delta}=labels(ctx);
  const S=model.series, keys=tenors.filter(k=>usable(S[k]));
  if(!keys.length){root.innerHTML=noData(t);return;}
  const scale=preference('heat',periods,'1M');
  root.innerHTML=`<section class="panel"><div class="fi-head"><h2>${t('Variations de rendement','Yield movements')} · ${bp}</h2>${csv}</div>
    <div class="controls">${select('heat',t('Période en vedette','Highlight period'),options(periods,period),scale)}
      ${select('rank',t('Trier par','Sort by'),{term:t('Échéance','Maturity'),move:t('Variation décroissante','Largest change first'),abs:t('Amplitude','Absolute move')},preference('rank',['term','move','abs'],'term'))}</div>
    <div class="legend"><b class="fi-cold">− ${t('Baisse','Lower')}</b><b>0</b><b class="fi-hot">+ ${t('Hausse','Higher')}</b>
    ${t('La couleur représente le rendement. À flux fixes, le prix évolue en sens inverse.','Colour shows yield. For fixed cash flows, price moves in the opposite direction.')}</div>
    <output class="notice" data-fi="tip" aria-live="polite"></output>
    <div data-fi="map"></div>${missing(t,tenors.filter(k=>!usable(S[k])).map(label))}
    <p class="muted">${t('Comparaison avec la dernière clôture disponible au plus tard à la date de référence. Un tiret indique une base manquante.','Compared with the last available close on or before the reference date. A dash indicates a missing baseline.')}</p>
    <div data-fi="zero"></div>
    ${sourceList(keys.map(k=>[label(k),S[k]]),ctx)}</section>`;
  const container=slot(root,'map');
  function draw(){
    const p=single(root,'heat').value, sort=single(root,'rank').value;
    const order=[p,...periods.filter(k=>k!==p)], rows=[...keys];
    const score=k=>{const v=S[k].changes[p]?.bps;return finite(v)?(sort==='abs'?Math.abs(v):v):-Infinity;};
    if(sort!=='term')rows.sort((a,b)=>score(b)-score(a));
    const peaks=Object.fromEntries(order.map(k=>[k,Math.max(1,...keys.map(id=>Math.abs(S[id].changes[k]?.bps||0)))]));
    const describe=(s,k,col)=>{
      const c=s.changes[col];
      return [label(k)+' · '+period(col),c?c.from+' · '+pct(c.value):'—',asOf(s,t)+' · '+pct(s.latest),delta(c?.bps)].join('   |   ');
    };
    const heads=[t('Durée','Term'),...order.map(period),t('Taux','Yield'),'Date'];
    container.innerHTML=table(heads,rows.map(k=>{
      const s=S[k];
      return [label(k)+short(s,t),...order.map(col=>{
        const movement=s.changes[col]?.bps;
        if(!finite(movement))return '—';
        const color=movement>0?'fi-hot':movement<0?'fi-cold':'';
        const note=esc(describe(s,k,col));
        return `<button type="button" class="fi-cell ${color}" aria-label="${note}" style="--heat:${Math.round(8+38*Math.abs(movement)/peaks[col])}%">${signed(movement,fmt)}</button>`;
      }),pct(s.latest),esc(s.date)];
    }));
    const tip=slot(root,'tip');
    const show=note=>tip.innerHTML=note.split('   |   ').map(s=>'<span>'+esc(s)+'</span>').join(' ');
    show(describe(S[rows[0]],rows[0],p));
    const highlight=e=>{const cell=e.target.closest('.fi-cell');if(cell)show(cell.getAttribute('aria-label'));};
    container.onpointerover=container.onclick=highlight;
    container.querySelector('table').addEventListener('focusin',highlight);
    root.querySelector('[data-export]').onclick=()=>download([['Date',heads[0],'%',...order.flatMap(k=>[period(k)+' · '+bp,period(k)+' · '+t('Base','Base date')])],
      ...rows.map(k=>[S[k].date,label(k),S[k].latest,...order.flatMap(col=>[S[k].changes[col]?.bps,S[k].changes[col]?.from])])],'Anatole-heatmap');
  }
  watch(root,'heat',draw);watch(root,'rank',draw);draw();
  moreZero(root,ctx,true);
}

const windows=['1M','3M','6M','YTD','1Y','3Y','5Y','10Y','MAX'];
function timeline(root,ctx,title,lines,{unit='%',windowKey='window',start='1Y',stats=false}={}) {
  const {fmt,t}=ctx,{period}=labels(ctx);
  lines=lines.filter(l=>l.history.length);
  if(!lines.length){root.innerHTML=empty(t);return;}
  const monthly=lines.every(l=>l.monthly);
  const allowed=monthly?windows.slice(1):windows;
  const datesAll=[...new Set(lines.flatMap(l=>l.history.map(([d])=>d)))].sort().map(d=>[d]);
  const maps=lines.map(l=>new Map(l.history));
  root.innerHTML=`<div class="fi-head"><h3>${esc(title)} · ${unit}</h3><div class="controls">${select(windowKey,t('Période','Period'),options(allowed,period),preference(windowKey,allowed,start))}${csv}</div></div>
    <div data-fi="history"></div><div class="stats" data-fi="stats"></div>`;
  const draw=()=>{
    const span=single(root,windowKey).value, selected=windowRows(datesAll,span).map(([d])=>d);
    const axis=monthly?selected.map(d=>d.slice(0,7)):selected;
    const rows=lines.map((l,i)=>({...l,points:selected.map(d=>maps[i].get(d))}));
    trace(slot(root,'history'),ctx,{axis,lines:rows,title,unit});
    if(stats){
      const s=statistics(selected.map(d=>[d,maps[0].get(d)]));
      if(s)slot(root,'stats').innerHTML=[
        stat(t('Dernier écart','Latest spread'),signed(s.last,fmt)+' '+unit,axis.at(-1)),
        stat(t('Moyenne','Mean'),signed(s.mean,fmt)+' '+unit,selected.length+' '+t('observations','observations')),
        stat('Min · Max',fmt(s.min)+' / '+fmt(s.max),unit),
        stat(t('Rang centile','Percentile rank'),fmt(s.percentile,1)+' %',t('Part des valeurs ≤ au dernier écart','Share at or below latest spread')),
      ].join('');
    }
    root.querySelector('[data-export]').onclick=()=>download([['Date',...lines.map(l=>l.label+' ('+unit+')')],
      ...axis.map((d,i)=>[d,...rows.map(l=>l.points[i])])],'Anatole-'+windowKey);
  };
  watch(root,windowKey,draw);draw();
}

function spreads(root,ctx,model) {
  const {t,fmt}=ctx,{label,bp,delta}=labels(ctx), S=model.series;
  const keys=Object.keys(S).filter(k=>usable(S[k]));
  if(!keys.length){root.innerHTML=noData(t);return;}
  const name=key=>key.startsWith('CA-US-')?'CA − US · '+label(key.slice(6)):key.split('-').map(label).join(' − ');
  const which=preference('spread',keys,keys[0]);
  root.innerHTML=`<section class="panel"><div class="controls">${select('spread',t('Écart à analyser','Spread'),options(keys,name),which)}</div>
    <div data-fi="plot"></div><p data-fi="spreadnote" class="muted"></p>
    <p class="notice">${t('Première série moins la seconde, en points de base. Les calculs utilisent des dates identiques. Un écart négatif signifie que le premier taux est inférieur au second.','First series minus the second, in basis points. Calculations use matching dates. Negative values mean the first rate is lower.')}</p>
    </section>
    <section class="panel"><h2>${t('Tous les écarts · historique disponible','All spreads · available history')}</h2>
    ${table([t('Séries','Series'),bp,t('Moyenne','Mean'),'Min','Max',t('Centile','Percentile'),'Date'],keys.map(k=>{
      const s=S[k],a=s.stats;
      return [`<button type="button" data-pair="${esc(k)}">${esc(name(k))}</button>`,delta(s.latest),fmt(a.mean),fmt(a.min),fmt(a.max),fmt(a.percentile,1)+' %',esc(asOf(s,t))];
    }))}
    ${missing(t,Object.keys(S).filter(k=>!usable(S[k])).map(name))}
    <p class="muted">${t('Canada et États-Unis : obligations de référence en CAD et courbe au pair en USD. Ni couverture de change ni comparaison de rendements réalisés. Les émissions provinciales ne constituent pas des cours secondaires comparables.','Canada and the US use CAD benchmark bonds and the USD par curve. No FX hedging or comparison of realised returns. Provincial issuance yields are not comparable secondary-market quotes.')}</p>
    </section>`;
  function draw(k) {
    const s=S[k];
    timeline(slot(root,'plot'),ctx,name(k),[{label:name(k),history:s.history}],{unit:bp,stats:true,windowKey:'spreadWindow'});
    const words=k.startsWith('CA-US-')?['Canada','US']:k.split('-').map(label);
    slot(root,'spreadnote').innerHTML=[...s.urls.map((url,i)=>source(url,words[i])),
      esc(asOf(s,t)),s.partial?t('Historique partiel','Partial history'):''].filter(Boolean).join(' · ');
  }
  const selector=watch(root,'spread',draw);
  root.querySelectorAll('[data-pair]').forEach(btn=>{
    btn.onclick=()=>{
      selector.value=btn.dataset.pair;
      selector.onchange();selector.focus();
    };
  });
  draw(which);
}

function international(root,ctx,model) {
  const {t}=ctx,{label,pct,bp,delta}=labels(ctx);
  const canada=model.countries.CA.series,us=model.countries.US.series;
  const entries=Object.entries(model.monthly).filter(([,s])=>usable(s)), countries=entries.map(([code])=>code);
  const termRows=common.map(key=>({key,points:matchedDifference(canada[key],us[key])})).filter(r=>r.points.length);
  const daily=termRows.map(({key})=>key);
  const choose=preference('term',daily,daily.includes('10Y')?'10Y':daily[0]);
  const commonCloses=commonDates(daily.flatMap(k=>[canada[k],us[k]]));
  const a=preference('countryA',countries,countries[0]),b=preference('countryB',countries,countries[1]);
  const optionMap=options(countries,k=>label(k)+' · '+model.monthly[k].currency);
  const title=t('Canada − États-Unis','Canada − United States');
  root.innerHTML=`<section class="panel"><h2>${title} · ${t('clôtures communes','common closes')}</h2>
    <div class="stats">${termRows.filter(r=>['2Y','5Y','10Y'].includes(r.key)).map(r=>stat(label(r.key),delta(r.points.at(-1)[1]),r.points.at(-1)[0]+short(canada[r.key],t)+short(us[r.key],t))).join('')}</div>
    ${daily.length?select('term',t('Échéance','Maturity'),options(daily,label),choose):noData(t)}
    <div data-fi="dif"></div><div data-fi="curves"></div>
    <p class="notice">${t('Obligations canadiennes de référence et bons du Trésor en CAD, courbe au pair américaine en USD. Méthodes et heures de clôture différentes. Ces écarts de taux ne représentent pas des profits après conversion.','Canadian benchmark bonds and Treasury bills in CAD versus the US par curve in USD. Calculation methods and closing times differ. Yield gaps do not represent returns after currency conversion.')}</p>
    ${table([t('Durée','Term'),'CA · CAD','Date','US · USD','Date',t('Écart','Spread'),t('Date commune','Common date')],common.filter(k=>usable(canada[k])||usable(us[k])).map(k=>{
      const last=termRows.find(r=>r.key===k)?.points.at(-1);
      return [label(k),pct(canada[k]?.latest),esc(asOf(canada[k],t)),pct(us[k]?.latest),esc(asOf(us[k],t)),delta(last?.[1]),last?.[0]||'—'];
    }))}
    ${sourceList([['Canada',canada['10Y']],['US',us['10Y']]],ctx)}</section>
    <section class="panel"><h2>${t('Taux souverains à 10 ans · mensuels','10-year sovereign yields · monthly')}</h2>
    <p class="muted">${t('Comparaison internationale harmonisée de l’OCDE. Seuls les mois présents dans les deux séries entrent dans l’écart.','Comparable OECD monthly series. Spreads include only months observed in both series.')}</p>
    ${countries.length>=2?`<div class="controls">${select('countryA',t('Pays A','Country A'),optionMap,a)}${select('countryB',t('Pays B','Country B'),optionMap,a===b?countries.find(k=>k!==a):b)}</div>`:noData(t)}
    <div data-fi="oecd"></div><div data-fi="diff"></div>
    <div class="stats">${entries.map(([k,s])=>stat(optionMap[k],pct(s.latest),asOf(s,t))).join('')}</div>
    ${missing(t,Object.keys(model.monthly).filter(k=>!countries.includes(k)).map(label))}
    ${entries.length?`<small>${source(entries[0][1].url,'OECD · Financial markets (DF_FINMARK, IRLT)')} · ${t('Consulté le','Accessed')} ${esc(entries[0][1].checked_at?.slice(0,10))}</small>`:''}
    </section>`;
  if(commonCloses.length){
    const date=commonCloses.at(-1);
    trace(slot(root,'curves'),ctx,{axis:daily.map(label),title,indexed:true,breaks:gaps(daily,common),
      lines:[{id:'CA',label:'Canada · CAD · '+date,points:daily.map(k=>values(canada[k]).get(date))},
             {id:'US',label:'US · USD · '+date,points:daily.map(k=>values(us[k]).get(date))}]});
  }
  function renderDaily(key) {
    timeline(slot(root,'dif'),ctx,title,[{label:label(key),history:termRows.find(r=>r.key===key).points}],{unit:bp,windowKey:'dailyWindow',stats:true});
  }
  if(daily.length){watch(root,'term',renderDaily);renderDaily(choose);}
  if(countries.length<2)return;
  function draw(){
    const left=single(root,'countryA').value,right=single(root,'countryB').value;
    if(left===right){
      slot(root,'oecd').innerHTML=`<p class="notice">${t('Choisissez deux pays distincts.','Choose two different countries.')}</p>`;
      slot(root,'diff').innerHTML='';return;
    }
    const L=model.monthly[left], R=model.monthly[right];
    timeline(slot(root,'oecd'),ctx,t('Rendements publiés','Published yields'),
      [{id:left,history:L.history,label:optionMap[left],monthly:true},{id:right,history:R.history,label:optionMap[right],monthly:true}],{windowKey:'countryWindow',start:'5Y'});
    const name=label(left)+' − '+label(right);
    timeline(slot(root,'diff'),ctx,name,[{label:name,history:matchedDifference(L,R),monthly:true}],
      {unit:bp,windowKey:'compareWindow',start:'5Y',stats:true});
  }
  watch(root,'countryA',draw);watch(root,'countryB',draw);draw();
}

function real(root,ctx,model) {
  const {t}=ctx,{label,pct,rate}=labels(ctx),S=model.series;
  const selection=tenors.filter(k=>usable(S[k]));
  const pick=preference('nominal',selection,selection.includes('Long')?'Long':selection[0]);
  const series=['Long','Real Long','CPI','InflationSpread'];
  if(!selection.length&&!series.some(k=>usable(S[k]))){root.innerHTML=noData(t);return;}
  root.innerHTML=`<section class="panel"><h2>${t('Nominal et indexé · Canada','Nominal and inflation-linked · Canada')}</h2>
    <div class="stats">${series.slice(0,3).filter(k=>usable(S[k])).map(k=>rate(S[k],k)).join('')}</div>
    ${missing(t,series.filter(k=>!usable(S[k])).map(label))}
    <div data-fi="actual"></div>
    <p class="notice">${t('Le rendement réel est celui d’une obligation indexée du Canada. Les titres à long terme peuvent avoir des dates d’échéance différentes.','The real yield comes from a Canadian inflation-linked bond. The long-term bonds can have different maturities.')}</p>
    </section><section class="panel"><h2>${t('Inflation observée et point mort indicatif','Observed inflation and indicative breakeven')}</h2>
    <div data-fi="monthly"></div>
    <p class="muted">${t('La Banque du Canada publie l’écart entre les taux nominal et réel de référence. Cet indicateur mensuel en points de pourcentage intègre aussi des primes de risque et de liquidité. L’IPC mesure les douze mois écoulés.','The Bank of Canada publishes the benchmark nominal–real gap. This monthly indicator in percentage points also reflects risk and liquidity premia. CPI measures the previous twelve months.')}</p>
    ${sourceList(series.map(k=>[label(k),S[k]]),ctx)}</section>
    <section class="panel"><h2>${t('Correction indicative par l’inflation','Indicative inflation adjustment')}</h2>
    ${selection.length&&usable(S.CPI)?select('nominal',t('Taux nominal','Nominal yield'),options(selection,label),pick):noData(t)}
    <div data-fi="imp"></div>
    <p class="muted">${t('Formule de Fisher : (1 + taux nominal) / (1 + inflation) − 1. On applique la dernière inflation annuelle connue à un taux annualisé. Illustration uniquement, sans prévision ni rendement réalisé.','Fisher formula: (1 + nominal yield) / (1 + inflation) − 1. Compares latest year-over-year inflation to an annualised yield. For illustration only, without forecasting realised returns.')}</p>
    </section>`;
  const lines=(keys,monthly)=>keys.filter(k=>usable(S[k])).map(k=>({id:k.replace(' ',''),unit:k==='InflationSpread'?'pp':'%',label:label(k),history:S[k].history,monthly}));
  timeline(slot(root,'actual'),ctx,t('Références à long terme','Long-term benchmarks'),lines(['Long','Real Long'],false),{windowKey:'realWindow'});
  timeline(slot(root,'monthly'),ctx,t('Séries mensuelles','Monthly series'),lines(['CPI','InflationSpread'],true),
    {windowKey:'inflationWindow',start:'5Y',unit:'% · pp'});
  if(selection.length&&usable(S.CPI)){
    const draw=k=>{
      slot(root,'imp').innerHTML=`<div class="stats">${rate(S[k],k)}${rate(S.CPI,'CPI')}${stat(t('Taux corrigé','Adjusted yield'),pct(fisher(S[k].latest,S.CPI.latest)),t('Calcul indicatif','Illustration'))}</div>`;
    };
    watch(root,'nominal',draw);draw(pick);
  }
}

function decisions(root,ctx,model) {
  const {t}=ctx,{pct,label,delta}=labels(ctx);
  const events=model.decisions??[],upcoming=model.upcoming??[];
  const kinds={all:t('Toutes','All'),up:t('Hausses','Hikes'),down:t('Baisses','Cuts'),unchanged:t('Maintiens','Holds')};
  const direction=n=>n>0?'up':n<0?'down':'unchanged';
  const years={all:t('Toutes','All'),...options([...new Set(events.map(e=>e.date.slice(0,4)))],y=>y)};
  const title=t('Décisions de la Banque du Canada','Bank of Canada decisions');
  const report=t('Rapport sur la politique monétaire','Monetary Policy Report');
  root.innerHTML=`<div data-rw-basic class="panel">
    <div class="fi-head"><h2>${t('Annonces à venir','Upcoming announcements')}</h2>${source(model.url,t('Calendrier officiel','Official schedule'))}</div>
    ${upcoming.length?`<div class="stats">${upcoming.map(e=>`<a href="${esc(e.url)}" class="stat" target="_blank" rel="noopener noreferrer"><strong>${esc(e.date)}</strong><small>${e.report?report:t('Décision','Decision')} ↗</small></a>`).join('')}</div>`:noData(t)}
    </div>
    <section class="panel"><div class="fi-head"><h2>${title}${fresh(model,t)}</h2>${csv}</div>
    <div class="controls">${select('move',t('Décision','Decision'),kinds,preference('move',Object.keys(kinds),'all'))}${select('year',t('Année','Year'),years,'all')}</div>
    ${events.length?`<p class="muted">${t('Décisions publiées du','Published decisions from')} ${esc(events.at(-1).date)} ${t('au','to')} ${esc(events[0].date)}. ${t('Date de l’annonce. L’entrée en vigueur du taux peut être ultérieure.','Announcement date. The effective date may be later.')}</p>`:''}
    <p class="notice">${t('Variation des rendements de référence entre la clôture précédente et celle du jour de l’annonce. D’autres événements peuvent aussi expliquer ces mouvements.','Changes in benchmark yields from the previous close to the announcement day’s close. Other events may also explain these moves.')}</p>
    <div data-fi="events" class="fi-events"></div>
    <small>${source(model.reaction_url,t('Banque du Canada · taux de référence','Bank of Canada · benchmark yields'))}</small>
    </section>`;
  const outputs=['2Y','5Y','10Y'];
  function update(){
    const move=single(root,'move').value,year=single(root,'year').value;
    const rows=events.filter(e=>(year==='all'||e.date.startsWith(year))&&(move==='all'||direction(e.change_bps)===move));
    const kindsLabel=e=>kinds[direction(e.change_bps)];
    const action=e=>e.change_bps>0?t('Hausse','Hike'):e.change_bps<0?t('Baisse','Cut'):t('Maintien','Hold');
    slot(root,'events').innerHTML=rows.length?rows.map(e=>`<article>
      <div><strong>${esc(e.date)}</strong><h3 translate="no">${action(e)} · ${delta(e.change_bps)} → ${pct(e.rate)}</h3>
      <div class="legend">${source(e.url,e.url===model.url?t('Tableau officiel','Official table'):t('Communiqué','Press release'))}
      ${e.report_url?source(e.report_url,report):''}</div></div>
      <div class="stats">${outputs.some(k=>finite(e.reaction_bps[k]))?
        outputs.filter(k=>finite(e.reaction_bps[k])).map(k=>stat(label(k),delta(e.reaction_bps[k]),t('Depuis le ','Since ')+e.previous[k])).join(''):
        `<small>${t('Clôture comparable indisponible.','No matching close.')}</small>`}</div>
    </article>`).join(''):empty(t);
    const exportBtn=root.querySelector('[data-export]');
    exportBtn.disabled=!rows.length;
    exportBtn.onclick=()=>download([['Date',t('Décision','Decision'),'%',t('Variation (pb)','Change (bp)'),...outputs.flatMap(k=>[label(k),t('Clôture précédente','Prior close')]),'URL'],
      ...rows.map(e=>[e.date,kindsLabel(e),e.rate,e.change_bps,...outputs.flatMap(k=>[e.reaction_bps[k],e.previous[k]]),e.url])],'Anatole-BoC');
  }
  watch(root,'move',update);watch(root,'year',update,false);update();
}

const pages={curve:['rates',curve],heatmap:['rates?history=false',heatmap],real:['rates',real],
  international:['international',international],spreads:['spreads',spreads],decisions:['decisions',decisions]};
export async function mount(root,ctx) {
  const [path,render]=pages[ctx.view];
  const t=ctx.t??((fr,en)=>ctx.lang==='en'?en:fr);
  const model=await ctx.api('/fixed-income/'+path);
  if(!model){root.innerHTML=noData(t);return;}
  render(root,{...ctx,t,fmt:ctx.fmt??formatter(ctx.lang)},model);
  if(ctx.view==='spreads'&&model.provincial_primary?.length){
    const section=document.createElement('section');
    section.className='panel';
    const head=[t('Prix fixé le','Priced on'),'Ontario · CAD','Canada · CAD',t('Écart (pb)','Spread (bp)'),'Source'];
    const rows=model.provincial_primary.map(r=>[esc(r.priced),esc(r.maturity),esc(r.benchmark),ctx.fmt(r.bps,1),source(r.source,'OFA')]);
    section.innerHTML='<h2>'+t('Ontario · écarts à l’émission','Ontario · issuance spreads')+'</h2><p>'+t('Archives des obligations vertes. Les colonnes indiquent les échéances du titre et du repère fédéral. Comparer uniquement une même paire aux deux dates de fixation. Aucun cours secondaire.','Green bond archive. Columns show issue and federal benchmark maturities. Only compare the same pair across pricing dates. No secondary quote.')+'</p>'+table(head,rows)+'<button>CSV ↓</button>';
    section.querySelector('button').onclick=()=>download([head,...model.provincial_primary.map(r=>[r.priced,r.maturity,r.benchmark,r.bps,r.source])],'Ontario-CAD');
    root.append(section);
  }
  if(ctx.view==='international')await extraCurves(root,ctx,model);
}

async function extraCurves(root,ctx,model){
  const {t,fmt}=ctx,{label,pct}=labels(ctx);
  const block=document.createElement('section');block.className='panel';root.append(block);
  block.innerHTML='<p role="status">'+t('Lecture des autres courbes…','Loading more curves…')+'</p>';
  const extras=(await ctx.api('/fixed-income/sovereign'))?.countries||{};
  const all={...model.countries,...extras};
  const terms=['2Y','3Y','5Y','7Y','10Y','20Y','30Y'];
  const codes=Object.keys(all).filter(k=>terms.filter(m=>usable(all[k].series[m])).length>=2);
  if(codes.length<3){block.innerHTML=empty(t);return}
  block.innerHTML='<h2>'+t('Profils souverains · dates communes','Sovereign profiles · common dates')+'</h2>'+
    '<div class="controls">'+select('profileA',t('Courbe A','Curve A'),options(codes,label),'CA')+select('profileB',t('Courbe B','Curve B'),options(codes,label),codes.at(-1))+'</div><div data-profiles></div>'+
    '<small>'+t('Références CAD, pair USD, taux spot modélisés EUR (Allemagne), rendements interpolés AUD et emprunts d’État JPY. Méthodes et devises différentes. Les écarts ne sont pas des primes de crédit. Sources gratuites, présentation adaptée par Anatole.','CAD benchmarks, USD par curve, modelled EUR spot rates (Germany), interpolated AUD and JGB yields. Methods and currencies differ. Differences are not credit spreads. Free source data, adapted by Anatole.')+'</small>'+
    '<div class="legend">'+Object.values(extras).map(x=>source(x.url,x.source)).join(' · ')+'</div>';
  const out=block.querySelector('[data-profiles]');
  function draw(){
    const pair=['profileA','profileB'].map(k=>single(block,k).value);
    const groups=pair.map(k=>all[k]);
    const points=terms.filter(m=>groups.every(x=>usable(x.series[m])));
    const dates=commonDates(points.flatMap(m=>groups.map(x=>x.series[m])));
    const day=dates.at(-1);
    if(pair[0]===pair[1]||points.length<2||!day){out.innerHTML=empty(t);return}
    const names=groups.map((x,i)=>label(pair[i])+' · '+x.currency+short(x.series[points[0]],t));
    const rows=points.map(m=>{const [a,b]=groups.map(x=>values(x.series[m]).get(day));return [m,a,b,finite(a)&&finite(b)?Math.round((a-b)*10000)/100:null]});
    const head=[day,...names,t('A − B (pb)','A − B (bp)')];
    out.innerHTML='<div data-chart></div>'+table(head,rows.map(([m,a,b,v])=>[label(m),pct(a),pct(b),fmt(v,4)]))+'<button>CSV ↓</button>';
    trace(out.querySelector('[data-chart]'),ctx,{axis:points.map(label),title:day,indexed:true,breaks:gaps(points,terms),lines:names.map((name,i)=>({id:pair[i],label:name+' · '+day,points:rows.map(r=>r[i+1])}))});
    out.lastElementChild.onclick=()=>download([head,...rows],'Anatole-'+pair.join('-'));
  }
  block.onchange=draw;draw();
}
