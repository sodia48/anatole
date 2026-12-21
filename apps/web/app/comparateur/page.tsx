import { PageCopy } from "@/components/workspace/PageCopy";
import { compareCopy } from "@/components/workspace/compare-copy";
import { ComparatorClient } from "@/components/analysis/ComparatorClient";

export default function ComparateurPage() {
  return <PageCopy value={compareCopy}><ComparatorClient /></PageCopy>;
}
