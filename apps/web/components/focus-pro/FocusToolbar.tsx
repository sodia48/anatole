"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { pick, type AnatoleLanguage } from "@/lib/i18n";

import type { FocusChartType, FocusTimeframe } from "./types";
import { TIMEFRAMES } from "./types";
import { FocusGlyph } from "./FocusGlyph";
import "./FocusPro.css";

const CHART_TYPES: Array<{
  id: FocusChartType;
  label: readonly [string, string];
}> = [
  { id: "candles", label: ["Bougies", "Candles"] },
  { id: "bars", label: ["Barres", "Bars"] },
  { id: "line", label: ["Ligne", "Line"] },
  { id: "area", label: ["Aire", "Area"] },
  { id: "heikin_ashi", label: ["Heikin Ashi", "Heikin Ashi"] },
];

export function FocusToolbar({
  ticker,
  timeframe,
  chartType,
  language,
  onTimeframe,
  onChartType,
  onToggleIndicators,
  onToggleCompare,
  onCreateAlert,
  onToggleLayouts,
  onToggleStrategy,
  onTogglePaper,
  onSaveLayout,
}: {
  ticker: string;
  timeframe: FocusTimeframe;
  chartType: FocusChartType;
  language: AnatoleLanguage;
  onTimeframe: (value: FocusTimeframe) => void;
  onChartType: (value: FocusChartType) => void;
  onToggleIndicators: () => void;
  onToggleCompare: () => void;
  onCreateAlert: () => void;
  onToggleLayouts: () => void;
  onToggleStrategy: () => void;
  onTogglePaper: () => void;
  onSaveLayout: () => void;
}) {
  const router = useRouter();
  const [symbol, setSymbol] = useState(ticker.replace(/\.TO$/, ""));

  const navigate = () => {
    const clean = symbol.trim().toUpperCase().replace(/\.TO$/, "");
    if (clean && clean!==ticker.replace(/\.TO$/, "")) router.push(`/focus/${encodeURIComponent(clean)}?view=chart`);
  };

  const fullscreen = async (host:HTMLElement) => {
    const stage=host.closest<HTMLElement>(".fp-workspace");
    if(!stage)return;
    if(document.fullscreenElement){await document.exitFullscreen();return;}
    if(stage.classList.contains("fp-expanded")){stage.classList.remove("fp-expanded");return;}
    try{await stage.requestFullscreen();}
    catch{stage.classList.add("fp-expanded");}
  };

  return (
    <nav className="fp-toolbar" aria-label="Focus Pro toolbar">
      <div className="fp-toolbarGroup">
        <FocusGlyph name="ChartNoAxesCombined" size={17} color="#65b8f5" />
        <input
          className="fp-tickerInput"
          aria-label={pick(language, "Symbole", "Ticker")}
          value={symbol}
          onChange={(event) => setSymbol(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") navigate();
          }}
          onBlur={navigate}
        />
      </div>
      <div className="fp-toolbarGroup">
        <select
          className="fp-select"
          aria-label={pick(language, "Unité de temps", "Timeframe")}
          value={timeframe}
          onChange={(event) => onTimeframe(event.target.value as FocusTimeframe)}
        >
          {TIMEFRAMES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        <select
          className="fp-select"
          aria-label={pick(language, "Type de graphique", "Chart type")}
          value={chartType}
          onChange={(event) => onChartType(event.target.value as FocusChartType)}
        >
          {CHART_TYPES.map((item) => (
            <option key={item.id} value={item.id}>{pick(language, item.label[0], item.label[1])}</option>
          ))}
        </select>
      </div>
      <div className="fp-toolbarActions">
        {([
          ["Layers3","Indicateurs","Indicators",onToggleIndicators],
          ["Columns3","Comparer","Compare",onToggleCompare],
          ["BellPlus","Alerte","Alert",onCreateAlert],
          ["Save","Layout","Layout",onToggleLayouts],
          ["FlaskConical","Stratégie","Strategy",onToggleStrategy],
          ["WalletCards","PAPER","PAPER",onTogglePaper],
        ] as const).map(([icon,fr,en,action])=>
          <button key={icon} className="fp-button" type="button" onClick={action}>
            <FocusGlyph name={icon}/> {pick(language,fr,en)}
          </button>)}
        <button className="fp-iconButton" type="button" onClick={onSaveLayout} aria-label={pick(language, "Sauvegarder le layout", "Save layout")}>
          <FocusGlyph name="Save" />
        </button>
        <button className="fp-iconButton" type="button" onClick={e=>void fullscreen(e.currentTarget)} aria-label={pick(language, "Plein écran", "Fullscreen")}>
          <FocusGlyph name="Expand" />
        </button>
      </div>
    </nav>
  );
}
