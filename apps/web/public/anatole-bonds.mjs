// Fixed-rate bullet, valued on a coupon date after payment. All rates are percentages.
export function valueBond(face, coupon, years, yieldPct) {
  if (![face, coupon, years, yieldPct].every(Number.isFinite) || face <= 0 || coupon < 0 ||
      years <= 0 || years > 100 || !Number.isInteger(2 * years) || yieldPct <= -200) return null;
  const interest = face * coupon / 200;
  const discount = 1 + yieldPct / 200;
  let price = 0;
  let weighted = 0;
  for (let i = 1; i <= years * 2; i++) {
    const pv = (interest + (i === years * 2 ? face : 0)) / discount ** i;
    price += pv;
    weighted += pv * i / 2;
  }
  return Number.isFinite(price) && price > 0 ? {price, interest, duration: weighted / price / discount} : null;
}

export function toCSV(days, columns, keys = []) {
  const pair = keys.length === 2 && keys.every(k => columns.includes(k)) && keys.join("-") !== "10Y-2Y";
  const header = ["Date", ...columns.map(k => k + " (%)"), "10Y-2Y (bp)"];
  if (pair) header.push(keys.join("-")+" (bp)");
  const lines = days.map(([date, ...values]) => {
    const a = values[columns.indexOf("2Y")], b = values[columns.indexOf("10Y")];
    const diff = Number.isFinite(a) && Number.isFinite(b) ? Math.round((b-a)*10000)/100 : "";
    const line = [date, ...values.map(n => Number.isFinite(n) ? n : ""), diff];
    if (pair) {
      const [lhs,rhs] = keys.map(k => values[columns.indexOf(k)]);
      line.push(Number.isFinite(lhs) && Number.isFinite(rhs) ? Math.round((lhs-rhs)*10000)/100 : "");
    }
    return line.join(",");
  });
  return [header.join(","), ...lines].join("\r\n");
}

const fixed={minimumFractionDigits:2,maximumFractionDigits:2}, exact={maximumSignificantDigits:21};
function local(out, fr, en) {
  out.querySelector("[data-fr]").textContent = fr;
  out.querySelector("[data-en]").textContent = en;
}
function updateBond(form) {
  const fields = ["face","coupon","years","yield","shock"].map(name=>form.elements[name]);
  let result;
  if(fields.every(el=>el.validity.valid)){
    try {result=scenario(...fields.map(el=>el.valueAsNumber),form.elements.exact.checked)}
    catch(e){if(!(e instanceof RangeError)) throw e}
  }
  form.querySelector("[data-results]").hidden=!result;
  form.querySelector("[data-warning]").hidden=!!result;
  if (!result) return;
  for (const [key,values] of result.labels) local(form.querySelector('[data-result="'+key+'"]'), ...values);
  for (const [shift,width] of result.widths) form.querySelector('[data-shift="'+shift+'"]').style.width=width;
}

export function scenario(face,coupon,years,rate,shock,full=false) {
  const base = valueBond(face,coupon,years,rate);
  const next = valueBond(face,coupon,years,rate + shock/100);
  if (!base || !next) throw new RangeError("Invalid bond");
  const money={style:"currency",currency:"CAD",currencyDisplay:"narrowSymbol"};
  const signed={...money,signDisplay:"exceptZero"};
  const labels=new Map(), widths=new Map();
  const put=(key,n,opts=money,suffix="")=>{
    const tiny=!full && n && Math.abs(n)<.01;
    const sign=tiny?(n<0?"−<":opts.signDisplay?"+<":"<"):"";
    labels.set(key,["fr-CA","en-CA"].map(l=>sign+(tiny ? .01 : n||0).toLocaleString(l,
      full?{...opts,...exact}:tiny?{...opts,signDisplay:"never"}:opts)+suffix));
  };
  put("price",base.price);
  put("interest",base.interest);
  put("duration",base.duration,fixed);
  put("rate",+(rate+shock/100).toFixed(3),fixed," %");
  put("scenario",next.price);
  put("gain",next.price-base.price,signed);
  put("change",100*(next.price/base.price-1),{...fixed,signDisplay:"exceptZero"}," %");
  const shifts=[-100,-50,-25,0,25,50,100];
  const moves = shifts.map(bp => valueBond(face,coupon,years,rate+bp/100).price-base.price);
  const scale = Math.max(0.01,...moves.map(Math.abs));
  moves.forEach((move,i) => {
    widths.set(shifts[i],(49*Math.abs(move)/scale)+"%");
    put("move"+shifts[i],move,signed);
  });
  return {labels,widths};
}

