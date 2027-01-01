import { useState, type ReactNode } from "react";
import { day, money, fulfil, type Book, type Row, type cash } from "./model";
import { type Plan } from "./engine";
import { commercialFlow, statements, fiveDays } from "./executive";
import { followups, priorities } from "./crm";
import { agenda } from "./direction";

type Value = number | null;
type Props = {
  mode: string; book: Book; plan: Plan; periods: Row[]; ledger: ReturnType<typeof cash>;
  icons: ReactNode[]; words: Record<string,string>; fr:boolean;
  name: (s:string)=>string; open: (r:Row)=>void; partner: (id:string)=>void;
  visit:(s:string)=>void;
};

// Coordinates use original integer cents; the labels alone are localised.
export function Executive({mode,book,plan,periods,ledger,icons,words:w,fr,name,open,partner,visit}:Props) {
  const [simulate, toggle] = useState(false);
  const [one, latest] = useState(false);
  const [id, select] = useState("");
  const p = book.rows.find(r=>r.type==="profile")!;
  const currency=p.currency, language=fr?"fr-CA":"en-CA", na=fr?"N/D":"N/A";
  const number=new Intl.NumberFormat(language,{maximumFractionDigits:2});
  const price=(v:Value)=>v===null ? na : number.format(v/100);
  const moneyText=(v:Value)=>v===null ? na : price(v)+" "+currency;
  const pct=(n:Value)=>n===null ? na : (n<0 && n>-.005 ? (fr?"> −0,01":"> −0.01") : n>0 && n<.005 ? (fr?"< 0,01":"< 0.01") : number.format(n))+" %";
  const stamp=(s:string,year=false)=>new Date(day(s)).toLocaleDateString(language,{
    day:"numeric",month:"short",year:year?"numeric":undefined,timeZone:"UTC",
  });
  const nav=(key:string, label:string)=> <button onClick={()=>visit(key)}>{label} <span aria-hidden>›</span></button>;
  const panel=(title:string,sub:ReactNode, body:ReactNode,wide=false)=>
    <article className={wide?"px-wide":undefined}><h2>{title}</h2>{sub && <small>{sub}</small>}{body}</article>;
  function kpi(icon:number,title:string,value:string,hint?:string,alert=false) {
    return <div data-alert={alert}><i>{icons[icon]}</i><div><small>{title}</small><strong>{value}</strong>{hint && <small>{hint}</small>}</div></div>;
  }
  const legend=(a:string,b?:string,c?:string)=><div className="px-key">
    <span>{a}</span>{b && <span>{b}</span>}{c && <span>{c}</span>}
  </div>;
  function line(labels:string[], values:number[], floor:Value=null, trial?:number[]) {
    const all=[0,...values,...(trial||[]),floor??0], low=Math.min(...all), high=Math.max(...all);
    const amountWidth = Math.max(...all.map(n=>price(n).length));
    const min = Math.max(amountWidth, ...labels.map(l=>l.length));
    const x=(i:number)=>values.length===1?50:100*i/(values.length-1);
    const y=(n:number)=>high===low?50:85-70*(n-low)/(high-low);
    const points=(v:number[])=>v.map((n,i)=>x(i)+","+y(n)).join(" ");
    return <div className="px-scroll"><div className="px-line" style={{minWidth:(values.length-1)*(min+1)+"ch",marginInline:min>7?(min/2+1)+"ch":undefined}}>
      <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none">
        {floor===null && values.length>1 && <polygon points={"0,"+y(0)+" "+points(values)+" 100,"+y(0)} />}
        <path className="px-zero" d={"M0 "+y(0)+" H100"}/>
        {floor!==null && <path className="px-floor" d={"M0 "+y(floor)+" H100"}/>}
        <polyline points={points(values)} />
        {trial && <polyline className="px-trial" points={points(trial)}/>}
      </svg>
      {values.map((v,i)=><div key={i} style={{left:x(i)+"%"}}>
        <b style={{top:y(v)+"%"}}><span>{price(v)}</span></b>
        <small>{labels[i]}</small>
        {trial && <em>{price(trial[i])}</em>}
      </div>)}
    </div></div>;
  }
  // Each range has an explicit start and end (including negative operating income).
  function columns(items:{label:string; bars:[number,Value][]}[], invoice=false) {
    const all=items.flatMap(c=>c.bars.flatMap(([a,b])=>[a,b??0]));
    const low=Math.min(0,...all), range=Math.max(0,...all)-low || 1;
    const y=(v:number)=>100*(v-low)/range+"%";
    const digits=Math.max(...items.flatMap(c=>c.bars.map(([a,b])=>price(b===null?null:b-a).length)));
    return <div className="px-scroll"><div className="px-plot" data-invoice={invoice} style={{
      minWidth:items.length*(digits+1)+"ch",
      marginTop:digits>7?(digits+2)+"ch":undefined,
    }}>
      <i style={{bottom:y(0)}}/>
      {items.map(({label,bars},i)=><div key={i}>
        {bars.map(([a,b],j)=><div key={j} data-fall={b!==null && b<a}>
          {b!==null && <i style={{bottom:y(Math.min(a,b)),height:100*Math.abs(b-a)/range+"%"}}/>}
          <b style={{bottom:y(b===null?0:Math.max(a,b))}}>{price(b===null?null:b-a)}</b>
        </div>)}
        <small>{label}</small>
      </div>)}
    </div></div>;
  }
  function bars(labels:string[],values:Value[],percent=false){
    const max=Math.max(1,...values.map(v=>v??0));
    const sum=values.reduce<number>((s,x)=>s+(x??0),0);
    return <div className="px-bars">{labels.map((label,i)=>{
      const n=values[i];
      return <div key={label}><span>{label}</span><div><i style={{width:100*(n??0)/(percent&&sum?sum:max)+"%"}}/></div>
        <b>{price(n)}{percent && n!==null && sum>0 && " · "+pct(100*n/sum)}</b></div>;
    })}</div>;
  }
  const financial=statements(one ? periods.slice(0,1):periods);
  const {recent,revenue,cost,expenses,gross,operating,rate}=financial;
  const span=recent.length?stamp(recent[0].from,true)+" → "+stamp(recent.at(-1)!.to,true):na;
  const periodLabel = (r:Row)=>stamp(r.to,recent[0].from.slice(0,4)!==recent.at(-1)!.to.slice(0,4));
  const finance = mode==="11";
  const selling = mode==="03";
  const queue=followups(book.rows);
  const {open:potential,won,outstanding,stages,sales,foreign,hasDeals}=commercialFlow(book,currency);
  function performance() {
    return <>
      <div className="px-kpi">
        {kpi(1,w.revenue,moneyText(revenue))}{kpi(10,w.cost,moneyText(cost))}
        {kpi(11,w.gross,moneyText(gross))}{kpi(7,w.grossRate,pct(rate))}
      </div>
      {recent.length ? <>
        {panel(w.costChart,w.series+" · "+currency,<>
          {columns(recent.map(r=>({label:periodLabel(r),bars:[[0,money(r.revenue)],[0,money(r.cost)]]})))}
          {legend(w.revenue,w.cost)}
        </>,true)}
        {panel(w.bridge,currency,operating===null?<p>{w.noProfit}</p>:columns([
          {label:w.revenue,bars:[[0,revenue]]},{label:w.cost,bars:[[revenue!,gross]]},
          {label:w.gross,bars:[[0,gross]]},{label:w.expenses,bars:[[gross!,operating]]},
          {label:w.operating,bars:[[0,operating]]},
        ]))}
        {panel(w.breakdown,currency,<>
          {cost===null||expenses===null?<p>{w.noProfit}</p>:bars([w.cost,w.expenses],[cost,expenses],true)}
          <p className="px-note">{w.operating} · {moneyText(operating)}</p>
          <details><summary>{w.book}</summary>
            {recent.map(r=><button key={r.id} onClick={()=>open(r)}>{stamp(r.to,true)} · {r.source} · {w[r.status]||na} ↗</button>)}
          </details>
        </>)}
      </>:<p>{w.noPeriod}</p>}
      <div className="px-all">{nav("period",w.input)}</div>
    </>;
  }

  function commercial(){
    const documented=sales.filter(r=>r.invoice);
    const order=documented.find(r=>r.id===id) || documented[0];
    const offer=order && book.rows.find(r=>r.type==="deal" && r.id===order.offer);
    const balance=order?fulfil(order).balance:null;
    const date=order?.settle || order?.due || "";
    const payable=order && order.due && date>=p.openingDate && date<=p.through && balance!==null && balance>0;
    const dates=fiveDays(p,ledger)?.dates;
    return <>
      <div className="px-kpi">
        {kpi(12,w.open,moneyText(potential))}{kpi(8,w.won,moneyText(won))}
        {kpi(2,w.owed,moneyText(outstanding))}
      </div>
      {panel(w.stage,foreign?w.only:w.open+" · "+moneyText(potential),<>
        {!hasDeals ? <p>{w.noSales}</p>:bars([w.stageLead,w.stageQuote,w.stageTalk],stages)}
        <p className="px-note">{w.won} · {moneyText(won)} · {w.salesNote}</p>
      </>)}
      {panel(w.todo,w.appointment+" "+stamp(plan.date,true),<div className="px-tasks">
        {!queue.length && <p>{w.noFollow}</p>}
        {queue.slice(0,3).map(({item,date,why})=>{
          const client=book.rows.find(r=>r.id===(item.partner||item.id))!;
          return <div key={item.id+why}><i>{icons[4]}</i><div><b>{client.name}</b>
            <small>{why==="crmFuture"?w[why]:name(item.action||"")||w[why]} · {stamp(date,true)}</small></div>
            <button onClick={()=>partner(client.id)}>{w.folder} ›</button></div>;
        })}
      </div>)}
      {order ? <>
        {panel(w.chain,<select aria-label={w.ordered} value={order.id} onChange={e=>select(e.target.value)}>
          {documented.map(r=><option key={r.id} value={r.id}>{book.rows.find(x=>x.id===r.partner)?.name} · {r.invoice}</option>)}
        </select>,<>
          {columns([w.deal,w.ordered,w.paid,w.balance].map((label,i)=>({label,bars:[[0,
            [offer && offer.currency===currency?money(offer.amount):null,money(order.amount),money(order.paid),balance][i]]]})))}
          {!!money(order.paid) && <small>{w.openingHint}</small>}
        </>)}
        {panel(w.expected,order.invoice+" · "+currency,<>
          {payable?<>{dates?.includes(date) ?
            columns(dates.map(d=>({label:stamp(d),bars:[[0,d===date?balance:0]]})),true)
            : <strong>{moneyText(balance)}</strong>}
            <small>{stamp(date,true)} · {w.conditional}</small></>:<p>{balance===0?moneyText(0):w.noDate}</p>}
          <button onClick={()=>open(order)}>{w.view} ›</button>
        </>)}
      </>:<p>{w.noOrder}</p>}
    </>;
  }
  function office(){
    const g=plan.goals[0], jobs=plan.jobs.filter(j=>j.status!=="cancelled");
    const next=agenda(plan).filter(x=>x.group<=2).slice(0,2);
    const show=(n:Value)=>n===null || !g?na:price(n)+" "+g.unit;
    const gapToTarget=g && g.target!==null && g.actual!==null ? g.target-g.actual : null;
    const comparison=gapToTarget===null ? w.target :
      gapToTarget===0 ? w.met : (gapToTarget<0 ? w.above : w.gap);
    const short=fiveDays(p,ledger);
    const {preview,tasks}=priorities(book,plan,queue,ledger,!!short);
    const receipt=tasks.find(x=>x.rank===0)?.item;
    const trial=receipt && preview && short && short.dates.includes(preview.day) && fiveDays(p,preview.trial);
    const enabled=trial && simulate;
    const first=short?.dates[0], end=short?.dates.at(-1);
    const gap=short?.gap;
    let total=0;
    return <>
      <div className="px-kpi">
        {kpi(1,g?name(g.indicator)||w.posted:w.posted,show(g?.actual??null),g?.measured?stamp(g.measured,true):na)}
        {kpi(7,w.target,show(g?.target??null),g?stamp(g.horizon,true):na)}
        {kpi(10,w.grossRate,pct(rate),span)}
        {kpi(13,w.lowest,moneyText(short?.min??null),first && end?stamp(first)+" → "+stamp(end):na,!!gap || (short?.min??0)<0)}
      </div>
      {panel(w.trend,span+" · "+currency,<>
        {revenue!==null ? line(recent.map(periodLabel),recent.map(r=>total+=money(r.revenue)!)) : <p>{recent.length?w.noSeries:w.noPeriod}</p>}
        <div className="px-links"><b>{w.revenue} · {moneyText(revenue)}</b>{nav("11",w.accounts)}</div>
      </>)}
      {panel(w.actions,w.appointment+" "+stamp(plan.date,true),<div className="px-tasks">
        <div data-risk={!!gap}><i>{icons[2]}</i><div>
          <b>{short?w.short+" · "+moneyText(short.gap):w.cashPlan}</b>
          <small>{trial && receipt?w.advance+" "+moneyText(fulfil(receipt).balance)+" · "+stamp(preview!.day):w.cash}</small>
          {enabled && <small><b>{w.whatIf} · {w.lowest} {moneyText(trial.min)}</b></small>}
        </div>{trial?<button aria-pressed={!!enabled} onClick={()=>toggle(!simulate)}>{enabled?w.reset:w.trial} ›</button>:nav("02",w.view)}</div>
        <div><i>{icons[7]}</i><div><b>{g?name(g.title):w.noGoal}</b>
          {g && <small>{comparison} · {show(gapToTarget===null?null:Math.abs(gapToTarget))}</small>}</div>
          {nav("06",g?w.goal:w.create)}</div>
        <div><i>{icons[12]}</i><div><b>{w.open}</b><small>{moneyText(potential)} · {foreign?w.only:w.salesNote}</small></div>{nav("03","CRM")}</div>
      </div>)}
      {panel(w.cash,short && first && end?w.complete+" · "+stamp(first)+" → "+stamp(end,true)+" · "+currency:na,short ? <>
        {line([w.opening,...short.dates.map(d=>fr?d.slice(-2)+"/"+d.slice(5,7):d.slice(5,7)+"/"+d.slice(-2))],short.values,ledger.threshold,enabled?trial.values:undefined)}
        {legend(w.plan,ledger.threshold!==null?w.floor+" "+price(ledger.threshold):undefined,enabled?w.whatIf:undefined)}
        {enabled && <p role="status" className="px-note">{w.lowest} · {moneyText(trial.min)} · {w.short} · {moneyText(trial.gap)}
          <small>{w.trialNote} {w.noMove}</small></p>}
        <div className="px-links"><b>{w.close} · {moneyText(short.values.at(-1)!)}</b>{nav("02",w.cashDetail)}</div>
      </> : <><p>{w.noCash}</p>{nav("02",w.cashPlan)}</>)}
      {panel(w.work,w.done,<div className="px-jobs">
        {plan.goals.map(goal=>{
          const group=jobs.filter(j=>j.goal===goal.id), n=group.filter(j=>j.status==="done").length;
          return <div key={goal.id}><b>{name(goal.title)}</b>
            {!!group.length && <progress aria-label={name(goal.title)} value={n} max={group.length}/>}
            <b>{group.length?n+" / "+group.length:na}</b></div>;
        })}
        {next.length ? <ul>{next.map(({job})=>
          <li key={job.id}><b>{name(job.title)}</b><small>{plan.people.find(x=>x.id===job.person)?.alias||w.unassigned} · {stamp(job.end,true)}</small></li>)}</ul> : <p>{w.noJobs}</p>}
        {nav("06",w.mission)}
      </div>)}
    </>;
  }
  return <section className="px" data-view={mode} aria-label={finance?w.accounts:selling?w.sales:w.home}>
    <div className="px-tabs">
      {["01","11","03"].map((key,i)=><button key={key} aria-pressed={mode===key} onClick={()=>visit(key)}>
        {icons[[0,1,6][i]]}{[w.home,w.accounts,"CRM"][i]}</button>)}
      {finance && !!recent.length && <select aria-label={w.periods} value={+one} onChange={e=>latest(!!+e.target.value)}>
        <option value="0">{w.periods} · {stamp(periods[Math.min(3,statements(periods).recent.length-1)].from,true)} → {stamp(periods[0].to,true)}</option>
        <option value="1">{w.latest} · {stamp(periods[0].to,true)}</option>
      </select>}
      <b>{currency}</b>
    </div>
    {finance?performance():selling?commercial():office()}
  </section>;
}
