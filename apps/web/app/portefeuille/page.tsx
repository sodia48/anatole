import { Explore } from "@/components/EconomicLab";
import { PortfolioClient } from "@/components/workspace/PortfolioClient";

export default function PortefeuillePage() {
  return <><Explore links={["portfolio"]} /><PortfolioClient /></>;
}
