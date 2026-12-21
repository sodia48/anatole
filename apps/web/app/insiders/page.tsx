import { PageCopy } from "@/components/workspace/PageCopy";
import { marketCopy } from "@/components/workspace/market-copy";
import { IpoInsidersClient } from "../../components/ipo-insiders/IpoInsidersClient";

import { contextQuery } from "@/lib/research";

export default async function InsidersPage({searchParams}:{searchParams:Promise<{security?:string}>}) {
  const security = (await searchParams).security;
  const initial = contextQuery(security);
  return <PageCopy value={marketCopy}><IpoInsidersClient key={String(security)} initialMarket={String(security).startsWith("US:")?"us":"canada"} initialTicker={initial} initialTab="insiders" /></PageCopy>;
}
