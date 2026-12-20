// Keep a listing (including its exchange), never just the part before the dot.
export const key = "anatole:research:v1";
export function listing(input: string | null | undefined) {
  const s = typeof input==="string" ? input.trim().toUpperCase() : "";
  if (!/^(?:(?:US:|INTL:)?[A-Z0-9][A-Z0-9.-]{0,18}|\^[A-Z0-9]{1,12}|[A-Z0-9]{1,9}=[FX])$/.test(s)) return "";
  return /:|^\.|^\^|=|\.(TO|NE|V|CN)$/.test(s) ? s : s.replaceAll(".", "-") + ".TO";
}
// API responses name the provider listing, requests may include an explicit routing prefix.
export function sameListing(request: string, returned: string) {
  const clean = (s: string) => s.toUpperCase().replace(/^(US|INTL):/, "");
  if (/^(US|INTL):/i.test(request)) return clean(request) === clean(returned);
  return listing(request) === listing(returned);
}
export function short(s: string) {return s.replace(/\.TO$/, "")}
export function canadian(s: string) {return /^[A-Z0-9-]+\.(TO|V|NE|CN)$/.test(s)}
export function period(input?: string | null) {return input && /^(1mo|3mo|6mo|ytd|1y|3y|5y|10y|max)$/.test(input) ? input : ""}
export function contextQuery(s: string | undefined) {
  const code = listing(s);
  return canadian(code) ? short(code) : code.replace(/^(US|INTL):/,"");
}
export type Research = {symbol:string; locked?:boolean; name?:string; sector?:string; industry?:string; exchange?:string; currency?:string; period?:string; peers?:string; benchmark?:string};
export function previousResearch():Research {
  try {
    const r=JSON.parse(sessionStorage.getItem(key) || "null");
    if (r && listing(r.symbol)) return {...r,symbol:listing(r.symbol)};
  } catch { /* Private browsing or expired entry. */ }
  return {symbol:""};
}
export function selectResearch(detail:Partial<Research>) {
  window.dispatchEvent(new CustomEvent("anatole:research",{detail}));
}
