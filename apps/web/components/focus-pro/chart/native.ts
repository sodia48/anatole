import type { Candle } from "@/lib/types";
export type Action={time:number;kind:"split"|"dividend";value:number;currency?:string};
export type History={
  symbol:string;currency:string;source:string;
  points:Array<Omit<Candle,"volume">&{volume:number|null}>;
  events:Action[];
};

const cache=new Map<string,{at:number;data:History}>();
export async function nativeHistory(symbol:string,signal:AbortSignal) {
  const old=cache.get(symbol);
  if(old&&Date.now()-old.at<300000)return old.data;
  const query=new URLSearchParams({symbol,range:"5y"});
  const response=await fetch("/api/anatole/api/v1/analysis/native-history?"+query,{signal});
  if(!response.ok)throw Error();
  const data:History=await response.json();
  signal.throwIfAborted();
  if(!data.points?.length||!data.currency||data.symbol!==symbol)throw Error();
  if(cache.size>=8)cache.delete(cache.keys().next().value!);
  cache.set(symbol,{at:Date.now(),data});
  return data;
}
