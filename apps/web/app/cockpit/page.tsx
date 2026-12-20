import { Explore } from "@/components/EconomicLab";
import { CockpitClient } from "@/components/cockpit/CockpitClient";

export const dynamic = "force-dynamic";

export default function CockpitPage() {
  return <><Explore links={[]} markets="overview" /><CockpitClient /></>;
}
