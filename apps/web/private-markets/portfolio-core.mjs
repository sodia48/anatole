// Statement importer and ledger. No DOM, network, telemetry or persistent storage.
const norm = s => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]/g,"");
export function parseCSV(source) {
  if (!source || source.length>2e6 || source.includes("\0")) throw Error("CSV");
  const text=source.replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n");
  const sample=text.split("\n")[0].replace(/"(?:[^"]|"")*"/g,"");
  const sep=[",",";","\t"].sort((a,b)=>sample.split(b).length-sample.split(a).length)[0];
  const rows=[];
  let field="",row=[],quoted=false,closed=false;
  for(let i=0;i<=text.length;i++){
    const c=text[i]??"\n";
    if(quoted){
      if(c!=='"') field+=c;
      else if(text[i+1]==='"'){field+='"';i++}
      else{quoted=false;closed=true}
    }else if(c===sep || c==="\n"){
      row.push(field.trim());field="";closed=false;
      if(row.length>100) throw Error("CSV");
      if(c==="\n"){
        if(row.some(Boolean))rows.push(row);
        row=[];
        if(rows.length>5001)throw Error("CSV");
      }
    }else if(c==='"' && !field && !closed) quoted=true;
    else if(closed||c==='"')throw Error("CSV");
    else field+=c;
  }
  if(quoted || rows.length<2)throw Error("CSV");
  return rows;
}
export function number(value){
  if(value==null||value==="")return null;
  let v=String(value).trim().replace(/[\s$]/g,"").replace(/^\((.+)\)$/,"-$1").replace("−","-");
  if(/^[-+]?\d{1,3}(,\d{3})+\.\d+$/.test(v))v=v.replaceAll(",","");
  if(/^[-+]?\d{1,3}(\.\d{3})+,\d+$/.test(v))v=v.replaceAll(".","");
  if(!/^[-+]?\d+([.,]\d+)?$/.test(v))throw Error("123");
  const n=Number(v.replace(",","."));
  if(!Number.isFinite(n))throw Error("123");
  return n;
}
function date(v){
  if(!v)return null;
  const day=v.replace(/^(\d{4})(\d\d)(\d\d)$/,"$1-$2-$3");
  if(!/^\d{4}-\d\d-\d\d$/.test(day)||new Date(day).toISOString().slice(0,10)!==day)throw Error("Date");
  return day;
}
export const fields={
  account:"account|compte|accounttype|typecompte|clientaccountid|accountid|accountname",
  symbol:"symbol|symbole|ticker|securitysymbol|symboledutitre",
  market:"market|marche|exchange|bourse|listingexchange",quantity:"quantity|quantite|position|shares|units|netquantity|openquantity",
  price:"prix|cours|price|markprice|marketprice|prixunitaire|currentprice",
  cost:"coutmoyen|coutunitaire|averagecost|averageprice|costbasisprice|avgcost|avgprice|averagecostperunit|averageentryprice",
  basis:"couttotal|totalcost|bookvalue|costbasis|bookcost|valeurcomptable",
  total:"valeurmarchande|marketvalue|currentvalue|marketvaluecurrency|valeurdemarche|currentmarketvalue",
  currency:"currency|devise|currencyprimary|accountcurrency|marketvaluecurrencycode",
  fx:"fx|fxrate|tauxdechange|exchangerate",fx_date:"fxdate|dateduchange",
  date:"date|transactiondate|reportdate|asof|tradedate|activitydate",
  type:"type|assetclass|assetcategory|typeactif|securitytype|instrumenttype",
  sector:"sector|secteur",event:"action|activity|activitytype|transactiontype|operation|activite|event",
  amount:"amount|netamount|montant|montantnet|cashflow",fee:"fee|fees|commission|frais",
  level:"levelofdetail",side:"side",multiplier:"multiplier",target:"newsymbol|nouveausymbole",
  ref:"transactionid|activityid|reference"
};
export function mapping(head){
  const keys=head.map(norm);
  const map={};
  for(const [k,aliases] of Object.entries(fields)){
    const matches=keys.flatMap((x,i)=>aliases.split("|").includes(x)?[i]:[]);
    map[k]=matches.length===1?matches[0]:matches.length?-2:-1;
  }
  if(map.amount>=0 && map.event<0 && map.type>=0){map.event=map.type;map.type=-1}
  return map;
}
const actions={
  buy:"buy|achat|b",sell:"sell|vente|s",deposit:"deposit|dep|depot|contribution|cont",
  withdrawal:"withdrawal|wd|retrait",transfer:"transfer|transfert|trfin|trfout",
  dividend:"div|dividend|dividende|distribution",drip:"drip|reinvesteddividend|reinvestissement",
  fee:"fee|fees|frais",tax:"tax|retenue|withholdingtax|wht",split:"split|fractionnement",
  rename:"rename|symbolchange|changementdesymbole",fx:"fx|conversion|exchange",
  balance:"balance|solde|valuation|valorisation",declared:"declared|declare",estimate:"estimate|estime"
};
export const identity=p=>[p.account??"",p.market??"CA",p.symbol].join(":");
const tick=/^[A-Z0-9][A-Z0-9.-]{0,23}$/;
// Broker transaction IDs are account-scoped. Without one, include the listing
// because a Canadian .TO symbol is normalized to the same letters as its US peer.
// Recompute keys from stored events on every preview. No migration is needed.
const keyOf=event=>JSON.stringify([event.account,event.ref||[
  event.date,event.market??"CA",event.symbol,event.action,event.quantity,
  event.amount,event.currency,event.target,event.fee
]]);
export function preview(rows,map,opt){
  const accounts=new Map(), seen=new Set(), items=[], issues=[];
  const flex=rows[0].map(norm).includes("clientaccountid");
  const ledger=map.event>=0, prior=ledger?opt.events:opt.positions;
  const key=ledger?keyOf:identity;
  const previous=new Map(prior.map(p=>[key(p),p]));
  const selected=Object.values(map).filter(i=>i>=0);
  const ambiguous=selected.length!==new Set(selected).size || Object.values(map).includes(-2);
  for(let i=1;i<rows.length;i++){
    const raw=rows[i], get=k=>raw[map[k]]?.trim()||"";
    let reason="invalid";
    try{
      if(raw.length!==rows[0].length||ambiguous)throw Error();
      const group=get("account")||opt.account;
      if(!accounts.has(group))accounts.set(group,/^(CELI|REER|CELIAPP|REEE|TFSA|RRSP|RESP|FHSA|Non enregistré|Non-registered|Autre|Other)$/i.test(group)?group.toUpperCase():"A"+(accounts.size+1));
      const account=opt.broker+" · "+accounts.get(group)+(opt.slot?" "+opt.slot:"");
      const day=date(get("date")||opt.day);
      const currency=(get("currency")||opt.currency||"").toUpperCase();
      if(!/^[A-Z]{3}$/.test(currency))throw Error();
      const fx=currency==="CAD"?null:number(get("fx")||opt.fx), fx_date=fx?date(get("fx_date")||opt.fxDay||day):null;
      if(fx!=null && (!(fx>0)||!fx_date))throw Error();
      let symbol=get("symbol").toUpperCase().replace(/\.TO$/,"");
      let quantity=number(get("quantity")), price=number(get("price")),cost=number(get("cost"));
      const exchange=get("market").toUpperCase();
      const market=({TSX:"CA",TSE:"CA",TSXV:"CA",VENTURE:"CA",NYSE:"US",NASDAQ:"US",ARCA:"US",AMEX:"US",BATS:"US"})[exchange]||exchange||opt.market;
      if(!ledger && ["TSXV","VENTURE"].includes(exchange)&&!symbol.endsWith(".V"))symbol+=".V";
      const meta={account,date:day,currency,fx,fx_date};
      if(!["US","CA","INTL"].includes(market))throw Error();
      let item;
      if(ledger){
        const code=norm(get("event"));
        const action=Object.keys(actions).find(k=>actions[k].split("|").includes(code));
        if(!action){reason="unsupported";throw Error()}
        const target=get("target").toUpperCase(), amount=number(get("amount")),fee=number(get("fee"));
        if(!day|| (symbol && !tick.test(symbol)) || (target&&!tick.test(target)) || (action==="rename"&&!target)
          || (["buy","sell","drip","rename","split"].includes(action)&&!symbol)
          || (["buy","sell","drip","split"].includes(action)&&!quantity)
          || (amount==null&&!["rename","split"].includes(action)))throw Error();
        item={...meta,symbol,market,action,target,quantity,price,amount:code==="trfout"?-Math.abs(amount):amount,fee,ref:get("ref").slice(0,80)};
      }else{
        const type=norm(get("type")||"stock");
        const kind=/^(stock|stocks|stk|equity|action|actions)$/.test(type)?"stock":/^(etf|fnb|fund|fonds)$/.test(type)?"fund":/^(cash|liquidites)$/.test(type)?"cash":/^(bond|obligation)$/.test(type)?"bond":null;
        if(!kind || (flex && (!get("account")||!get("type")||!day||get("level")!=="SUMMARY"||get("side")!=="LONG"||number(get("multiplier"))!==1))){reason="unsupported";throw Error()}
        if(!tick.test(symbol)||!(quantity>0)||quantity>1e9)throw Error();
        const basis=number(get("basis")), total=number(get("total"));
        cost??=basis==null?null:basis/quantity;
        price??=total==null?null:total/quantity;
        if(price<0 || cost<0 || cost>1e7 || !Number.isFinite(quantity*(price??0)) || (flex&&!(price>0)))throw Error();
        if((basis!=null&&Math.abs(cost*quantity-basis)>.011)||(total!=null&&Math.abs(price*quantity-total)>.011)){
          issues.push([i+1,"difference",total!=null?price*quantity-total:cost*quantity-basis]);continue
        }
        item={account,symbol,market,quantity,average_cost:cost??0,statement:{broker:opt.broker,date:day,price,currency,fx,fx_date,kind,sector:get("sector").slice(0,60),cost_known:cost!=null}};
      }
      const id=key(item);
      if(seen.has(id)){reason="duplicate";throw Error()}
      seen.add(id);
      if(previous.has(id)&&!opt.replace){
        const saved=previous.get(id);
        const before=ledger && saved.market==null ? {...saved,market:"CA"} : saved;
        if(JSON.stringify(before)!==JSON.stringify(item) && !sameRow(before,item)){reason="conflict";throw Error()}
        issues.push([i+1,"skip"]);continue
      }
      items.push(item);
    }catch{issues.push([i+1,reason])}
  }
  const changed=new Set(items.map(p=>p.account));
  const next=[...prior.filter(p=>!opt.replace||!changed.has(p.account)),...items];
  const limit=ledger?5000:100;
  return {items,issues,next,limit,ledger,valid:items.length>0 && next.length<=limit && issues.every(x=>x[1]==="skip")};
}
function sameRow(a,b){
  return Object.keys(b).every(k=>b[k]&&typeof b[k]==="object"?a[k]&&sameRow(a[k],b[k]):b[k]===a[k]);
}
export function csv(rows){
  const cell=x=>{
    let s=String(x??"");
    if(typeof x==="string" && /^[\s\u0000-\u001f]*[=+\-@]/.test(s))s="'"+s;
    return '"'+s.replaceAll('"','""')+'"';
  };
  return "\uFEFF"+rows.map(row=>row.map(cell).join(",")).join("\r\n");
}

