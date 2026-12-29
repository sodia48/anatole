"use client";
import { useEffect, useRef } from "react";
import { useAccount } from "@/components/providers/AccountProvider";

export function MarketsPanel({view,id}: {view: string; id?: string}) {
  const { user } = useAccount();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    host.dataset.account = user?.id ?? "";
    host.dataset.ready = "";
  }, [user?.id]);
  return <div ref={ref} data-pm="" data-view={view} data-id={id ?? ""}>
    <p role="status">Marchés privés · Private Markets…</p>
  </div>;
}

// Next can restore an earlier RSC payload from navigation history despite no-store.
// The same two listeners persist across soft navigations, without storing any facts.
function revisitArchive(event: PopStateEvent | PageTransitionEvent) {
  if ((location.pathname !== "/marches-prives/archives" &&
       location.pathname !== "/marches-prives/evenements-juridiques") ||
      ("persisted" in event && !event.persisted)) return;
  document.documentElement.dataset.archivePending = "1";
  location.reload();
}

export function ArchiveHistory() {
  useEffect(() => {
    window.addEventListener("pageshow", revisitArchive);
    window.addEventListener("popstate", revisitArchive);
  }, []);
  return null;
}
