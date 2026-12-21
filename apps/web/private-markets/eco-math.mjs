// Nominal annual coupon and yield in percent. Equally spaced coupon periods.
export function priceBond({face,coupon,years,yieldPct,frequency=2,elapsed=0}){
 const r=yieldPct/100/frequency,n=years*frequency,c=face*coupon/100/frequency;
 if(!(face>0&&Number.isInteger(n)&&n>0&&n<=1200&&frequency>0&&r>-1&&elapsed>=0&&elapsed<1&&coupon>=0))throw RangeError();
 let dirty=0,first=0,second=0;
 for(let i=1;i<=n;i++){
  const p=i-elapsed,pv=(c+(i===n?face:0))/(1+r)**p;
  dirty+=pv;first+=pv*p;second+=pv*p*(p+1)
 }
 const accrued=elapsed*c,clean=dirty-accrued,mac=first/dirty/frequency,modified=mac/(1+r);
 return {dirty,clean,accrued,mac,modified,convexity:second/dirty/((1+r)*frequency)**2,dv01:dirty*modified/10000,current:clean>0?face*coupon/clean:null}
}
export function solveYield(params,clean){
 let a=-50,b=500;
 const f=yieldPct=>priceBond({...params,yieldPct}).clean;
 if(f(a)<clean||f(b)>clean)return null;
 for(let i=0;i<64;i++){
  const m=(a+b)/2;
  if(f(m)>clean)a=m;else b=m
 }
 return (a+b)/2
}
// Canadian nominal rate, compounded semi-annually by default. Ordinary payments in arrears.
export function mortgage(balance,rate,years,freq,term,compounds=2){
 if(!(balance>0&&years>=term&&term>0&&freq>0&&compounds>0&&rate>=0))throw RangeError();
 const r=Math.expm1(Math.log1p(rate/100/compounds)*compounds/freq);
 const payment=r?balance*r/-Math.expm1(-years*freq*Math.log1p(r)):balance/(years*freq);
 let remaining=balance,interest=0;
 for(let i=0;i<freq*term;i++){interest+=remaining*r;remaining+=remaining*r-payment}
 return {payment,annual:payment*freq,interest,remaining:Math.max(0,remaining)}
}
// Par bonds only. Interest swept at a separate reinvestment rate. At maturity,
// principal is returned or rolled into successive one-year par bonds.
export function ladder({capital,frequency,years,roll,renew,sweep,reinvest,rungs}){
 const total=rungs.reduce((s,r)=>s+r.weight,0);
 if(!rungs.length||!(total>0&&capital>0&&years>0)||rungs.some(r=>!(r.weight>0&&r.year>=1&&r.year<=years&&r.rate>=0)))throw RangeError();
 const sums=rungs.map(r=>capital*r.weight/total);
 let reserve=0,acc=0;
 return Array.from({length:frequency*years},(_,j)=>{
  const k=j+1,year=k/frequency;
  let coupon=0,principal=0,rolled=0;
  rungs.forEach((r,i)=>{
   if(year>r.year&&!roll)return;
   coupon+=sums[i]*(year>r.year?renew:r.rate)/100/frequency;
   if(year>=r.year&&Number.isInteger(year)){
    if(roll&&year<years)rolled+=sums[i];else principal+=sums[i]
   }
  });
  const gain=reserve*sweep/100/frequency;
  reserve+=reinvest?gain+coupon:0;
  acc+=principal+(reinvest?0:coupon);
  return {month:k*12/frequency,coupon,principal,rolled,gain,reserve,received:acc}
 })
}
export function due(start,months){
 const day=new Date(start+'T00:00:00Z'),n=day.getUTCDate();
 day.setUTCDate(1);day.setUTCMonth(day.getUTCMonth()+months+1);day.setUTCDate(0);
 if(day.getUTCDate()>n)day.setUTCDate(n);
 return day.toISOString().slice(0,10)
}
export const scenarios={
 moderate:[-1,-.5,-2,-.5,1,-2,2,0,0],
 severe:[-2,-1,-5,-1,3,-6,5,-.5,.5],
 persistent:[1,.75,-.5,2,.5,1,2,0,1],
 cuts:[-1.5,-1,0,0,0,0,0,0,-1],
 hikes:[1.5,1,0,0,0,0,0,0,1],
 soft:[-.25,-.25,.5,-.25,0,.5,0,0,-.25],
 custom:Array(9).fill(0)
};
export function shock(base,moves){
 return base.map((n,i)=>!Number.isFinite(n)||!Number.isFinite(moves[i])?null:i===5||i===6?n*(1+moves[i]/100):n+moves[i])
}
