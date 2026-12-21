"use client";

import { createContext, useContext, useMemo } from "react";
import type { discoveryCopy } from "./discovery-copy";
import type { marketCopy } from "./market-copy";
import type { compareCopy } from "./compare-copy";
import type { terminalCopy } from "./terminal-copy";
import type { holdingsCopy } from "./holdings-copy";
import type { settingsCopy } from "./settings-copy";
import type { shoppingCopy } from "./shopping-copy";

type Sections = typeof discoveryCopy & typeof marketCopy & typeof compareCopy & typeof terminalCopy & typeof holdingsCopy & typeof settingsCopy & typeof shoppingCopy;
const Context = createContext<Partial<Sections>>({});
export const PageCopy = Context.Provider;

export function usePageCopy<K extends keyof Sections>(section: K, language: "fr" | "en") {
  const labels = useContext(Context)[section];
  return useMemo(() => {
    if (!labels) throw new Error("Missing page translations for " + section);
    return Object.fromEntries(Object.entries(labels).map(([key, pair]) => [key, pair[language === "fr" ? 0 : 1]])) as Record<keyof Sections[K], string>;
  }, [labels, language, section]);
}
