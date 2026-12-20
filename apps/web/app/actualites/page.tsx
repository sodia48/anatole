import { Explore } from "@/components/EconomicLab";
import { NewsClient } from "@/components/discovery/NewsClient";
export default function ActualitesPage() { return <><Explore markets="news" links={["news"]} /><NewsClient /></>; }
