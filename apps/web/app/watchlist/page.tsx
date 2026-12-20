import { words } from "@/components/watchlist/labels";
import { WatchlistClient } from "@/components/watchlist/WatchlistClient";

export const dynamic = "force-dynamic";

export default function WatchlistPage() {
  return <WatchlistClient copy={words} />;
}
