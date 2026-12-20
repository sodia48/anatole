import { PageCopy } from "@/components/workspace/PageCopy";
import { shoppingCopy } from "@/components/workspace/shopping-copy";
import { AdviceCopy } from "@/components/workspace/AdviceCopy";
import { adviceCopy } from "@/components/workspace/advice-copy";
import { Explore } from "@/components/EconomicLab";
import { AssistantClient } from "@/components/workspace/AssistantClient";

export default function AssistantPage() {
  return <><Explore markets="overview" links={["renewal","shopping"]} /><AdviceCopy value={adviceCopy}><PageCopy value={shoppingCopy}><AssistantClient /></PageCopy></AdviceCopy></>;
}
