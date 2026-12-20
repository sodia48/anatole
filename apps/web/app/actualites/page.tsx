import { Explore } from "@/components/EconomicLab";
import { Suspense } from "react";
import { NewsClient, SecurityNews } from "@/components/discovery/NewsClient";
export default function ActualitesPage() {
  return <><Explore markets="news" links={["news"]} /><Suspense fallback={null}><SecurityNews /></Suspense><NewsClient /></>;
}
