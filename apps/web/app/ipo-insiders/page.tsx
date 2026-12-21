import { PageCopy } from "@/components/workspace/PageCopy";
import { marketCopy } from "@/components/workspace/market-copy";
import { Explore } from "@/components/EconomicLab";
import { IpoInsidersClient } from "../../components/ipo-insiders/IpoInsidersClient";

export default function IpoInsidersPage() {
  return <><Explore links={[]} markets="radar" /><PageCopy value={marketCopy}><IpoInsidersClient initialTab="ipo" /></PageCopy></>;
}
