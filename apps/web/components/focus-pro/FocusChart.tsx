"use client";

import {
  AreaSeries,
  BarSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type CandlestickData,
  type HistogramData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type LineData,
  type SeriesMarker,
  type SeriesType,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import type { Candle, Quote, Technicals } from "@/lib/types";
import { localeFor, pick, type AnatoleLanguage } from "@/lib/i18n";

import { markerTimes, type ChartLink } from "./chart/linked";
import { DrawingInteractionLayer } from "./drawings/DrawingInteractionLayer";
import { DrawingPrimitive } from "./drawings/primitive";
import { calculateIndicators, indicatorDefinition } from "./indicators/engine";
import { heikinAshi } from "./chart/transforms";
import type {
  ComparisonSeries,
  DrawingTool,
  FocusChartType,
  FocusDrawing,
  FocusIndicatorConfig,
  FundamentalMarker,
  SnapMode,
} from "./types";
import "./FocusPro.css";

type PriceSeries =
  | ISeriesApi<"Candlestick">
  | ISeriesApi<"Bar">
  | ISeriesApi<"Line">
  | ISeriesApi<"Area">;

type ChartRefs = {
  chart: IChartApi;
  price: PriceSeries;
  volume: ISeriesApi<"Histogram">;
  indicators: ISeriesApi<"Line">[];
  comparisons: ISeriesApi<"Line">[];
  primitive: DrawingPrimitive;
  markers: ISeriesMarkersPluginApi<Time>;
};

function timestamp(value: number): UTCTimestamp {
  return Math.floor(value > 10_000_000_000 ? value / 1_000 : value) as UTCTimestamp;
}

function priceSeriesFor(
  chart: IChartApi,
  type: FocusChartType,
): PriceSeries {
  if (type === "bars") {
    return chart.addSeries(BarSeries, {
      upColor: "#16c79a",
      downColor: "#ff4d67",
      thinBars: false,
    });
  }
  if (type === "line") {
    return chart.addSeries(LineSeries, {
      color: "#2c9cff",
      lineWidth: 2,
      crosshairMarkerVisible: true,
    });
  }
  if (type === "area") {
    return chart.addSeries(AreaSeries, {
      lineColor: "#2c9cff",
      topColor: "rgba(44, 156, 255, .42)",
      bottomColor: "rgba(44, 156, 255, .03)",
      lineWidth: 2,
    });
  }
  return chart.addSeries(CandlestickSeries, {
    upColor: "#16c79a",
    downColor: "#ff4d67",
    borderVisible: false,
    wickUpColor: "#16c79a",
    wickDownColor: "#ff4d67",
  });
}

function point(chartType:FocusChartType, c:Candle):LineData<UTCTimestamp>|CandlestickData<UTCTimestamp> {
  const time=timestamp(c.time);
  return chartType==="line" || chartType==="area" ? {time,value:c.close} :
    {time,open:c.open,high:c.high,low:c.low,close:c.close};
}

function chartLabel(type: FocusChartType, language: AnatoleLanguage): string {
  const labels: Record<FocusChartType, readonly [string, string]> = {
    candles: ["Bougies", "Candles"],
    bars: ["Barres OHLC", "OHLC bars"],
    line: ["Ligne", "Line"],
    area: ["Aire", "Area"],
    heikin_ashi: ["Heikin Ashi · dérivé", "Heikin Ashi · derived"],
  };
  return pick(language, labels[type][0], labels[type][1]);
}

function markerShape(kind: FundamentalMarker["kind"]): SeriesMarker<Time>["shape"] {
  return kind === "dividend" ? "circle" : kind === "corporate_event" ? "square" : "arrowUp";
}

export function FocusChart({
  candles,
  quote,
  technicals,
  chartType,
  timeframe,
  indicators,
  drawings,
  comparisons,
  fundamentalMarkers,
  activeDrawingTool,
  snapMode,
  language,
  loading,
  refreshing,
  error,
  onAddDrawing,
  onUpdateDrawing,
  onSelectDrawing,
  onSelectMarker,
  link,
  selectedDrawingId,
}: {
  candles: Candle[];
  quote: Pick<Quote,"symbol"|"source"|"currency"|"delayed"> & {price?:number};
  technicals?: Technicals;
  link?: ChartLink;
  chartType: FocusChartType;
  timeframe: string;
  indicators: FocusIndicatorConfig[];
  drawings?: FocusDrawing[];
  comparisons?: ComparisonSeries[];
  fundamentalMarkers: FundamentalMarker[];
  activeDrawingTool?: DrawingTool;
  snapMode?: SnapMode;
  language: AnatoleLanguage;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  onAddDrawing?: (drawing: FocusDrawing) => void;
  onUpdateDrawing?: (id: string, update: Partial<FocusDrawing>) => void;
  onSelectDrawing?: (id: string | null) => void;
  onSelectMarker?: (marker: FundamentalMarker) => void;
  selectedDrawingId?: string | null;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const disconnect = useRef<(() => void) | null>(null);
  const refs = useRef<ChartRefs | null>(null);
  const priceLines = useRef<IPriceLine[]>([]);
  const firstDataSet = useRef(true);
  const markerSelection = useRef(onSelectMarker);
  const markerItems = useRef(fundamentalMarkers);
  const [interaction, setInteraction] = useState<{
    chart: IChartApi | null;
    series: ISeriesApi<SeriesType> | null;
  }>({ chart: null, series: null });
  const [viewportVersion, setViewportVersion] = useState(0);

  useLayoutEffect(() => {
    markerSelection.current = onSelectMarker;
  }, [onSelectMarker]);

  useLayoutEffect(() => {
    markerItems.current = fundamentalMarkers;
  }, [fundamentalMarkers]);

  const displayCandles = useMemo(
    () => chartType === "heikin_ashi" ? heikinAshi(candles) : candles,
    [candles, chartType],
  );
  const indicatorResults = useMemo(
    () => calculateIndicators(candles, indicators),
    [candles, indicators],
  );

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    firstDataSet.current = true;
    const color = (name:string)=>getComputedStyle(container).getPropertyValue("--"+name).trim();
    const chart = createChart(container, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: color("panel") },
        textColor: color("text"),
        panes: {
          separatorColor: "#15354b",
          separatorHoverColor: "#2d76ff",
          enableResize: true,
        },
      },
      grid: {
        vertLines: { color: "rgba(42, 79, 105, .2)" },
        horzLines: { color: "rgba(42, 79, 105, .2)" },
      },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: "#24465f" },
      leftPriceScale: { visible: false, borderColor: "#24465f" },
      timeScale: {
        lockVisibleTimeRangeOnResize: true,
        borderColor: "#24465f",
        timeVisible: timeframe.includes("m") || timeframe.includes("h"),
        secondsVisible: false,
      },
      localization: {
        locale: localeFor(language),
        timeFormatter: (time: Time) => new Date(Number(time) * 1000).toLocaleString(localeFor(language), {
          timeZone: /[mh]/.test(timeframe) ? "America/Toronto" : "UTC",
          year:"numeric",month:"short",day:"numeric",
          ...(/[mh]/.test(timeframe)?{hour:"2-digit",minute:"2-digit"} as const:{}),
        }),
      },
    });
    const price = priceSeriesFor(chart, chartType);
    price.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.10 } });
    const volume = chart.addSeries(HistogramSeries, {
      priceFormat: { type: "volume" },
      priceLineVisible: false,
      lastValueVisible: false,
    }, 1);
    chart.panes()[0].setStretchFactor(chart.panes()[1].getStretchFactor()*3);
    const primitive = new DrawingPrimitive();
    const primitiveSeries = price as unknown as ISeriesApi<SeriesType>;
    primitiveSeries.attachPrimitive(primitive);
    const markers = createSeriesMarkers(primitiveSeries, []);
    refs.current = {
      chart,
      price,
      volume,
      indicators: [],
      comparisons: [],
      primitive,
      markers,
    };
    setInteraction({ chart, series: primitiveSeries });
    const refreshProjection = () => setViewportVersion((value) => value + 1);
    const selectMarker = (parameter: { hoveredObjectId?: unknown }) => {
      const id = typeof parameter.hoveredObjectId === "string"
        ? parameter.hoveredObjectId
        : null;
      const marker = markerItems.current.find((item) => item.id === id);
      if (marker) markerSelection.current?.(marker);
    };
    chart.timeScale().subscribeVisibleTimeRangeChange(refreshProjection);
    chart.timeScale().subscribeSizeChange(refreshProjection);
    chart.subscribeClick(selectMarker);
    const observer = new ResizeObserver(refreshProjection);
    observer.observe(container);
    const theme = new MutationObserver(()=>chart.applyOptions({
      layout:{background:{type:ColorType.Solid,color:color("panel")},textColor:color("text")},
    }));
    theme.observe(document.documentElement,{attributes:true,attributeFilter:["data-theme"]});
    return () => {
      theme.disconnect();
      disconnect.current?.();
      disconnect.current=null;
      priceLines.current=[];
      observer.disconnect();
      chart.timeScale().unsubscribeVisibleTimeRangeChange(refreshProjection);
      chart.timeScale().unsubscribeSizeChange(refreshProjection);
      chart.unsubscribeClick(selectMarker);
      markers.detach();
      chart.remove();
      refs.current = null;
      setInteraction({ chart: null, series: null });
    };
  }, [chartType, language, timeframe]);

  useLayoutEffect(() => {
    const current = refs.current;
    if (!current) return;
    (current.price as ISeriesApi<SeriesType>).setData(displayCandles.map(c=>point(chartType,c)));
    const volumeData: HistogramData<UTCTimestamp>[] = candles.filter(c=>Number.isFinite(c.volume)).map((item) => ({
      time: timestamp(item.time),
      value: item.volume,
      color: item.close >= item.open
        ? "rgba(22, 199, 154, .65)"
        : "rgba(255, 77, 103, .65)",
    }));
    current.volume.setData(volumeData);
    for (const item of current.indicators) current.chart.removeSeries(item);
    current.indicators = [];
    let paneIndex = 2;
    for (const config of indicators.filter((item) => item.visible).slice(0, 20)) {
      const definition = indicatorDefinition(config.definition_id);
      const result = indicatorResults.get(config.id);
      if (!result) continue;
      const targetPane = definition.pane === "main" ? 0 : paneIndex++;
      definition.outputs.forEach((output, outputIndex) => {
        const points = result.outputs[output] ?? [];
        if (!points.length) return;
        const series = current.chart.addSeries(LineSeries, {
          color: config.colors[outputIndex] ?? definition.colors[outputIndex] ?? "#2c9cff",
          lineWidth: Math.max(1, Math.min(config.line_width, 4)) as 1 | 2 | 3 | 4,
          priceLineVisible: false,
          lastValueVisible: definition.pane === "separate",
          crosshairMarkerVisible: false,
          title: `${definition.name} ${output}`,
        }, targetPane);
        series.setData(points.map((point) => ({
          time: timestamp(point.time),
          value: point.value,
        })));
        current.indicators.push(series);
      });
    }
    for (const item of current.comparisons) current.chart.removeSeries(item);
    current.comparisons = [];
    const primaryTimes = new Set(candles.map((item) => item.time));
    for (const comparison of (comparisons??[]).slice(0, 5)) {
      const shared = comparison.candles.filter((item) => primaryTimes.has(item.time));
      const base = shared[0]?.close;
      if (!base) continue;
      const series = current.chart.addSeries(LineSeries, {
        color: comparison.color,
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: true,
        title: comparison.symbol,
        priceScaleId: "left",
        priceFormat: comparison.mode === "normalized_percent"
          ? { type: "custom", formatter: (value: number) => `${value >= 0 ? "+" : ""}${value.toFixed(2)} %` }
          : { type: "price", precision: 2, minMove: 0.01 },
      });
      series.setData(shared.map((item) => ({
        time: timestamp(item.time),
        value: comparison.mode === "normalized_percent"
          ? (item.close / base - 1) * 100
          : item.close,
      })));
      current.comparisons.push(series);
    }
    current.chart.applyOptions({
      leftPriceScale: { visible: current.comparisons.length > 0 },
    });
    for (const line of priceLines.current) current.price.removePriceLine(line);
    priceLines.current = [];
    for(const [price,color,title] of [
      [technicals?.support,"#16c79a","Support"],
      [technicals?.resistance,"#ff9f43",pick(language,"Résistance","Resistance")],
    ] as const)if(price!=null)priceLines.current.push(current.price.createPriceLine({
      price,color,lineWidth:1,lineStyle:LineStyle.Dotted,axisLabelVisible:true,title,
    }));
    if (firstDataSet.current && displayCandles.length) {
      current.chart.timeScale().fitContent();
      firstDataSet.current = false;
    }
  }, [candles, chartType, comparisons, displayCandles, indicatorResults, indicators, language, timeframe, technicals]);

  useEffect(() => {
    disconnect.current?.();
    const current=refs.current, host=containerRef.current;
    disconnect.current=link && current && host && displayCandles.length
      ? link.connect(current.chart,current.price as ISeriesApi<SeriesType>,host,displayCandles,!/[mh]/.test(timeframe))
      : null;
  }, [link,displayCandles,chartType,language,timeframe]);

  useEffect(() => {
    refs.current?.primitive.setDrawings(drawings??[]);
  }, [drawings,chartType,language,timeframe]);

  useLayoutEffect(() => {
    const current = refs.current;
    if (!current) return;
    const at = markerTimes(candles,timeframe);
    current.markers.setMarkers(fundamentalMarkers.filter(m=>at(m.time)).sort((a,b)=>a.time-b.time).map((marker) => ({
      time: timestamp(at(marker.time)),
      position: marker.source === "PAPER"
        ? marker.title === "B" ? "belowBar" : "aboveBar"
        : marker.kind === "dividend" ? "belowBar" : "aboveBar",
      color: marker.source === "PAPER"
        ? marker.title === "B" ? "#16c79a" : "#ff5f76"
        : marker.kind === "dividend" ? "#16c79a" : "#f6b94a",
      shape: markerShape(marker.kind),
      text: marker.title,
      id: marker.id,
    })));
  }, [fundamentalMarkers,chartType,language,timeframe,candles]);

  useEffect(() => {
    const current = refs.current;
    const latestRaw = candles.at(-1);
    if (!current || !latestRaw || quote.price===undefined || !Number.isFinite(quote.price) || quote.price <= 0) return;
    const liveRaw: Candle = {
      ...latestRaw,
      high: Math.max(latestRaw.high, quote.price),
      low: Math.min(latestRaw.low, quote.price),
      close: quote.price,
    };
    const live = chartType === "heikin_ashi"
      ? heikinAshi([...candles.slice(0, -1), liveRaw]).at(-1)
      : liveRaw;
    if(live)(current.price as ISeriesApi<SeriesType>).update(point(chartType,live));
  }, [candles, chartType, quote.price,timeframe,language]);

  return (
    <section className="fp-chartPanel" aria-label="Focus Pro chart">
      <header className="fp-chartHeader">
        <div>
          <span className="fp-eyebrow">FOCUS PRO · {pick(language, "POSTE PROFESSIONNEL", "PROFESSIONAL CHART")} · {chartLabel(chartType, language)}</span>
          <h2>{quote.symbol} · {timeframe} · {quote.currency}</h2>
        </div>
        <div className="fp-chartStatus">
          <span>{displayCandles.length.toLocaleString(localeFor(language))} {pick(language, "observations", "observations")}</span>
          {chartType === "heikin_ashi" ? <strong>{pick(language, "OHLC transformé — source réelle conservée", "Transformed OHLC — real source retained")}</strong> : null}
          {refreshing ? <i>{pick(language, "Actualisation…", "Refreshing…")}</i> : null}
        </div>
      </header>
      <div className="fp-chartStage">
        <div ref={containerRef} className="fp-chartCanvas" />
        {drawings && activeDrawingTool && snapMode && onAddDrawing && onUpdateDrawing && onSelectDrawing && <DrawingInteractionLayer
          key={activeDrawingTool}
          chart={interaction.chart}
          series={interaction.series}
          drawings={drawings}
          activeTool={activeDrawingTool}
          snapMode={snapMode}
          candles={displayCandles}
          selectedId={selectedDrawingId??null}
          viewportVersion={viewportVersion}
          onAdd={onAddDrawing}
          onUpdate={onUpdateDrawing}
          onSelect={onSelectDrawing}
        />}
        {loading && !candles.length ? <div className="fp-chartOverlay">{pick(language, "Chargement du graphique…", "Loading chart…")}</div> : null}
        {error ? <div className="fp-chartError">{error}</div> : null}
      </div>
      <footer className="fp-chartFooter">
        <span>{pick(language, "Source", "Source")} {quote.source}{quote.delayed ? ` · ${pick(language, "différée", "delayed")}` : ""}</span>
        <span>{pick(language, "Heure de marché", "Market time")} · {/[mh]/.test(timeframe)?"America/Toronto":"UTC"}</span>
      </footer>
    </section>
  );
}
