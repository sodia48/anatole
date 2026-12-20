import { Explore } from "@/components/EconomicLab";
import { InstitutionsClient } from "@/components/institutions/InstitutionsClient";

import { contextQuery } from "@/lib/research";

export default async function InstitutionsPage({searchParams}:{searchParams:Promise<{security?:string}>}) {
  const initial = contextQuery((await searchParams).security);
  return <><Explore links={[]} markets="network" /><InstitutionsClient key={initial} initialSecurity={initial} /></>;
}
