import type { PsychologyComponent, PsychologySnapshot } from "@/src/lib/api/types";
import { readingValue } from "./readingFormat";

export function psychologyLabel(value: string, language: "fr" | "en"): string {
  if (language === "fr") return value;
  return ({ "Peur extrême": "Extreme fear", Peur: "Fear", Neutre: "Neutral", Confiance: "Confidence", "Confiance extrême": "Extreme confidence" } as Record<string, string>)[value] ?? value;
}

export function psychologyComponentCopy(item: PsychologyComponent, data: PsychologySnapshot, language: "fr" | "en"): { label: string; description: string } {
  if (language === "fr") return item;
  const labels: Record<string, string> = { breadth: "Market breadth", momentum: "Index momentum", volatility: "Volatility", trend: "Trend", leadership: "Sector leadership" };
  const percent = (value: number) => Number.isFinite(value) ? readingValue(value, language) + "%" : "N/A";
  const descriptions: Record<string, string> = {
    breadth: `${percent(data.advance_ratio)} of TSX 60 securities are advancing.`,
    momentum: `20-session change: ${percent(data.change_20d)}. 50-session change: ${percent(data.change_50d)}.`,
    volatility: `Annualized volatility over 20 sessions: ${percent(data.volatility_20d)}.`,
    trend: "Technical reading of the S&P/TSX Composite trend.",
    leadership: "Share of sectors currently advancing.",
  };
  return { label: labels[item.key] ?? item.label, description: descriptions[item.key] ?? item.description };
}
