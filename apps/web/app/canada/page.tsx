import { EconomicContext } from "@/components/analysis/EconomicContext";
import { Explore } from "@/components/EconomicLab";
import { Canada360Client } from "@/components/canada/Canada360Client";

export const dynamic = "force-dynamic";

export default async function CanadaPage({searchParams}:{searchParams:Promise<{region?:string;security?:string}>}) {
  const region=(await searchParams).region;
  const initial=typeof region==="string"&&/^(QC|AB|BC|SK|MB|ON|NS|NL|NB|PE|NT|NU|YT)$/.test(region) ? region : null;
  return <><EconomicContext security={(await searchParams).security}/><Explore markets="map" links={["finance","map","province","compare","transmission","index","monitor","shock","calendar","news","alerts"]} /><Canada360Client key={initial} initialProvince={initial} /></>;
}
