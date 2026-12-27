import { Explore } from "@/components/EconomicLab";
import { InstitutionsClient } from "@/components/institutions/InstitutionsClient";



export default async function InstitutionsPage({searchParams}:{searchParams:Promise<{security?:string}>}) {
  const {security} = await searchParams;
  const initial = typeof security === "string" && security.length <= 80 ? security.trim() : "";
  return <><Explore links={[]} markets="network" /><InstitutionsClient key={initial} initialSecurity={initial} /></>;
}
