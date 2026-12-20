import { Explore } from "@/components/EconomicLab";
import { Canada360Client } from "@/components/canada/Canada360Client";

export const dynamic = "force-dynamic";

export default function CanadaPage() {
  return <><Explore markets="map" links={["finance","map","province","compare","transmission","index","monitor","shock","calendar","news","alerts"]} /><Canada360Client /></>;
}
