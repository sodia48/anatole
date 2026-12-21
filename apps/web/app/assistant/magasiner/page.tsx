import { PageCopy } from "@/components/workspace/PageCopy";
import { shoppingCopy } from "@/components/workspace/shopping-copy";
import { ShoppingClient } from "@/components/workspace/ShoppingClient";

export default function ShoppingPage() {
  return <PageCopy value={shoppingCopy}><ShoppingClient /></PageCopy>;
}
