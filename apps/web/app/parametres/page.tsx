import { qualityCopy } from "./quality-copy";
import { PageCopy } from "@/components/workspace/PageCopy";
import { settingsCopy } from "@/components/workspace/settings-copy";
import { Suspense } from "react";

import { SettingsHubClient } from "@/components/settings/SettingsHubClient";

export default function ParametresPage() {
  return (
    <Suspense fallback={<div className="panel" style={{ minHeight: 240 }} />}>
      <PageCopy value={settingsCopy}><SettingsHubClient qualityCopy={qualityCopy} /></PageCopy>
    </Suspense>
  );
}
