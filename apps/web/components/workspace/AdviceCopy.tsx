"use client";

import { createContext, useContext, useMemo } from "react";
import type { adviceCopy } from "./advice-copy";

type Dictionaries = typeof adviceCopy;
const Context = createContext<Dictionaries | null>(null);
export const AdviceCopy = Context.Provider;

export function useAdviceCopy<K extends keyof Dictionaries>(section: K, language: "fr" | "en") {
  const dict = useContext(Context)?.[section];
  return useMemo(() => {
    if (!dict) throw new Error("Missing advice copy");
    return Object.fromEntries(Object.entries(dict).map(([k, pair]) => [k, pair[language === "fr" ? 0 : 1]])) as Record<keyof Dictionaries[K], string>;
  }, [dict, language]);
}