export function displayBp(a,b){
  const places=n=>String(n).split(".")[1]?.length||0;
  const d=(a-b)*100;
  return /e/.test([a,b])?d:+d.toFixed(Math.max(2,places(a),places(b))-2);
}

const cache = new WeakMap();
function series(box) {
  if (!cache.has(box)) cache.set(box,JSON.parse(box.dataset.rates));
  return cache.get(box);
}
function inspect(box,i) {
  const {days,columns,keys}=series(box);
  const [day,...values]=days[i];
  const x = 100 * (Date.parse(day)-Date.parse(days[0][0])) / (Date.parse(days.at(-1)[0])-Date.parse(days[0][0]));
  const cursor = box.querySelector("[data-cursor]");
  if (!cursor) return;
  cursor.hidden = false;
  cursor.style.left = x+"%";
  cursor.dataset.side = x>50?"left":"right";
  const [a,b] = keys.map(k=>values[columns.indexOf(k)]);
  const describe = locale => {
    const fr=locale==="fr-CA";
    const rate=(k,n)=>{
      const term=k==="Long"?(fr?"Long terme":"Long term"):fr?k.replace("Y"," ans"):k;
      return term+"  "+(Number.isFinite(n)?n.toLocaleString(locale,Number(n.toFixed(2))===n?fixed:exact)+" %":"—");
    };
    const date=new Date(day).toLocaleDateString(locale,{timeZone:"UTC",dateStyle:"long"});
    const spread=Number.isFinite(a)&&Number.isFinite(b)?displayBp(a,b).toLocaleString(locale,{...exact,signDisplay:"exceptZero"})+(fr?" pb":" bp"):"";
    return [date,rate(keys[0],a),keys[1]?rate(keys[1],b):"",spread].filter(Boolean).join("\n");
  };
  const fr=describe("fr-CA"),en=describe("en-CA");
  local(cursor,fr,en);
  const slider=box.querySelector("[data-scrub]");
  slider.value = String(i);
  slider.setAttribute("aria-valuetext",day+" · "+(document.documentElement.dataset.language==="en"?en:fr));
}

if (typeof document !== "undefined") {
  const on=(event,fn)=>document.addEventListener(event,fn);
  function scrub({target:t,type}){
    if(!t.matches("[data-scrub]")) return;
    const box=t.closest("[data-rates]");
    if(type==="focusout") box.querySelector("[data-cursor]").hidden=true;
    else inspect(box,t.valueAsNumber);
  }
  on("focusin",scrub);
  on("focusout",scrub);
  on("input",e=>{
    const form=e.target.closest("[data-bond]");
    if (form) updateBond(form);
    scrub(e);
  });
  on("submit",e=>{
    if (e.target.matches("[data-bond]")) { e.preventDefault(); updateBond(e.target); }
  });
  on("reset",e=>{
    if (e.target.matches("[data-bond]")) requestAnimationFrame(()=>updateBond(e.target));
  });
  function point(e) {
    const graph=e.target.closest("[data-timeplot]");
    if (!graph) return;
    const box=graph.closest("[data-rates]");
    const {days}=series(box);
    const rect=graph.getBoundingClientRect();
    const start=Date.parse(days[0][0]);
    const goal=start+(e.clientX-rect.left)/rect.width*(Date.parse(days.at(-1)[0])-start);
    let left=0,right=days.length-1;
    while(left<right){
      const mid=(left+right)>>1;
      if(Date.parse(days[mid][0])<goal) left=mid+1;
      else right=mid;
    }
    if(left && goal-Date.parse(days[left-1][0])<Date.parse(days[left][0])-goal) left--;
    inspect(box,left);
  }
  on("pointermove",point);
  on("pointerdown",point);
  on("pointerout",e=>{
    const graph=e.target.closest("[data-timeplot]");
    if(graph && e.pointerType==="mouse" && !graph.contains(e.relatedTarget)) graph.querySelector("[data-cursor]").hidden=true;
  });
  on("click",e=>{
    const control=e.target.closest("[data-csv]");
    if (!control) return;
    const {days,columns,keys}=series(control.closest("[data-rates]"));
    const a=document.createElement("a");
    a.href=URL.createObjectURL(new Blob([toCSV(days,columns,keys)],{type:"text/csv;charset=utf-8"}));
    a.download="Anatole-Canada-"+days[0][0]+"-"+days.at(-1)[0]+".csv";
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),2000);
  });
}
