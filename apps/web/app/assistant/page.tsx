import { Explore } from "@/components/EconomicLab";
import { AssistantClient } from "@/components/workspace/AssistantClient";

export default function AssistantPage() {
  return <><Explore markets="overview" links={["renewal","shopping"]} /><AssistantClient /></>;
}
