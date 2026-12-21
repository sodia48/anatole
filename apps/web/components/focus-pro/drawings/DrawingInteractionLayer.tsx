"use client";

import type {
  IChartApi,
  ISeriesApi,
  SeriesType,
  Time,
} from "lightweight-charts";
import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useMemo,
  useState,
} from "react";

import type { Candle } from "@/lib/types";

import {
  createDrawing,
  requiredAnchors,
  snapAnchor,
  translateDrawing,
} from "./engine";
import type {
  DrawingAnchor,
  DrawingTool,
  FocusDrawing,
  SnapMode,
} from "../types";

type Projected = FocusDrawing & {
  points: Array<{ x: number; y: number }>;
};

type DragState = {
  drawing: FocusDrawing;
  anchorIndex: number | null;
  start: DrawingAnchor;
};

// Comparisons mount the left axis on the next chart frame. During that
// transition its width() throws, even though its visibility is already true.
// The right axis is permanent. Use the geometry of the last painted pane.
function leftInset(chart: IChartApi) {
  return Math.max(0, chart.chartElement().clientWidth - chart.timeScale().width() - chart.priceScale("right").width());
}

function pointerAnchor(
  event: ReactPointerEvent<SVGSVGElement> | ReactMouseEvent<SVGSVGElement>,
  chart: IChartApi,
  series: ISeriesApi<SeriesType>,
  candles: Candle[],
): DrawingAnchor | null {
  const bounds = event.currentTarget.getBoundingClientRect();
  const x = event.clientX - bounds.left-leftInset(chart);
  const y = event.clientY - bounds.top;
  const chartTime = chart.timeScale().coordinateToTime(x);
  const price = series.coordinateToPrice(y);
  if (price===null || !candles.length || y<0 || y>chart.panes()[0].getHeight()) return null;
  if (typeof chartTime === "number") return { time: Number(chartTime), price };

  // Lightweight Charts returns null in the whitespace before or after the
  // loaded series. Draw on the closest real observation instead of silently
  // dropping the user's click or inventing a timestamp.
  const logical=chart.timeScale().coordinateToLogical(x);
  const candleIndex=Math.min(candles.length-1,Math.max(0,Math.round(Number(logical))));
  return { time: candles[candleIndex].time, price };
}

