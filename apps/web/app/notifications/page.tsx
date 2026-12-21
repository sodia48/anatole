import { PageCopy } from "@/components/workspace/PageCopy";
import { discoveryCopy } from "@/components/workspace/discovery-copy";
import { NotificationsClient } from "@/components/notifications/NotificationsClient";

export default function NotificationsPage() {
  return (
    <PageCopy value={{ NotificationsClient: discoveryCopy.NotificationsClient }}>
      <NotificationsClient />
    </PageCopy>
  );
}
