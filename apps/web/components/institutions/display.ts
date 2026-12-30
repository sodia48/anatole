export function display(raw:number|string|null|undefined, locale:string, unit="", signed=false, compact=true) {
  if (raw == null || raw === "" || !Number.isFinite(Number(raw))) return null;
  const fr=locale.startsWith("fr"), n=Math.abs(Number(raw));
  const sign=Number(raw)<0?"−":signed&&n?"+":"";
  const number=(v:number,d:number)=>v.toLocaleString(fr?"fr-CA":"en-CA",{maximumFractionDigits:d});
  let i=0;
  while(compact && unit!=="%" && i<4 && Math.round(n/1000**i*100)>=100000) i++;
  const suffix=(fr?[""," k"," M"," G"," T"]:["","K","M","B","T"])[i];
  const money=unit==="USD"||unit==="CAD";
  const amount=(v:string)=>sign+(!fr&&money?unit.slice(0,2)+"$":"")+v+(fr&&money?"$ "+(unit==="CAD"?"CA":"US"):money||!unit?"":" "+unit);
  const scaled=n/1000**i;
  // N-PORT quantities arrive as decimal strings. Only the compact display
  // may round them to a JavaScript number.
  const parts=typeof raw==="string" && /^-?\d+(\.\d+)?$/.test(raw)
    ? raw.replace(/^-/,"").split(".") : null;
  const fraction=parts?.[1]?.replace(/0+$/,"");
  const exact=parts ? BigInt(parts[0]).toLocaleString(fr?"fr-CA":"en-CA")+
    (fraction?(fr?",":".")+fraction:"") : number(n,20);
  return [amount((scaled>0&&scaled<0.005?"<"+number(0.01,2):number(scaled,2))+suffix),amount(exact)];
}

export function changeTone(value:number|null|undefined) {
  if (!Number.isFinite(value) || !value) return;
  return value > 0 ? "positive" : "negative";
}
