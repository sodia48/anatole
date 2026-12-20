"use client";

import { useMemo, useSyncExternalStore } from "react";
import { useAccount } from "@/components/providers/AccountProvider";
import { selectResearch } from "@/lib/research";
import { cockpitKey, WORKSPACE_SYNC_EVENT, type CockpitPreferences } from "@/lib/workspace-sync";

function subscribe(refresh: () => void) {
  const events = ["storage", "anatole:layout", WORKSPACE_SYNC_EVENT];
  for (const event of events) window.addEventListener(event, refresh);
  return () => { for (const event of events) window.removeEventListener(event, refresh); };
}
function read(key: string) {
  try { return localStorage.getItem(key); }
  catch { return null; }
}
function parse(raw: string | null): CockpitPreferences {
  if (raw) {
    try {
      const prefs = JSON.parse(raw);
      if (prefs?.layouts && prefs.notes && Number.isInteger(prefs.active)) return prefs;
    } catch { /* A malformed browser copy must not block access to the market. */ }
  }
  return {active: 0, layouts: {}, notes: {}, updated: 0};
}
export function useCockpit() {
  const { user, hydrated } = useAccount();
  const key = cockpitKey(user?.id);
  const raw = useSyncExternalStore(subscribe, () => hydrated ? read(key) : null, () => null);
  const settings = useMemo(() => parse(raw), [raw]);
  function save(patch: Partial<CockpitPreferences>) {
    const data = { ...parse(read(key)), ...patch, updated: Date.now() };
    try {
      localStorage.setItem(key, JSON.stringify(data));
      window.dispatchEvent(new Event("anatole:layout"));
    } catch {
      window.alert(document.documentElement.dataset.language === "en" ? "Browser storage unavailable." : "Stockage du navigateur indisponible.");
    }
  }
  return { settings, save, hydrated, key };
}

export function research(symbol: string, name?:string, sector?:string) {
  selectResearch({symbol,name,sector});
}
