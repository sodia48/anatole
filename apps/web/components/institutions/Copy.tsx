"use client";
import {createContext,useContext,useMemo,type ReactNode} from "react";
import type {labels} from "./labels";

type Labels=typeof labels;
const Copy=createContext<Labels>({} as Labels);

export function InstitutionCopy({children,strings}:{children:ReactNode;strings:Labels}){
  return <Copy.Provider value={strings}>{children}</Copy.Provider>;
}
export function useCopy(language:"fr"|"en"){
  const strings=useContext(Copy);
  return useMemo(()=>Object.fromEntries(Object.entries(strings).map(([key,value])=>
    [key,value.split("|")[language==="fr"?0:1]])) as Labels,[strings,language]);
}

import {usePreferences} from "@/components/providers/PreferencesProvider";
import {amount} from "./Amount";

export function HistoryLabel({fr,en}:{fr:string;en:string}){
  return usePreferences().preferences.language==="fr"?fr:en;
}
export function HistoryNumber({value,unit}:{value:number;unit?:string}){
  return amount(value,usePreferences().preferences.language,unit);
}