export function DrawingInteractionLayer({
  chart,
  series,
  drawings,
  activeTool,
  snapMode,
  candles,
  selectedId,
  viewportVersion,
  onAdd,
  onUpdate,
  onSelect,
}: {
  chart: IChartApi | null;
  series: ISeriesApi<SeriesType> | null;
  drawings: FocusDrawing[];
  activeTool: DrawingTool;
  snapMode: SnapMode;
  candles: Candle[];
  selectedId: string | null;
  viewportVersion: number;
  onAdd: (drawing: FocusDrawing) => void;
  onUpdate: (id: string, update: Partial<FocusDrawing>) => void;
  onSelect: (id: string | null) => void;
}) {
  const [pending, setPending] = useState<DrawingAnchor[]>([]);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [draft, setDraft] = useState<FocusDrawing | null>(null);

  const projected = useMemo<Projected[]>(() => {
    void viewportVersion;
    if (!chart || !series) return [];
    const inset = leftInset(chart);
    return drawings.filter(d=>!d.hidden).flatMap(item=>{
      const drawing=draft?.id===item.id?draft:item;
      const points = drawing.anchors.flatMap((anchor) => {
        const x = chart.timeScale().timeToCoordinate(anchor.time as Time);
        const y = series.priceToCoordinate(anchor.price);
        return x === null || y === null ? [] : [{ x: Number(x)+inset, y: Number(y) }];
      });
      return points.length ? [{ ...drawing, points }] : [];
    });
  }, [chart, drawings, series, viewportVersion,draft]);

  const beginDraw = (event: ReactMouseEvent<SVGSVGElement>) => {
    if (!chart || !series || activeTool === "cursor") {
      onSelect(null);
      return;
    }
    const raw = pointerAnchor(event, chart, series, candles);
    if (!raw) return;
    const anchor = snapAnchor(raw, candles, snapMode);
    const anchors = [...pending, anchor];
    if (anchors.length >= requiredAnchors(activeTool)) {
      onAdd(createDrawing(activeTool, anchors));
      setPending([]);
    } else {
      setPending(anchors);
    }
  };

  const beginDrag = (
    event: ReactPointerEvent<SVGElement>,
    drawing: FocusDrawing,
    anchorIndex: number | null,
  ) => {
    event.stopPropagation();
    if (!chart || !series || drawing.locked) {
      onSelect(drawing.id);
      return;
    }
    const svg = event.currentTarget.ownerSVGElement;
    if (!svg) return;
    const bounds = svg.getBoundingClientRect();
    const time = chart.timeScale().coordinateToTime(event.clientX - bounds.left-leftInset(chart));
    const price = series.coordinateToPrice(event.clientY - bounds.top);
    if (typeof time !== "number" || price === null) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    onSelect(drawing.id);
    setDrag({ drawing, anchorIndex, start: { time: Number(time), price } });
    setDraft(drawing);
  };

  const moveDrag = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!drag || !chart || !series) return;
    const current = pointerAnchor(event, chart, series, candles);
    if (!current) return;
    if (drag.anchorIndex === null) {
      const shifted=translateDrawing(drag.drawing,current.time-drag.start.time,current.price-drag.start.price);
      setDraft({...shifted,anchors:shifted.anchors.map(a=>({...a,time:snapAnchor(a,candles,"ohlc").time}))});
      return;
    }
    const anchors = drag.drawing.anchors.map((anchor, index) => (
      index === drag.anchorIndex
        ? snapAnchor(current, candles, snapMode)
        : anchor
    ));
    setDraft({ ...drag.drawing, anchors });
  };

  const finishDrag = () => {
    if (drag && draft) onUpdate(drag.drawing.id, { anchors: draft.anchors });
    setDrag(null);
    setDraft(null);
  };

  const visible=projected;

  return (
    <svg
      aria-label="Surface de dessin Focus Pro"
      onClick={beginDraw}
      onPointerMove={moveDrag}
      onPointerUp={finishDrag}
      onPointerCancel={()=>{setDraft(null);setDrag(null);}}
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        zIndex: 6,
        cursor: activeTool === "cursor" ? "crosshair" : "cell",
        pointerEvents: activeTool === "cursor" ? "none" : "auto",
        touchAction:"none",
      }}
    >
      {visible.map((drawing) => {
        const first = drawing.points[0];
        const second = drawing.points[1] ?? first;
        const selected = drawing.id === selectedId;
        return (
          <g
            key={drawing.id}
            opacity={drawing.hidden ? 0 : 1}
            style={{ pointerEvents: "auto", cursor: drawing.locked ? "not-allowed" : "move" }}
            onClick={(event) => event.stopPropagation()}
            onPointerDown={(event) => beginDrag(event, drawing, null)}
          >
            <line
              x1={first.x}
              y1={first.y}
              x2={second.x}
              y2={second.y}
              stroke={drawing.id===draft?.id?drawing.color:"transparent"}
              strokeWidth={drawing.id===draft?.id?2:18}
            />
            {selected && drawing.anchors.map((_, index) => {
              const point = drawing.points[index];
              return point ? (
                <circle
                  key={`${drawing.id}-${index}`}
                  cx={point.x}
                  cy={point.y}
                  r={5}
                  fill="#071521"
                  stroke={drawing.color}
                  strokeWidth={2}
                  onPointerDown={(event) => beginDrag(event, drawing, index)}
                />
              ) : null;
            })}
          </g>
        );
      })}
      {pending.map((anchor, index) => {
        if (!chart || !series) return null;
        const x = chart.timeScale().timeToCoordinate(anchor.time as Time);
        const y = series.priceToCoordinate(anchor.price);
        return x === null || y === null ? null : (
          <circle key={index} cx={Number(x)+leftInset(chart)} cy={Number(y)} r={5} fill="#f6b94a" />
        );
      })}
    </svg>
  );
}
