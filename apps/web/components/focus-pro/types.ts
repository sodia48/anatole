import type { Candle } from "@/lib/types";

export type FocusChartType =
  | "candles"
  | "bars"
  | "line"
  | "area"
  | "heikin_ashi";

export type FutureChartType = "renko" | "kagi";

export type FocusTimeframe =
  | "1m"
  | "2m"
  | "5m"
  | "15m"
  | "30m"
  | "1h"
  | "4h"
  | "1D"
  | "1W"
  | "1M";

export type TimeframeDefinition = {
  id: FocusTimeframe;
  label: string;
  range: string;
  providerInterval: string;
  aggregate?: number;
  refreshMs?: number;
};

function frame(id: FocusTimeframe, range: string, providerInterval: string, refreshMs?: number, aggregate?: number): TimeframeDefinition {
  return { id, label: id, range, providerInterval, refreshMs, aggregate };
}

export const TIMEFRAMES: readonly TimeframeDefinition[] = [
  frame("1m", "1d", "1m", 15_000),
  frame("2m", "5d", "2m", 30_000),
  frame("5m", "5d", "5m", 60_000),
  frame("15m", "1mo", "15m", 60_000),
  frame("30m", "1mo", "30m", 60_000),
  frame("1h", "3mo", "60m", 120_000),
  frame("4h", "3mo", "60m", 300_000, 4),
  frame("1D", "1y", "1d"),
  frame("1W", "5y", "1wk"),
  frame("1M", "10y", "1mo"),
];

export type DrawingTool =
  | "cursor"
  | "trendline"
  | "horizontal_line"
  | "vertical_line"
  | "ray"
  | "rectangle"
  | "parallel_channel"
  | "fib_retracement"
  | "fib_extension"
  | "price_range"
  | "date_range"
  | "text";

export type SnapMode = "none" | "ohlc" | "high_low";

export type DrawingAnchor = {
  time: number;
  price: number;
};

export type FocusDrawing = {
  id: string;
  tool: Exclude<DrawingTool, "cursor">;
  anchors: DrawingAnchor[];
  text?: string | null;
  color: string;
  line_width: number;
  locked: boolean;
  hidden: boolean;
  fib_levels: number[];
  timeframe?: FocusTimeframe | null;
};

export type IndicatorId =
  | "sma"
  | "ema"
  | "wma"
  | "vwap"
  | "rsi"
  | "macd"
  | "bollinger"
  | "atr"
  | "stochastic"
  | "stoch_rsi"
  | "adx"
  | "cci"
  | "roc"
  | "momentum"
  | "obv"
  | "mfi"
  | "donchian"
  | "ichimoku"
  | "supertrend"
  | "parabolic_sar";

export type IndicatorInputValue = number | string | boolean;

export type FocusIndicatorConfig = {
  id: string;
  definition_id: IndicatorId;
  inputs: Record<string, IndicatorInputValue>;
  colors: string[];
  line_width: number;
  visible: boolean;
};

export type FocusComparisonConfig = {
  symbol: string;
  mode: "price" | "normalized_percent";
  color: string;
};

export type FocusPaneConfig = {
  id: string;
  height_percent: number;
  collapsed: boolean;
};

export type FocusLayout = {
  id: string;
  name: string;
  ticker: string;
  chart_type: FocusChartType;
  timeframe: FocusTimeframe;
  indicators: FocusIndicatorConfig[];
  drawings: FocusDrawing[];
  comparisons: FocusComparisonConfig[];
  panes: FocusPaneConfig[];
  fundamentals_visible: boolean;
  updated_at: string | null;
};

export type FocusScript = {
  id: string;
  name: string;
  source: string;
  updated_at: string | null;
};

export type FundamentalMarker = {
  id: string;
  time: number;
  kind: "earnings" | "revenue" | "eps" | "dividend" | "corporate_event";
  title: string;
  detail: string;
  source: string;
  url?:string;
};

export type IndicatorPoint = {
  time: number;
  value: number;
};

export type IndicatorResult = {
  outputs: Record<string, IndicatorPoint[]>;
  pane: "main" | "separate";
};

export type ComparisonSeries = {
  symbol: string;
  name: string;
  color: string;
  mode: "price" | "normalized_percent";
  candles: Candle[];
};

export const DEFAULT_FIB_RETRACEMENT = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
export const DEFAULT_FIB_EXTENSION = [1, 1.272, 1.618, 2, 2.618];

export function createDefaultFocusLayout(ticker: string): FocusLayout {
  const symbol = ticker.trim().toUpperCase().replace(/\.TO$/, "");
  return {
    id: `focus-${symbol || "default"}`,
    name: `${symbol || "Focus"} · Pro`,
    ticker: symbol,
    chart_type: "candles",
    timeframe: "1D",
    indicators: [20, 50, 200].map((period, index) => ({
      id: "sma-" + period,
      definition_id: "sma",
      inputs: { period, source: "close" },
      colors: [["#2c9cff", "#13d0c5", "#8a63ff"][index]],
      line_width: 2,
      visible: true,
    })),
    drawings: [],
    comparisons: [],
    panes: [],
    fundamentals_visible: false,
    updated_at: null,
  };
}
