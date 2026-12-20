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
