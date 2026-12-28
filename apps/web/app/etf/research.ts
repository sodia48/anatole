import "server-only";

export type Weight={name:string;weight_pct:number};
export type Field = "nav"|"mer_pct"|"management_fee_pct"|"risk"|"returns"|"nav_history"|"calendar_returns";
type Coverage = {
  status:"available"|"stale"|"not_supplied"|"rights_pending"|"unavailable"|"historical";
  as_of?:string;
  source_url?:string;
};
export type Fund={
  kind:"etf"|"mutual";code:string;name:string;currency:string;manager:string;category:string;series?:string;
  document_only?:boolean;nav_change?:number;annualized_change?:number;published_cumulative?:number;
  composition_source?:string;composition_url?:string;
  as_of?:string;source_url?:string;source_name?:string;history_source?:string;stale?:boolean;
  nav?:number;nav_date?:string;mer_pct?:number;management_fee_pct?:number;minimum?:number;
  coverage?:Partial<Record<Field,Coverage>>;
  assets?:number;assets_date?:string;distributions?:string;benchmark?:string;risk?:string;
  conditions_fr?:string;conditions_en?:string;returns?:Record<string,number>;returns_date?:string;
  calendar_returns?:Record<string,number>;sectors?:Weight[];geography?:Weight[];holdings?:Weight[];holdings_date?:string;
  siblings?:Pick<Fund,"code"|"currency"|"mer_pct"|"series">[];
  published_return?:number;price_change?:number;start?:string;end?:string;basis?:string;
};
export type Directory={
  coverage?:{series:number;dated:string;by_currency:Record<string,{
    series:number;fields:Record<Field,Record<Coverage["status"],number>>}>};
  items:Fund[];total:number;etfs:number;mutual_funds:number;series:number;categories:string[];
  managers:{name:string;series:number;etfs:number}[];selected:Fund[];stale:boolean;
};
export type Curve={
  basis:string;currency:string;dates:string[];lines:Record<string,number[]>;observations:number;
  partial?:boolean;
  references?:Record<string,{kind:"etf"|"benchmark";source_url?:string;source_name?:string}>;
};
export type Managed={name_en:string; name_fr:string; service_fee_fr:string; service_fee_en:string;
  underlying_mer_fr:string;underlying_mer_en:string;conditions_fr:string;conditions_en:string;
  source_url:string;source_url_fr:string;fees_url:string;fees_url_fr:string;verified_at:string};
export type Analysis={
  curves?:Curve[];
  fund:Fund;benchmark?:string;points:{date:string;value:number}[];
  metrics:Record<string,number|null> & {start_date?:string;end_date?:string;benchmark_start_date?:string;benchmark_end_date?:string};
  overlap?:{overlap_pct:number|null;common_count:number;partial:boolean;common:Weight[];left_coverage_pct:number;right_coverage_pct:number};
};
export type Query=Record<string,string>;
const root=process.env.ANATOLE_API_URL??process.env.NEXT_PUBLIC_API_URL??process.env.NEXT_PUBLIC_API_BASE_URL??"https://anatole-api.onrender.com";
export async function load<T>(path:string, query:Query):Promise<T|null>{
  try{
    // A stale Next response could outlive a licence. The API keeps a validated
    // snapshot and checks rights before exposing any series in that snapshot.
    const response=await fetch(root.replace(/\/$/,"")+"/api/v1/discovery/funds"+path+"?"+new URLSearchParams(query),
      {...(path==="/managed"?{next:{revalidate:120}}:{cache:"no-store" as const}),signal:AbortSignal.timeout(path?14500:4500)});
    if(response.ok)return await response.json() as T;
  }catch{ /* Keep ETF navigation available when the directory server is unavailable. */ }
  return null;
}
const labels:Record<string,[string,string]>={
  canadian_equity:["Actions canadiennes","Canadian equity"],us_equity:["Actions américaines","US equity"],
  global_equity:["Actions mondiales","Global equity"],international_equity:["Actions internationales","International equity"],
  balanced:["Équilibré","Balanced"],fixed_income:["Revenu fixe","Fixed income"],money_market:["Marché monétaire","Money market"],
  low:["Faible","Low"],low_medium:["Faible à moyen","Low to medium"],medium:["Moyen","Medium"],
  medium_high:["Moyen à élevé","Medium to high"],high:["Élevé","High"],annually:["Annuelles","Annual"],
  monthly:["Mensuelles","Monthly"],quarterly:["Trimestrielles","Quarterly"],semi_annually:["Semestrielles","Semiannual"],
};
const sectors:Record<string,string>={
  "Marché américain":"US market","Marché canadien":"Canadian market","Technologie et innovation":"Technology and innovation",
  "International et émergents":"International & emerging","Consommation et santé":"Consumer & health",
  "Finance et dividendes":"Financials & dividends","Actifs numériques et matières premières":"Digital assets & commodities",
  "Immobilier, infrastructures et services publics":"Real estate, infrastructure & utilities",
  "Obligations et liquidités":"Bonds & cash","Portefeuilles tout-en-un":"All-in-one portfolios",
  "Matériaux et métaux":"Materials & metals","Revenu amélioré et options":"Enhanced income & options","Énergie et ressources":"Energy & resources",
};
export function local(en:boolean){
  const t=(fr:string,eng:string)=>en?eng:fr, locale=t("fr-CA","en-CA"), nd=t("N/D","N/A");
  const number=(v?:number|null,unit="")=>v==null||!Number.isFinite(v)?nd:new Intl.NumberFormat(locale,{maximumFractionDigits:4}).format(v)+(unit?" "+unit:"");
  const label=(value?:string)=>value?labels[value]?.[en?1:0]??(en?sectors[value]??value:value):nd;
  return {t,locale,nd,number,label,pct:(value?:number|null)=>number(value,"%")};
}
export function pathFor(state:Query,changes:Query){
  const params=new URLSearchParams();
  for(const [k,v] of Object.entries({...state,...changes}))if(v)params.set(k,v);
  return "/etf?"+params;
}