export const sectors={
  financials:["Services financiers","Financials","finance","financialservices"],
  technology:["Technologies","Information Technology","technology","technologie"],
  industrials:["Industrie","Industrials","industrial"],materials:["Matériaux","Materials","basicmaterials"],
  healthcare:["Santé","Health Care","healthcare"],energy:["Énergie","Energy"],
  staples:["Consommation de base","Consumer Staples","consumerdefensive"],
  discretionary:["Consommation discrétionnaire","Consumer Discretionary","consumercyclical"],
  realestate:["Immobilier","Real Estate"],utilities:["Services publics","Utilities"],
  communication:["Communications","Communication Services","communication"],
  fund:["FNB non ventilé","Unallocated ETF"],unknown:["Non classé","Unclassified"],
  cash:["Liquidités","Cash"],bond:["Obligations","Bonds"],stock:["Actions","Stocks"],etf:["FNB","ETF"]
};
const sector=v=>Object.keys(sectors).slice(0,11).find(k=>sectors[k].some(x=>norm(x)===norm(v)))||"unknown";
export const cad=(x,v)=>v==null?null:x.currency==="CAD"?v:x.fx_date && x.fx>0?v*x.fx:null;
export function valueRows(all,quotes){
  return all.map(p=>{
    const m=p.market||"CA", id=m+":"+p.symbol;
    const q=quotes.find(x=>(x.market||"CA")===m && x.symbol.split(":").pop()===p.symbol);
    const s=p.statement;
    const kind=s?.kind||(q?.sector==="FNB non ventilé"?"fund":"stock");
    const price=s?s.price:q?.native_price??q?.price;
    const share=q?.quantity?p.quantity/q.quantity:1;
    const value=s?cad(s,price==null?null:p.quantity*price):q?q.market_value*share:null;
    const basis=s?s.cost_known?cad(s,p.average_cost*p.quantity):null:q?.quantity&&q.fx_rate?p.average_cost*p.quantity*q.fx_rate:q?.cost_basis??null;
    return {...p,id,kind,market:m,price,value,basis,day:s||q?.day_pnl==null?null:q.day_pnl*share,currency:s?.currency||q?.native_currency||q?.currency,
      category:kind==="stock"?sector(s?.sector||q?.sector):kind};
  });
}
const sum=rows=>rows.reduce((s,x)=>s+x,0);
export function allocation(rows,funds={},mode="direct"){
  const buckets=new Map(),sources=new Set(),warnings=new Set();
  const priced=rows.filter(r=>r.value!=null),total=sum(priced.map(r=>r.value));
  let covered=0;
  function add(key,symbol,value){
    if(!value)return;
    if(!buckets.has(key))buckets.set(key,{key,value:0,items:[]});
    const b=buckets.get(key);
    b.value+=value;b.items.push({symbol,value});
    if(Object.keys(sectors).slice(0,11).includes(key))covered+=value;
  }
  function expand(id,value,path){
    const source=funds[id];
    if(path.includes(id)||path.length>6||!source?.official||!source.composition_as_of||source.stale||source.status==="unavailable"){
      warnings.add(id);add("fund",id,value);return;
    }
    sources.add(id+" · "+source.source_name+" · "+source.composition_as_of);
    const bySector=mode!=="issuer"&&source.sectors?.length;
    const parts=bySector?source.sectors:source.holdings||[];
    const weight=sum(parts.map(p=>p.weight_percent));
    if(!Number.isFinite(weight)||weight>100.000001||parts.some(x=>!(x.weight_percent>=0))){
      warnings.add(id);add("fund",id,value);return;
    }
    for(const part of parts){
      const v=value*part.weight_percent/100;
      const symbol=String(part.symbol||part.display_symbol||"").toUpperCase();
      const sub=symbol.endsWith(".TO")?"CA:"+symbol.slice(0,-3):symbol.endsWith(".V")?"CA:"+symbol:
        part.region==="Canada"?"CA:"+symbol:part.region==="United States"||part.region==="US"?"US:"+symbol:"?:"+symbol;
      if(!bySector && part.instrument_type==="etf") expand(sub,v,[...path,id]);
      else if(mode==="issuer")add(symbol&&!sub.startsWith("?")?sub:"fund",id,v);
      else{
        const k=sector(bySector?part.label:part.sector);
        add(k==="unknown"?"fund":k,id,v);
      }
    }
    add("fund",id,value*Math.max(0,100-weight)/100);
  }
  for(const r of priced){
    const k=mode==="currency"?r.currency:mode==="market"?r.market:mode==="asset"?r.kind==="fund"?"etf":r.kind:mode==="issuer"?r.id:r.category;
    if(r.kind==="fund" && ["look","issuer"].includes(mode))expand(r.id,r.value,[]);
    else add(k||"unknown",r.id,r.value);
  }
  return {total,covered:total?100*covered/total:null,priced:priced.length,
    buckets:[...buckets.values()].sort((a,b)=>b.value-a.value),warnings:[...warnings],sources:[...sources]};
}
export function performance(events){
  // End-of-day balances, external flows at close. Never interpolate a missing flow date.
  const byDay=new Map(), accounts=new Set(events.filter(e=>!["declared","estimate"].includes(e.action)).map(e=>e.account));
  for(const e of events){
    if(!["deposit","withdrawal","transfer","balance"].includes(e.action))continue;
    if(!byDay.has(e.date))byDay.set(e.date,{values:new Map(),flow:0});
    const d=byDay.get(e.date), amount=cad(e,e.amount);
    if(amount==null)return null;
    if(e.action==="balance"){
      if(d.values.has(e.account))return null;
      d.values.set(e.account,amount);
    }else d.flow+=e.action==="withdrawal"?-Math.abs(amount):e.action==="deposit"?Math.abs(amount):amount;
  }
  const days=[...byDay].sort(([a],[b])=>a.localeCompare(b)).filter(([,r])=>r.flow||r.values.size);
  if(days.length<2||days[0][1].flow || days.some(([,r])=>r.values.size!==accounts.size))return null;
  const start=days[0][0],end=days.at(-1)[0],v=d=>sum([...d.values.values()]);
  if(events.some(e=>!["declared","estimate"].includes(e.action)&&(e.date<start||e.date>end)))return null;
  let previous=v(days[0][1]),initial=previous,factor=1,net=0;
  if(initial<=0)return null;
  for(const [,d] of days.slice(1)){
    if(previous<=0 || v(d)-d.flow<0)return null;
    factor*=(v(d)-d.flow)/previous;
    previous=v(d);net+=d.flow;
  }
  const flows=days.slice(1).map(([day,d])=>[d.flow,(Date.parse(end)-Date.parse(day))/(Date.parse(end)-Date.parse(start))]);
  // Only conventional cash flows guarantee a unique personal rate.
  const residual=r=>initial*(1+r)+sum(flows.map(([a,t])=>a*(1+r)**t))-previous;
  let low=-1,high=1;
  while(high<1e6&&residual(high)<0)high*=2;
  let personal=null;
  if(previous>0 && flows.every(([a])=>a>=0) && residual(low)<=0 && residual(high)>=0){
    for(let i=0;i<55;i++){
      const mid=(low+high)/2;
      if(residual(mid)<0)low=mid;else high=mid;
    }
    personal=(low+high)*50;
  }
  return {start,end,initial,final:previous,net,gain:previous-initial-net,twr:(factor-1)*100,personal};
}
export function ledger(events){
  const lots=new Map(),sales=[],income=[];
  for(const e of [...events].sort((a,b)=>a.date.localeCompare(b.date))){
    const id=identity(e),q=Math.abs(e.quantity),a=cad(e,e.amount);
    const lot=lots.get(id)||{q:0,cost:0};
    if(["buy","drip"].includes(e.action)){
      lot.q+=q;lot.cost=lot.cost==null||a==null?null:lot.cost+Math.abs(a);lots.set(id,lot);
    }
    if(e.action==="sell"){
      const basis=lot.q>=q&&lot.cost!=null?lot.cost*q/lot.q:null;
      sales.push({...e,basis,gain:a==null||basis==null?null:Math.abs(a)-basis});
      lot.cost=basis==null?null:lot.cost-basis;lot.q-=q;lots.set(id,lot);
    }
    if(e.action==="split")lot.q*=q;
    if(e.action==="rename" && lots.has(id)){
      const target=identity({...e,symbol:e.target});
      const prior=lots.get(target);
      lots.set(target,prior?{q:lot.q+prior.q,cost:lot.cost==null||prior.cost==null?null:lot.cost+prior.cost}:lot);
      lots.delete(id);
    }
    if(["dividend","drip","declared","estimate"].includes(e.action)){
      if(e.action==="dividend"&&events.some(x=>x.action==="drip"&&identity(x)===id&&x.date===e.date&&x.currency===e.currency&&Math.abs(x.amount)===Math.abs(e.amount)))continue;
      income.push({...e,cad:a==null?null:Math.abs(a)});
    }
  }
  return {lots,sales,income};
}
