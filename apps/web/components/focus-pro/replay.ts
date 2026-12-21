import type { Candle } from "@/lib/types";
import type { History } from "./chart/native";
type Session = Candle & { split?:number };

export type Order = { at: number; units: number };
type Drawdown = { peak: number; trough: number; recovery?: number; depth: number };
export const day = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0,10);

// Work exclusively on observed, completed sessions. No forward-filled OHLC.
export function sessions(feed: Pick<History,"points"|"events">, today: string):Session[] {
  const valid = feed.points.filter(c => Number.isFinite(c.time) && c.time > 0 && c.time < 1e10 &&
    [c.open,c.high,c.low,c.close].every(n => Number.isFinite(n) && n > 0) &&
    c.high >= Math.max(c.open,c.close) && c.low <= Math.min(c.open,c.close) && day(c.time) < today);
  const rows=Array.from(new Map(valid.map(c => [day(c.time), c])).values()).sort((a,b)=>a.time-b.time);
  // Yahoo OHLC is split-adjusted. Restore the share units known on each day.
  const splits=feed.events.filter(e=>e.kind==="split" && e.value>0 && Number.isFinite(e.value)
    && e.time>0 && e.time<1e10 && day(e.time)<=today);
  // Today’s candle is still open, but today's effective split already adjusted prior OHLC.
  let factor=splits.reduce((n,e)=>day(e.time)===today?n*e.value:n,1);
  return rows.reverse().map((c,i)=>{
    const previous=rows[i+1];
    const split=splits.filter(e=>day(e.time)<=day(c.time) && (!previous||day(e.time)>day(previous.time)))
      .reduce((s,e)=>s*e.value,1);
    const bar={time:c.time,open:c.open*factor,close:c.close*factor,low:c.low*factor,high:c.high*factor,
      volume:c.volume===null?NaN:c.volume/factor,split};
    factor*=split;
    return bar;
  }).reverse();
}

// A decision at a close can be filled only at the following observed open.
// Fees on entry are included in weighted average cost. No shorting or margin.
export function simulate(bars: Session[], index: Map<string,number>, decisions: Order[], initial: number, fee: number) {
  let cash=initial, held=0, cost=0, value=initial, peak=initial, peakTime=bars[0].time;
  const trades: {time:number; units:number; price:number; profit:number|null; filled:boolean}[]=[];
  const dips: Drawdown[]=[];
  const changes:number[]=[];
  let dip: Drawdown | undefined;
  const orders=new Map(decisions.map(d=>[d.at,d.units]));
  for(const [i,bar] of bars.entries()) {
    const ratio=bar.split??1;
    held*=ratio;
    cost/=ratio;
    const order=i && orders.get(bars[i-1].time);
    if(order && Number.isFinite(order)){
      const units=order*ratio;
      const next=cash-units*bar.open-fee;
      const filled=held+units>=0 && next>=0;
      const profit=filled && units<0 ? -units*(bar.open-cost)-fee : null;
      trades.push({time:bar.time,units,price:bar.open,profit,filled});
      if(filled){
        if(units>0)cost=(held*cost+units*bar.open+fee)/(held+units);
        cash=next;
        held+=units;
      }
    }
    const previous=value;
    value=cash+held*bar.close;
    if(i && previous>0)changes.push(value/previous-1);
    if(value>=peak){
      if(dip)dip.recovery=bar.time;
      dip=undefined;
      peak=value;
      peakTime=bar.time;
    }else{
      if(!dip){
        dip={peak:peakTime,trough:bar.time,depth:0};
        dips.push(dip);
      }
      const depth=value/peak-1;
      if(depth<dip.depth){dip.trough=bar.time;dip.depth=depth;}
    }
  }
  const mean=(a:number[])=>a.length?a.reduce((s,n)=>s+n,0)/a.length:null;
  const avg=mean(changes)??0;
  const volatility=changes.length>1 ? Math.sqrt(changes.reduce((s,n)=>s+(n-avg)**2,0)*252/(changes.length-1)) : null;
  const profits=trades.flatMap(t=>t.profit===null?[]:[t.profit]);
  const wins=profits.filter(n=>n>0);
  const count=trades.filter(t=>t.filled).length;
  const start=day(bars[0].time), end=day(bars[bars.length-1].time);
  const years=(Date.parse(end)-Date.parse(start))/86400000/365.25;
  const a=index.get(start),b=index.get(end);
  return {start,end,initial,value,cash,held,count,fees:count*fee,total:value/initial-1,
    annual:years>=1?(value/initial)**(1/years)-1:null,volatility,
    benchmark:start!==end && a && b ? b/a-1:null, hit:profits.length?wins.length/profits.length:null,
    gain:mean(wins),loss:mean(profits.filter(n=>n<0)),worst:Math.min(0,...dips.map(d=>d.depth)),trades,dips};
}
