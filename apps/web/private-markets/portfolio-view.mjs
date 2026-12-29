import {parseCSV,number,portfolio,bindings,csv,identity,ledger,performance} from "./portfolio-core.mjs?v=4";
import {escape as safe,formatter} from "./eco-utils.mjs";
const listing=row=>row.symbol?safe((row.market??"CA")+":"+row.symbol):"—";
const list=(a,fn)=>a.map(fn).join("");
const options=(rows,selected)=>list(rows,([key,label])=>`<option value="${safe(key)}" ${String(key)===String(selected)?"selected":""}>${safe(label)}</option>`);
const select=(key,label,values,selected)=>`<label>${label}<select name="${key}">${options(values,selected)}</select></label>`;
const input=(key,label,type="text",v="")=>`<label>${label}<input name="${key}" type="${type}"${key.startsWith("target")?' inputmode="decimal"':""} value="${safe(v)}"></label>`;
const btn=(k,label)=>`<button type="button" data-pf="${k}">${label}</button>`;
const table=(cols,rows)=>`<div class="pft" tabindex="0"><table><thead><tr>${list(cols,x=>"<th>"+x+"</th>")}</tr></thead><tbody>${list(rows,row=>"<tr>"+list(row,x=>"<td>"+x+"</td>")+"</tr>")}</tbody></table></div>`;
const details=(title,body,open=false)=>`<details ${open?"open":""}><summary>${title}</summary>${body}</details>`;
const modes=["direct","look","fxTitle","asset","listing","issuer"];
const pairs=a=>a.map(x=>[x,x]);
const total=a=>a.length&&a.every(Number.isFinite)?a.reduce((x,y)=>x+y,0):null;
export function mount(root,lang,w,owner,commit,manual,makeTargets){
  const data=JSON.parse(w.catalog),{fields,brokers,sectors}=data;
  const {mapping,preview,valueRows,allocation}=portfolio(data);
  const bookKey="anatole:portfolio:aliases:v1:"+owner;
  const salt=crypto.randomUUID();
  let version=0;
  const fr=lang==="fr",locale=lang+"-CA";
  const money=new Intl.NumberFormat(locale,{style:"currency",currency:"CAD"});
  const fmt=formatter(lang);
  const cash=x=>Number.isFinite(x)?money.format(x):"—";
  const pct=x=>x==null?"—":(x>0&&x<.1?"&lt; "+fmt(.1):fmt(x,1))+" %";
  const name=k=>sectors[k]?.[fr?0:1]||safe(k);
  const get=s=>root.querySelector(s);
  const field=k=>get('[name="'+k+'"]');
  const key="anatole:portfolio:ledger:v1:"+owner;
  let positions=[],quotes=[],events=JSON.parse(localStorage.getItem(key)||"[]"),undo,choice="",mode="direct",tab="overview",begin="",end="",hidden=false,source,map,review,alive=true;
  const funds={},controller=new AbortController(),sim=makeTargets(root,lang,controller.signal);
  const guidance=details(w.read,w.disabled+"<p>"+Object.entries(data.links).map(([label,url])=>
    `<a href="${safe(url)}" target="_blank" rel="noopener noreferrer">${safe(label)} ↗</a>`).join(" · ")+"</p>");
  const tabs=["overview","positions","Performance","income",fr?"Risque":"Risk","tx","accounts"];
  root.innerHTML=`<div class="pf-actions"><select name="filter" aria-label="${w.accounts}"></select>${btn("intro","+ "+w.intro)+btn("hide",w.hide)+btn("out",w.exportTitle)}<button data-pf="undo" hidden>${w.undo}</button></div>
    <div class="pf-nav">${select("tabs",w.overview,tabs.map((k,i)=>[i,w[k]||k]))}</div>
    <nav>${list(tabs,(x,i)=>btn("t"+i,w[x]||x))}</nav>
    <div role="status"></div><div class="pf-body"></div>
    <dialog aria-label="${w.intro}"><div class="pf-actions"><h2>${w.intro}</h2>${btn("cancel",w.cancel)}</div>
    <p>${w.privacy}</p>${btn("manual",w.manual)}${guidance}
    <h3>${w.import}</h3><div class="pf-actions">
    ${select("broker",w.broker,pairs(brokers))+select("account",w.account,pairs(["CELI","REER","CELIAPP","REEE",fr?"Non enregistré":"Non-registered",fr?"Autre":"Other"]))+select("slot",w.slot,pairs(["","1","2","3","4","5"]))}
    ${select("market",w.market,pairs(["CA","US","INTL"]))+select("currency",w.currency,pairs(["","CAD","USD","EUR","GBP"]))+input("day",w.day,"date")+input("fx",w.fx)+input("fxDay",w.fxDay,"date")}
    ${select("decimal",w.decimal,[["",w.auto],[".",w.point],[",",w.comma]])+select("replace",w.review,[[0,w.append],[1,w.replace]])}
    </div><p>${w.guide} • buy, sell, deposit, withdrawal, transfer, dividend, drip, tax, fee, split, rename, fx, balance, declared, estimate</p>
    ${input("file",w.import,"file")}<div class="pf-map"></div>
    ${details(w.edit,`<textarea aria-label="CSV" rows="6"></textarea>`)}
    ${btn("review",w.review)}<div class="pf-check" aria-live="polite"></div></dialog>`;
  const dialog=get("dialog"),body=get(".pf-body"),text=get("textarea"),check=get(".pf-check"),status=get('[role="status"]');
  function scope(x){return !choice||x.account===choice||x.statement?.broker===choice||x.account?.startsWith(choice+" · ")}
  const visible=()=>valueRows(positions.filter(scope),quotes);
  function render(){
    const accounts=[...new Set([...positions,...events].map(x=>x.account).filter(Boolean))];
    const names=[...new Set(accounts.map(x=>x.split(" · ")[0]))];
    if(![...accounts,...names].includes(choice))choice="";
    field("filter").innerHTML=options([["",w.all],...names.map(n=>[n,w.broker+" · "+n]),...pairs(accounts)],choice);
    field("tabs").value=String(tabs.indexOf(tab));
    for(const [i,x] of tabs.entries())get('[data-pf="t'+i+'"]').setAttribute("aria-pressed",String(x===tab));
    get('[data-pf="undo"]').hidden=!undo;
    root.closest("#pf").classList.toggle("pf-hide",hidden);
    get('[data-pf="hide"]').textContent=hidden?w.show:w.hide;
    const rows=visible(), imported=rows.filter(x=>x.statement), active=events.filter(scope).filter(x=>(!begin||x.date>=begin)&&(!end||x.date<=end));
    const a=allocation(rows,funds,({fxTitle:"currency",listing:"market"})[mode]||mode);
    sim.update(rows,a.total,choice);
    const balance=root.closest("#pf").querySelector(".pf-balance");
    if(balance)balance.innerHTML=imported.length?'<small>'+(a.priced===rows.length?w.mixedBalance:w.partial)+'</small><strong>'+(a.priced?cash(a.total):"—")+'</strong>':"";
    const data=ledger(active),received=data.income.filter(x=>["dividend","drip"].includes(x.action));
    const metrics=entries=>'<div class="pf-grid">'+list(entries,([title,value])=>`<article><small>${title}</small><b>${value}</b></article>`)+"</div>";
    const period=`<div class="pf-actions">${input("begin",w.start,"date",begin)+input("end",w.end,"date",end)+select("period",w.range,pairs(["—",fr?"1J":"1D","1M","3M",fr?"Cumul annuel":"YTD",fr?"1A":"1Y",fr?"3A":"3Y",fr?"5A":"5Y",w.since]))}</div>`;
    const roll=new Map();
    for(const x of rows)roll.set(x.id,(roll.get(x.id)||0)+x.quantity);
    const grid=()=>table([w.account,w.positions,w.day,fr?"Qté":"Qty",fr?"Prix":"Price",w.currency,w.costprice,"CAD",w.direct],rows.map(x=>[
      safe(x.account)||w.manual,`<a href="/focus/${encodeURIComponent(x.symbol)}">${safe(x.id)}</a>`,safe(x.statement?.date)||"—",fmt(x.quantity,8),fmt(x.price,6),safe(x.currency)||"—",x.statement&&!x.statement.cost_known?"—":fmt(x.average_cost,6),cash(x.value),name(x.category)]));
    let html=choice?"<p>"+w.filter+"</p>":"";
    if(tab==="overview"||tab==="positions"){
      if(rows.length&& (imported.length || tab==="positions")){
        const valid=rows.filter(x=>x.value!=null);
        html+=metrics([[a.priced===rows.length?w.valuation:w.partial,a.priced?cash(a.total):"—"],[w.invested,cash(total(valid.filter(x=>x.kind!=="cash").map(x=>x.value)))],[w.cash,cash(total(valid.filter(x=>x.kind==="cash").map(x=>x.value)))],[w.cost,cash(total(valid.filter(x=>x.basis!=null).map(x=>x.value-x.basis)))],[w.received,cash(total(received.map(x=>x.cad)))],[w.realized,cash(total(data.sales.map(x=>x.gain)))]]);
        html+="<p>"+w.sources+"</p>";
      }
      if(a.priced<rows.length)html+="<p>"+w.unpriced+" · "+rows.filter(x=>x.value==null).map(x=>safe(x.id)).join(", ")+"</p>";
      if(tab==="positions")html+=details(w.known,table([w.positions,fr?"Quantité":"Quantity"],[...roll].map(([x,v])=>[safe(x),fmt(v,8)])),true)+grid();
      else if(rows.length){
        html+=`<div class="pf-bars">${select("mode",fr?"Répartition":"Allocation",modes.map(x=>[x,w[x]]),mode)}
        ${["direct","look"].includes(mode)?w.coverage+" · "+pct(a.covered):""}
        ${list(a.buckets,b=>{
          const weight=100*b.value/a.total;
          return details(`<span>${name(b.key)}</span><meter min="0" max="100" value="${weight}"></meter><b>${pct(weight)}</b>`,table([w.positions,"CAD","%"],b.items.map(x=>[safe(x.symbol),cash(x.value),fmt(100*x.value/a.total,6)])))
        })}${mode==="fxTitle"?"<p>"+w.unknownFX+"</p>":""}
        ${list(a.sources,s=>"<small>"+safe(s)+"</small>")}
        ${a.warnings.length?"<p>"+w.pending+" · "+safe(a.warnings.join(", "))+"</p>":""}</div>`;
        if(imported.length)html+=details(w.report+" · "+rows.length,grid(),true);
        if(mode==="look"||mode==="issuer")loadFunds(rows);
      }
    }else if(tab==="accounts"){
      html+=guidance+table([w.accounts,w.report,w.positions,"CAD"],accounts.filter(account=>scope({account})).map(account=>{
        const lines=rows.filter(x=>x.account===account),dates=[...new Set(lines.map(x=>x.statement?.date))];
        return [safe(account),list(dates,d=>!d?w.noDate:safe(d)+(Date.now()-Date.parse(d)>30*864e5?" · "+w.stale:"")),lines.length,cash(total(lines.map(x=>x.value)))];
      }));
    }else if(tab===tabs[4]){
      html+="<p>"+w.score+"</p>";
      if(a.total>0)html+=details(w.rebalance,`<div class="pf-actions">${input("new",w.new,"number",0)+input("shock",w.shock,"number",0)}
      ${list([...roll.keys()],(id,i)=>input("target"+i,safe(id)+" · "+w.target,"text",sim.text(id)))}${btn("calc",w.calculate)+btn("restore",w.resetTargets)}</div><small>${w.targetHint}</small><output></output>`,true);
    }else{
      html+=period+"<p>"+w.ledger+"</p>";
      if(!active.length)html+="<p>"+w.empty+"</p>";
      if(tab==="Performance"){
        const p=performance(active);
        html+=p?`<p>${p.start} – ${p.end}</p>`+metrics([[w.twr,pct(p.twr)],[w.personal,pct(p.personal)],[w.net,cash(p.net)],[w.gain,cash(p.gain)]]):w.incomplete;
        html+="<p>"+w.simulation+"</p>";
      }else if(tab==="income"){
        html+=metrics(["received","declared","estimate"].map(k=>[w[k],cash(total((k==="received"?received:data.income.filter(x=>x.action===k)).map(x=>x.cad)))]));
        const months=[...new Set(data.income.map(x=>x.date.slice(0,7)))];
        html+=list(months,m=>details(m,table(["Date",w.account,w.positions,w.income,"CAD"],data.income.filter(e=>e.date.startsWith(m)).map(e=>[safe(e.date),safe(e.account),listing(e),w[e.action]||w.received,cash(e.cad)])),true));
      }else{
        html+=table(["Date",w.account,w.positions,w.tx,fr?"Qté":"Qty",w.currency,"±",w.fees],active.map(e=>[safe(e.date),safe(e.account),listing(e),safe(e.action),fmt(e.quantity,8),safe(e.currency),fmt(e.amount),fmt(e.fee)]));
        html+=details(w.sales,table(["Date",w.positions,fr?"Coût total":"Total cost",w.realized],data.sales.map(s=>[safe(s.date),listing(s),cash(s.basis),cash(s.gain)])),true);
        html+=details(w.reconcile,table([w.account,w.positions,"Δ"],rows.map(x=>[safe(x.account),safe(x.symbol),fmt(x.quantity-data.lots.get(identity(x))?.q,8)])));
      }
    }
    body.innerHTML=html;
  }

  async function loadFunds(rows){
    const queue=rows.filter(x=>x.kind==="fund" && x.market==="CA" && !(x.id in funds));
    for(const r of queue)funds[r.id]=null;
    if(!queue.length)return;
    const work=async()=>{
      while(queue.length && alive){
        const r=queue.shift();
        try{
          const res=await fetch("/api/anatole/api/v1/discovery/etfs/"+encodeURIComponent(r.symbol)+"/holdings",{signal:controller.signal});
          if(res.ok)funds[r.id]=await res.json();
        }catch{/* retain the unallocated amount */}
      }
    };
    await Promise.all([work(),work(),work()]);
    if(alive)render();
  }
  function invalidate(){review=null;version++;check.replaceChildren()}
  function inspect(reset){
    const id=++version;
    review=null;
    prepare(id,reset).catch(()=>{if(id===version)check.textContent=w.issue});
  }
  async function prepare(id,reset){
    const rows=parseCSV(text.value);
    if(reset||!map||JSON.stringify(rows[0])!==source){
      source=JSON.stringify(rows[0]);map=mapping(rows[0]);
      if(rows[0].includes("ClientAccountID"))field("broker").value="IBKR";
      get(".pf-map").innerHTML=details(w.map,'<div class="pf-actions">'+list(Object.keys(fields),k=>select("m-"+k,w[k]||k,[[-1,"—"],...rows[0].map((x,i)=>[i,x])],map[k]))+"</div>",map.symbol<0||Object.values(map).includes(-2));
    }else for(const k in map)map[k]=Number(field("m-"+k).value);
    const opt={...Object.fromEntries(["broker","account","slot","day","fx","fxDay","market","currency","decimal"].map(k=>[k,field(k).value])),replace:field("replace").value==="1",events,positions};
    const before=localStorage.getItem(bookKey);
    const book=before?JSON.parse(before):{salt,links:{}};
    const {aliases,controls,free}=await bindings(rows,map.account,opt,book,h=>field(h)?.value||"");
    if(!alive||!dialog.open||id!==version)return;
    const result=preview(rows,map,{...opt,aliases});
    const {items,issues,ledger,limit,count,valid,removed,changed}=result;
    // Share the destination list for large multi-account ledgers.
    const choices=[["","—"],["+",w.newAccount],...pairs(free)];
    const large=controls.length*free.length>5000;
    const links=controls.length?w.linkAccount+
      (large?'<datalist id="pf-links">'+options(choices)+'</datalist>':"")+
      '<div class="pf-actions">'+list(controls,([h,i,v])=>large?
        input(h,"#"+i,"text",v).replace("<input",'<input list="pf-links"'):select(h,"#"+i,choices,v))+"</div>":"";
    const diff=removed.length?details(w.removed+" · "+removed.length,table([w.account,w.removed,w.incoming],[...changed].map(([k,n])=>[safe(k),list(removed.filter(p=>p.account===k),p=>listing(p)+" "+safe(p.date||p.quantity)+"<br>"),n])),true):"";
    const demo=table([w.account,w.positions,w.currency,ledger?w.tx:fr?"Qté":"Qty",ledger?"±":fr?"Valeur":"Value","CAD"],items.map(x=>[safe(x.account),listing(x),safe(x.currency||x.statement?.currency),ledger?safe(x.action):fmt(x.quantity,8),ledger?fmt(x.amount):x.statement.price==null?"—":fmt(x.quantity*x.statement.price),ledger?"—":cash(valueRows([x],[])[0].value)]));
    check.innerHTML=links+`<p>${ledger?w.tx:w.positions} · ${w.valid} ${items.length} · ${count}/${limit} ${count>limit?w.limit:""}</p>`+list(issues,([i,label,v])=>"<small>#"+i+" · "+w[label]+" "+(v==null?"":fmt(v))+"</small>")+diff+demo;
    if(valid){
      check.insertAdjacentHTML("beforeend",(diff?input("confirm",w.confirmReplace,"checkbox"):"")+btn("apply",w.apply));
      if(diff)get('[data-pf=apply]').disabled=true;
      review={...result,before,after:controls.length?JSON.stringify(book):before};
    }
  }
  function save(isLedger,next,before,after){
    if(owner!==(localStorage.getItem("anatole:portfolio:owner")||"")
      ||localStorage.getItem(bookKey)!==before
      ||JSON.stringify(events)!==(localStorage.getItem(key)||"[]")
      ||JSON.stringify(positions)!==(localStorage.getItem("anatole:portfolio:v1")||"[]"))throw Error();
    const put=v=>v==null?localStorage.removeItem(bookKey):localStorage.setItem(bookKey,v);
    if(before!==after)put(after);
    try{
      if(isLedger){localStorage.setItem(key,JSON.stringify(next));events=next}
      else{commit(next);positions=next}
    }catch(e){if(before!==after)put(before);throw e}
  }
  function change(e){
    const x=e.target;
    if(x===field("tabs"))tab=tabs[Number(x.value)];
    else if(x===field("filter"))choice=x.value;
    else if(x===field("mode"))mode=x.value;
    else if(x===field("begin"))begin=x.value;
    else if(x===field("end"))end=x.value;
    else if(x===field("period")){
      const i=x.selectedIndex;
      end=events.filter(scope).map(x=>x.date).sort().pop()||"";
      begin="";
      if(i>0&&i<7&&end){
        const d=new Date(end);
        if(i===1)d.setUTCDate(d.getUTCDate()-1);
        else if(i===4)d.setUTCMonth(0,1);
        else d.setUTCMonth(d.getUTCMonth()-[0,0,1,3,0,12,36][i]);
        begin=d.toISOString().slice(0,10);
      }
    }else if(dialog.contains(x)){
      if(x.name==="confirm"){if(review)get('[data-pf=apply]').disabled=!x.checked;return}
      if(x.type==="file"){
        const f=x.files[0];text.value="";check.textContent=w.issue;
        if(f?.size<=2e6)f.arrayBuffer().then(buf=>{
          if(!alive||x.files[0]!==f||!dialog.open)return;
          text.value=new TextDecoder("utf8",{fatal:true}).decode(buf);inspect(true);
        }).catch(()=>check.textContent=w.issue);
      }else if(text.value)inspect()
      return;
    }else return;
    render();field(x.name)?.focus({preventScroll:true});
  }
  function click(e){
    const k=e.target.closest("[data-pf]")?.dataset.pf;
    if(!k)return;
    try{
      if(/^t\d/.test(k)){tab=tabs[Number(k[1])];render();return}
      if(k==="intro"){dialog.showModal();return}
      if(k==="cancel"||k==="manual"){
        dialog.close();
        if(k==="manual"){manual();document.getElementById("pf-manual").scrollIntoView()}
        return;
      }
      if(k==="review"){inspect();return}
      if(k==="apply"&&review?.valid){
        const {ledger,next,before,after}=review,old=ledger?events:positions;
        if(review.removed.length&&!field("confirm")?.checked){field("confirm")?.focus();return}
        save(ledger,next,before,after);undo={ledger,old,next,before,after};
        dialog.close();status.textContent=w.confirmed;choice="";tab=ledger?"tx":"overview";
      }
      if(k==="undo"&&undo){
        save(undo.ledger,undo.old,undo.after,undo.before);undo=null;status.textContent="";
      }
      if(k==="hide")hidden=!hidden;
      if(k==="out"){
        const lines=visible().map(x=>[x.account,x.symbol,x.market,x.quantity,x.statement&&!x.statement.cost_known?null:x.average_cost,x.statement?.price??x.price,x.currency,x.statement?.date,x.statement?.fx,x.statement?.fx_date,x.kind,x.statement?.sector||name(x.category),x.value]);
        const a=document.createElement("a");
        a.href=URL.createObjectURL(new Blob([csv([["account","symbol","market","quantity","average_cost","price","currency","date","fx","fx_date","type","sector","CAD"],...lines])],{type:"text/csv;charset=utf-8"}));
        a.download="anatole-portfolio.csv";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),800);return;
      }
      if(k==="restore")sim.reset();
      if(k==="calc"){
        const rows=visible(),ids=[...new Set(rows.map(x=>x.id))],targets=ids.map(sim.read);
        const plus=number(field("new").value),shock=number(field("shock").value);
        const v=total(rows.map(x=>x.value)),out=get("output");
        if(v==null){out.textContent=w.unpriced;return}
        if(plus<0||shock< -100||targets.some(x=>x==null||x<0)||Math.abs(total(targets)-100)>.01){out.textContent=w.invalidTarget;return}
        out.innerHTML=table([w.positions,w.gap,w.shock],ids.map((id,i)=>{
          const amount=total(rows.filter(x=>x.id===id).map(x=>x.value));
          return [safe(id),cash((v+plus)*targets[i]/100-amount),cash(amount*shock/100)];
        }));return;
      }
      render();
    }catch{(dialog.open?check:status).textContent=w.issue}
  }
  const opts={signal:controller.signal};
  root.addEventListener("click",click,opts);root.addEventListener("change",change,opts);
  dialog.addEventListener("input",({target:x})=>{
    if(x.name==="confirm")return;
    if(check.contains(x)){review=null;version++}
    else if(x===text||x.type==="file"||x.name==="m-account")invalidate();
    else{review=null;version++;check.querySelector("button")?.remove()}
  },opts);
  dialog.onclose=()=>{invalidate();source=null;text.value="";field("file").value="";get(".pf-map").replaceChildren()};
  return {update(next,snapshot){
    if(undo&&!undo.ledger&&JSON.stringify(next)!==JSON.stringify(undo.next))undo=null;
    if(dialog.open&&JSON.stringify(positions)!==JSON.stringify(next))invalidate();
    positions=next;quotes=snapshot?.positions||[];render();
  },dispose(){alive=false;controller.abort();root.closest("#pf")?.querySelector(".pf-balance")?.replaceChildren();root.replaceChildren()}};
}
