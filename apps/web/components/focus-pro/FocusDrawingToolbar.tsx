"use client";

import { pick, type AnatoleLanguage } from "@/lib/i18n";
import { FocusGlyph } from "./FocusGlyph";

import type {
  DrawingTool,
  FocusDrawing,
  SnapMode,
} from "./types";
import "./FocusPro.css";

const TOOLS: readonly [DrawingTool, string, string, string][] = [
  ["cursor", "Curseur", "Cursor", "MousePointer2"],
  ["trendline", "Tendance", "Trend line", "TrendingUp"],
  ["horizontal_line", "Horizontale", "Horizontal line", "Minus"],
  ["vertical_line", "Verticale", "Vertical line", "Columns3"],
  ["ray", "Rayon", "Ray", "MoveRight"],
  ["rectangle", "Rectangle", "Rectangle", "Square"],
  ["parallel_channel", "Canal parallèle", "Parallel channel", "Columns3"],
  ["fib_retracement", "Retracement Fibonacci", "Fibonacci retracement", "Percent"],
  ["fib_extension", "Extension Fibonacci", "Fibonacci extension", "TrendingUp"],
  ["price_range", "Plage de prix", "Price range", "Ruler"],
  ["date_range", "Plage de dates", "Date range", "CalendarDays"],
  ["text", "Texte", "Text", "Type"],
] as const;

export function FocusDrawingToolbar({
  activeTool,
  snapMode,
  drawingsCount,
  selected,
  canUndo,
  canRedo,
  language,
  onTool,
  onSnap,
  onUndo,
  onRedo,
  onDuplicate,
  onToggleLock,
  onToggleHidden,
  onDelete,
  onFibLevels,
  onText,
}: {
  activeTool: DrawingTool;
  snapMode: SnapMode;
  drawingsCount: number;
  selected: FocusDrawing | null;
  canUndo: boolean;
  canRedo: boolean;
  language: AnatoleLanguage;
  onTool: (tool: DrawingTool) => void;
  onSnap: (mode: SnapMode) => void;
  onUndo: () => void;
  onRedo: () => void;
  onDuplicate: () => void;
  onToggleLock: () => void;
  onToggleHidden: () => void;
  onDelete: () => void;
  onFibLevels: (levels: number[]) => void;
  onText: (text: string) => void;
}) {
  return (
    <aside className="fp-drawingToolbar" aria-label={pick(language, "Outils de dessin", "Drawing tools")}>
      {TOOLS.map(([id, fr, en, icon]) => {
        const label = pick(language, fr, en);
        return (
          <button
            key={id}
            type="button"
            className={`fp-iconButton ${activeTool === id ? "fp-buttonActive" : ""}`}
            aria-label={label}
            aria-pressed={activeTool === id}
            title={label}
            onClick={() => onTool(id)}
          >
            <FocusGlyph name={icon} size={15} />
          </button>
        );
      })}
      <div className="fp-drawingDivider" />
      <select
        className="fp-select"
        style={{ minWidth: 34, width: 34, padding: 2 }}
        aria-label="Snap"
        title="Snap"
        value={snapMode}
        onChange={(event) => onSnap(event.target.value as SnapMode)}
      >
        <option value="none">∅</option>
        <option value="ohlc">O</option>
        <option value="high_low">H/L</option>
      </select>
      {([
        ["Undo2", "Annuler", "Undo", onUndo, !canUndo],
        ["Redo2", "Rétablir", "Redo", onRedo, !canRedo],
        ["Copy", "Dupliquer", "Duplicate", onDuplicate, !selected],
        ["Lock", "Verrouiller", "Lock", onToggleLock, !selected, selected?.locked],
        ["EyeOff", "Masquer", "Hide", onToggleHidden, !selected, selected?.hidden],
        ["Trash2", "Supprimer", "Delete", onDelete, !selected],
      ] as const).map(([icon, fr, en, run, disabled, active]) => (
        <button key={icon} type="button" className={active ? "fp-iconButton fp-buttonActive" : "fp-iconButton"}
          onClick={run} disabled={disabled} aria-label={pick(language, fr, en)} aria-pressed={active}>
          <FocusGlyph name={icon} />
        </button>
      ))}
      <span className="fp-drawingCount">{drawingsCount}/50</span>
      {selected?.tool.startsWith("fib_") ? (
        <input
          key={selected.id}
          className="fp-input"
          defaultValue={selected.fib_levels.join(",")}
          title={pick(language, "Niveaux Fibonacci séparés par des virgules", "Comma-separated Fibonacci levels")}
          aria-label={pick(language, "Niveaux Fibonacci", "Fibonacci levels")}
          onBlur={(event) => {
            const levels = event.target.value.split(",")
              .map((value) => Number(value.trim()))
              .filter((value) => Number.isFinite(value) && value >= -10 && value <= 10)
              .slice(0, 16);
            if (levels.length) onFibLevels(levels);
          }}
        />
      ) : null}
      {selected?.tool === "text" ? (
        <input
          key={selected.id}
          className="fp-input"
          maxLength={200}
          defaultValue={selected.text ?? ""}
          onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
          aria-label={pick(language, "Texte du dessin", "Drawing text")}
          onBlur={(event) => onText(event.target.value.slice(0, 200))}
        />
      ) : null}
    </aside>
  );
}
