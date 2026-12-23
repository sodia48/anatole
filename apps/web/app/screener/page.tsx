import { PageCopy } from "@/components/workspace/PageCopy";
import { discoveryCopy } from "@/components/workspace/discovery-copy";
import { ScreenerClient } from "@/components/discovery/ScreenerClient";

export default function ScreenerPage() {
  return (
    <PageCopy value={{ ScreenerClient: discoveryCopy.ScreenerClient }}>
      <ScreenerClient />
    </PageCopy>
  );
}
