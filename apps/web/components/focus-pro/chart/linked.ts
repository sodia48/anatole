import type { IChartApi, ISeriesApi, SeriesType, Time, IRange, MouseEventParams } from "lightweight-charts";
import type { Candle } from "@/lib/types";
import type { FocusLayout, SnapMode } from "../types";

export type ChartMode = "one"|"row"|"column"|"three"|"four";
type Range = IRange<Time>;

// Pane identifiers travel with the existing account-synced layout.
// Use absolute timestamps: logical indices differ across exchange calendars.
export function paneSettings(layout: FocusLayout) {
  const [,mode,snap,from,to] = layout.panes.find(p=>p.id.startsWith("charts/"))?.id.split("/") ?? [];
  return {
    mode: (["row","column","three","four"].includes(mode)?mode:"one") as ChartMode,
    snap: (snap==="high_low"||snap==="none"?snap:"ohlc") as SnapMode,
    range: Number(from)>0 && Number(to)>Number(from)?{from:Number(from) as Time,to:Number(to) as Time}:null,
  };
}

export function savePanes(layout: FocusLayout, mode: ChartMode, snap: SnapMode, range: Range|null){
  const id=["charts",mode,snap,range?.from,range?.to].join("/");
  return [{id,height_percent:50,collapsed:false},...layout.panes.filter(p=>!p.id.startsWith("charts/"))].slice(0,6);
}

type Member = { chart:IChartApi; series:ISeriesApi<SeriesType>; bars:Map<number,Candle>; view:HTMLDivElement };

// Daily events may be stamped at midnight, while the chart uses exchange opening times.
// Use the matching period, never the preceding session for an untraded day.
export function markerTimes(bars:Candle[],frame:string){
  const key = (time:number) => frame==="1M" ? new Date(time*1000).toISOString().slice(0,7)
    : frame==="1W" ? Math.floor((time/86400+3)/7) : Math.floor(time/86400);
  const first=new Map(bars.map(c=>[key(c.time),c.time] as const).reverse());
  return (time:number)=>first.has(key(time))?Math.max(first.get(key(time))!,time):0;
}

export function createLink(initial: Range|null=null) {
  const peers=new Set<Member>();
  let range=initial, driver:Member|undefined, applying=false;
  function zoom(peer:Member,r:Range){
    const scale=peer.chart.timeScale();
    const old=scale.getVisibleRange();
    if(old?.from===r.from && old.to===r.to)return;
    // Convert timestamps on each target's own calendar. Lightweight rounds logical
    // bounds outwards. Keep them just inside each edge to avoid an extra bar
    // when the price scale changes width and recalculates bar spacing.
    const a=scale.timeToIndex(r.from), b=scale.timeToIndex(r.to);
    if(a!==null && b!==null && b>a)scale.setVisibleLogicalRange({from:a+1e-6,to:b-1e-6});
    else scale.setVisibleRange(r);
  }
  function connect(chart:IChartApi,series:ISeriesApi<SeriesType>,view:HTMLDivElement,candles:Candle[],daily:boolean) {
    const key=(time:number)=>daily?Math.floor(time/86400):time;
    const self={chart,series,view,bars:new Map(candles.map(c=>[key(c.time),c]))};
    peers.add(self);
    const take=()=>{driver=self;};
    const moved=({time,sourceEvent}:MouseEventParams<Time>)=>{
      if(applying || (!sourceEvent && self!==driver))return;
      if(sourceEvent)take();
      applying=true;
      try{
        for(const p of peers){
          const bar=typeof time==="number"?p.bars.get(key(time)):undefined;
          p.view.dataset.cursor=bar?String(bar.time):"";
          // A hidden mobile pane has no first visible price. Remember its
          // timestamp but never project a crosshair until its scale is ready.
          if(p!==self && p.view.clientWidth && p.view.clientHeight){
            if(bar && p.series.priceToCoordinate(bar.close)!==null &&
                p.chart.timeScale().timeToIndex(bar.time as Time)!==null)
              p.chart.setCrosshairPosition(bar.close,bar.time as Time,p.series);
            else p.chart.clearCrosshairPosition();
          }
        }
      }finally{applying=false;}
    };
    const changed=(r:Range|null)=>{
      if(r)view.dataset.range=[r.from,r.to].join("/");
      if(!r||driver!==self||applying||r.from===r.to)return;
      range=r;
      applying=true;
      try{
        for(const p of peers)if(p!==self)zoom(p,r);
      }finally{applying=false;}
    };
    chart.subscribeCrosshairMove(moved);
    chart.timeScale().subscribeVisibleTimeRangeChange(changed);
    if(range)zoom(self,range);
    const events=["pointerenter","pointerdown","wheel"];
    for(const name of events)view.addEventListener(name,take,{passive:true});
    return ()=>{
      for(const name of events)view.removeEventListener(name,take);
      chart.unsubscribeCrosshairMove(moved);
      chart.timeScale().unsubscribeVisibleTimeRangeChange(changed);
      peers.delete(self);
      if(driver===self)driver=undefined;
    };
  }
  return {connect,visible:()=>range};
}
export type ChartLink=ReturnType<typeof createLink>;
