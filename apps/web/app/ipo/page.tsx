import { PageCopy } from "@/components/workspace/PageCopy";
import { marketCopy } from "@/components/workspace/market-copy";
import { IpoInsidersClient } from "../../components/ipo-insiders/IpoInsidersClient";

export default function IpoPage() {
  return <PageCopy value={marketCopy}><IpoInsidersClient initialTab="ipo" /></PageCopy>;
}
