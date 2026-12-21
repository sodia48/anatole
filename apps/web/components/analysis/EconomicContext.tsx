import { listing, short } from "@/lib/research";
import Link from "next/link";

// Editorial research pointers only. A head office never establishes geographic exposure.
const guides: Record<string,[string,string,string]> = {
 NA:["Siège au Québec · Crédit, habitation et taux","Head office in Québec · Credit, housing and rates","https://www.bnc.ca/content/dam/bnc/a-propos-de-nous/relations-investisseurs/assemblee-annuelle/2026/na-rapport-annuel-2025.pdf#page=253"],
 "BBD-B":["Fabrication au Québec · Aérospatiale, exportations","Québec manufacturing · Aerospace, exports","https://bombardier.com/en/media/2003921/download?attachment=#page=2"],
 CNQ:["Activités en Alberta · Pétrole, gaz et investissement","Alberta operations · Oil, gas and investment","https://www.cnrl.com/about-us/who-we-are/"],
 DOL:["Consommation et commerce de détail","Consumer spending and retail","https://www.dollarama.com/en-CA/corp/news-release?id=122749"],
 AC:["Transport aérien · Énergie et change","Air travel · Energy and FX","https://www.aircanada.com/media/aircanada-reports-third-quarter-2026-financial-results"],
 VNP:["Siège au Québec · Matériaux et semi-conducteurs","Québec headquarters · Materials and semiconductors","https://www.5nplus.com/en/about-us/overview/"],
};
export function EconomicContext({security}:{security?:string}){
 const symbol=listing(security);
 const guide=guides[short(symbol)];
 if(!guide)return null;
 return <div className="pro-panel pro-economy"><strong>{symbol} · </strong><span lang="fr-CA">{guide[0]} · Pistes de recherche, sans mesure d’exposition.</span><span lang="en-CA">{guide[1]} · Research topics, not measured exposure.</span>
 <div className="pro-row"><a href={guide[2]} target="_blank" rel="noreferrer">Source ↗</a><Link href={"/taux-obligations/marches?view=curve&security="+encodeURIComponent(symbol)}><span lang="fr-CA">Courbe du Canada</span><span lang="en-CA">Canada curve</span></Link></div></div>
}

export async function HeldBy({security,en}:{security:string;en:boolean}){
 const ticker=listing(security);
 if(!ticker)return null;
 let list:{ticker:string;date:string;source:string}[]|null=null;
 try{
  const api=process.env.ANATOLE_API_URL??process.env.NEXT_PUBLIC_API_URL??process.env.NEXT_PUBLIC_API_BASE_URL??"https://anatole-api.onrender.com";
  const response=await fetch(api.replace(/\/$/,"")+"/api/v1/analysis/containing-funds?symbol="+encodeURIComponent(ticker),{next:{revalidate:3600},signal:AbortSignal.timeout(10000)});
  if(response.ok) list=(await response.json()).funds;
 }catch{/* The directory remains usable. */}
 return <section className="pro-panel">
   <strong>{en?"Documented holdings":"Positions documentées"} · {ticker}</strong>
   <div className="pro-row">{list?.length?list.map(x=><Link key={x.ticker} href={"/etf/"+x.ticker+"?security="+encodeURIComponent(ticker)}>{x.ticker} · {x.source} · {x.date}</Link>):list?(en?"No matching documented holding.":"Aucune position documentée correspondante."):(en?"Composition unavailable":"Composition indisponible")}</div>
   <small>{en?"Dated XIU and XIC snapshots only. Absence does not imply no holding.":"Couverture limitée aux compositions datées de XIU et XIC. Une absence ne prouve pas la non-détention."}</small>
 </section>;
}
