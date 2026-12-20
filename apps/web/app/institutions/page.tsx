import { Explore } from "@/components/EconomicLab";
import { InstitutionsClient } from "@/components/institutions/InstitutionsClient";

export default function InstitutionsPage() {
  return <><Explore links={[]} markets="network" /><InstitutionsClient /></>;
}
