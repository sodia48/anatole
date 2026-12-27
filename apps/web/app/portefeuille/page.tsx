import { RiskContent } from "@/components/workspace/RiskContent";
import { PageCopy } from "@/components/workspace/PageCopy";
import { holdingsCopy } from "@/components/workspace/holdings-copy";
import { Explore } from "@/components/EconomicLab";
import { PortfolioClient } from "@/components/workspace/PortfolioClient";

export default function PortefeuillePage() {
  return <><Explore links={["portfolio"]} /><PageCopy value={holdingsCopy}><PortfolioClient><RiskContent /></PortfolioClient></PageCopy></>;
}
