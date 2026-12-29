import { PsychologyClient } from "@/components/discovery/PsychologyClient";
import { PageCopy } from "@/components/workspace/PageCopy";
import { discoveryCopy } from "@/components/workspace/discovery-copy";

export default function PsychologiePage() {
  return <PageCopy value={{ PsychologyClient: discoveryCopy.PsychologyClient }}><PsychologyClient /></PageCopy>;
}
