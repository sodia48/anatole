"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import {
  useCallback,
  lazy, Suspense,
  useEffect,
  useMemo,
  useReducer,
  useState,
} from "react";

import { useAccount } from "@/components/providers/AccountProvider";
import { useAssistantContext } from "@/components/assistant/AssistantContextProvider";
import { CompanyEcosystem } from "@/components/company-network/CompanyEcosystem";
import { FocusRangeChart } from "@/components/chart/FocusRangeChart";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import { listing, short, sameListing, selectResearch } from "@/lib/research";
import { FocusFundamentals, type FundamentalView } from "@/components/stock/FocusFundamentals";
import { FocusDiagnostic } from "@/components/stock/FocusDiagnostic";
import { FocusPeers } from "@/components/stock/FocusPeers";
import { FocusScenarios } from "@/components/stock/FocusScenarios";
import { FocusDocuments } from "@/components/stock/FocusDocuments";
import { FocusCapital } from "@/components/stock/FocusCapital";
import { FocusGlyph } from "./FocusGlyph";
import { FocusStockNews } from "@/components/stock/FocusStockNews";
import { KeyLevels } from "@/components/stock/KeyLevels";
import { QuoteHeader } from "@/components/stock/QuoteHeader";
import { TechnicalSummary } from "@/components/stock/TechnicalSummary";
import {
  getFocusFundamentalOverlay,
  getFocusSnapshotForRange,
  getStockHistory,
  quoteWebSocketUrl,
  runFocusBacktest,
  validateAnatoleScript,
} from "@/lib/api";
import { pick } from "@/lib/i18n";
import type {
  AlertRule,
  AnatoleScriptValidation,
  BacktestRequest,
  BacktestResult,
  FocusFundamentalOverlaySnapshot,
  FocusSnapshot,
  PaperAccount,
  Quote,
} from "@/lib/types";
import {
  readLocalWorkspace,
  WORKSPACE_SYNC_EVENT,
  saveWorkspaceField,
} from "@/lib/workspace-sync";

import { aggregateIntraday } from "./chart/transforms";
import { drawingReducer, INITIAL_DRAWING_STATE } from "./drawings/engine";
import { FocusAlertPanel } from "./FocusAlertPanel";
import { FocusBacktestPanel } from "./FocusBacktestPanel";
import { FocusBottomPanel } from "./FocusBottomPanel";
import { FocusChart } from "./FocusChart";
import { FocusComparePanel } from "./FocusComparePanel";
import { FocusDrawingToolbar } from "./FocusDrawingToolbar";
import {
  buildFundamentalMarkers,
  FocusFundamentalOverlay,
} from "./FocusFundamentalOverlay";
import { FocusIndicatorPanel } from "./FocusIndicatorPanel";
import { FocusLayoutsPanel } from "./FocusLayoutsPanel";
import { FocusPaperTrading } from "./FocusPaperTrading";
import { FocusStrategyPanel, DEFAULT_ANATOLE_SCRIPT } from "./FocusStrategyPanel";
import { FocusToolbar } from "./FocusToolbar";
import type {
  ComparisonSeries,
  DrawingTool,
  FocusLayout,
  FocusScript,
  FundamentalMarker,
  FocusChartType,
  FocusTimeframe,
  SnapMode,
} from "./types";
import { createDefaultFocusLayout, TIMEFRAMES } from "./types";
import "./FocusPro.css";
import {createLink,paneSettings,savePanes,type ChartMode} from "./chart/linked";
const Replay=lazy(()=>import("./FocusReplay"));
const views:FocusChartType[]=["line","area","bars","candles"];
const empty: never[]=[];


type Panel = "indicators" | "compare" | "alerts" | "layouts" | "strategy" | "paper" | null;
type Section = "overview" | "chart" | "ecosystem" | "fundamentals";

const SECTIONS: Array<{ id: Section; fr: string; en: string }> = [
  { id: "overview", fr: "Cours", en: "Price" },
  { id: "chart", fr: "Workstation pro", en: "Pro workstation" },
  { id: "fundamentals", fr: "Fondamentaux", en: "Fundamentals" },


  { id: "ecosystem", fr: "Écosystème", en: "Ecosystem" },
];
const RESEARCH_SPACES = [
  { id: "diagnostic", fr: "Vue d’ensemble", en: "Overview" },
  { id: "peers", fr: "Comparer", en: "Compare" },
  { id: "scenarios", fr: "Simuler", en: "Simulate" },
  { id: "financials", fr: "Explorer", en: "Explore" },
] as const;

export function FocusWorkspace({ initialSnapshot, initialChart, initialEcosystem, embedded = false, initialFundamentalView, initialDiagnosticSection }: { initialSnapshot: FocusSnapshot; initialChart?:boolean; initialEcosystem?:boolean; embedded?: boolean; initialFundamentalView?: "diagnostic" | "peers" | "scenarios" | "documents" | "capital" | "financials" | "analysts"; initialDiagnosticSection?: "sector" }) {
  const { preferences, updatePreferences } = usePreferences();
  const { user, refreshAccount } = useAccount();
  const { publish, openAssistant } = useAssistantContext();
  const language = preferences.language;
  const ticker = initialSnapshot.quote.ticker.replace(/\.TO$/, "");
  const t=(fr:string,en:string)=>pick(language,fr,en);
  // Use the requested listing across quote refreshes. A bare TSX ticker can
  // arrive with or without its exchange suffix, also in offline responses.
  const requested=useParams<{ticker:string}>().ticker.replace(/%3a/ig,":");
  const route=short(listing(requested))||ticker;
  const [replay,setReplay]=useState(false);
  const [mobile,selectPane]=useState(0);
  const [mode,setMode]=useState<ChartMode>("one");
  const [link,setLink]=useState(()=>createLink());
  const companyName = initialSnapshot.profile.name ?? ticker;
  const [section, setSection] = useState<Section>(embedded || initialChart ? "chart" : initialEcosystem ? "ecosystem" : initialFundamentalView ? "fundamentals" : "overview");
  const [fundamentalView, setFundamentalView] = useState<Exclude<FundamentalView, "valuation"> | "diagnostic" | "peers" | "scenarios" | "documents" | "capital">(initialFundamentalView === "analysts" ? "capital" : initialFundamentalView ?? "diagnostic");
  const focusAssistantContext = useMemo(() => ({ surface: "stock" as const, symbol: route, symbols: [route],
    instrument_type: "stock" as const, metadata: { company: companyName.slice(0, 120),
      focus_section: section === "fundamentals" ? "fundamentals" : section,
      focus_module: section === "fundamentals" ? fundamentalView : "" } }),
  [route, companyName, section, fundamentalView]);
  useEffect(() => { publish(focusAssistantContext); }, [publish, focusAssistantContext]);
  const diagnosticSection = initialDiagnosticSection;
  const [clientReady, setClientReady] = useState(false);
  const [layout, setLayout] = useState(() => createDefaultFocusLayout(route));
  const [layouts, setLayouts] = useState<FocusLayout[]>([]);
  const [scripts, setScripts] = useState<FocusScript[]>([]);
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [quote, setQuote] = useState<Quote>(initialSnapshot.quote);
  // The research bar must follow the current listing, including loss of metadata.
  useEffect(() => {
    if (!embedded && !replay) selectResearch({ symbol: listing(route) });
  }, [embedded, replay, route, quote.currency, quote.exchange]);
  const [liveState, setLiveState] = useState<"connecting" | "live" | "offline">("connecting");
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [activeTool, setActiveTool] = useState<DrawingTool>("cursor");
  const [snapMode, setSnapMode] = useState<SnapMode>("ohlc");
  const [drawingState, dispatchDrawing] = useReducer(drawingReducer, INITIAL_DRAWING_STATE);
  const [loaded, setComparisons] = useState<Array<ComparisonSeries & {frame:FocusTimeframe}>>([]);
  const comparisons=useMemo(()=>loaded.filter(c=>layout.comparisons.some(i=>i.symbol===c.symbol)
    && c.frame===layout.timeframe),[loaded,layout.comparisons,layout.timeframe]);
  const [fundamentals, setFundamentals] = useState<FocusFundamentalOverlaySnapshot | null>(null);
  const [fundamentalsLoading, setFundamentalsLoading] = useState(false);
  const [published,publications]=useState<FundamentalMarker[]>([]);
  const [selectedMarker, setSelectedMarker] = useState<FundamentalMarker | null>(null);
  const [paperAccount, setPaperAccount] = useState<PaperAccount | null>(null);
  const postNative = useCallback((payload: object) => {
    if (!embedded) return;
    window.ReactNativeWebView?.postMessage(JSON.stringify(payload));
  }, [embedded]);
  const onPaperAccount = useCallback((value: PaperAccount | null) => {
    setPaperAccount(value);
    postNative({ type: "paperOrderChanged" });
  }, [postNative]);
  const [scriptValidation, setScriptValidation] = useState<AnatoleScriptValidation | null>(null);
  const [validating, setValidating] = useState(false);
  const [backtest, setBacktest] = useState<BacktestResult | null>(null);
  const [backtestLoading, setBacktestLoading] = useState(false);
  const [backtestError, setBacktestError] = useState<string | null>(null);
  const [backtestRequest, setBacktestRequest] = useState<BacktestRequest>({
    ticker,
    range: "1y",
    interval: "1d",
    strategy: "sma_crossover",
    strategy_parameters: { fast: 20, slow: 50 },
    script: DEFAULT_ANATOLE_SCRIPT,
    initial_capital: 100_000,
    position_size: 100,
    commission: 0,
    slippage: 0.02,
    direction: "long",
  });
  const timeframe = TIMEFRAMES.find((item) => item.id === layout.timeframe) ?? TIMEFRAMES[7];
  const candles = useMemo(
    () => timeframe.aggregate ? aggregateIntraday(snapshot.history, timeframe.aggregate) : snapshot.history,
    [snapshot.history, timeframe.aggregate],
  );

  const restore=useCallback((item:FocusLayout)=>{
    const pane=paneSettings(item);
    setMode(pane.mode);selectPane(0);setSnapMode(pane.snap);
    setLink(createLink(pane.range));setLayout(item);
    dispatchDrawing({type:"replace",items:item.drawings});
  },[]);
  const hydrateWorkspace = useCallback(() => {
    const local = readLocalWorkspace().data;
    setLayouts(local.focus_layouts);
    setScripts(local.focus_scripts);
    const saved = local.focus_layouts.find((item) => item.ticker === route);
    // Both 1h and 4h span 3mo. Keep the saved candle size and its drawings
    // for any compatible horizon.
    const horizon = new URLSearchParams(window.location.search).get("period");
    const frame = TIMEFRAMES.find(item => item.range === horizon);
    if (saved) restore(saved);
    if (frame && !TIMEFRAMES.some(t=>t.id===saved?.timeframe && t.range===horizon)) {
      setLayout(old => ({...old, timeframe:frame.id}));
      setLink(createLink());
    }
    setClientReady(true);
  }, [route,restore]);
  useEffect(() => {
    const timer = window.setTimeout(hydrateWorkspace, 0);
    window.addEventListener(WORKSPACE_SYNC_EVENT, hydrateWorkspace);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(WORKSPACE_SYNC_EVENT, hydrateWorkspace);
    };
  }, [hydrateWorkspace]);

  useEffect(() => {
    if (!embedded || !clientReady) return;
    document.documentElement.dataset.focusEmbed = "true";
    const sendHeight = () => postNative({ type: "heightChanged", height: document.documentElement.scrollHeight });
    const observer = new ResizeObserver(sendHeight);
    observer.observe(document.body);
    const receive = (event: MessageEvent) => {
      try {
        const message = JSON.parse(String(event.data)) as { type?: string; value?: string; command?: string; timeframe?: string; chartType?: string; language?: "fr" | "en"; sessionToken?: string };
        if (message.type === "configure") {
          const configuredTimeframe: FocusTimeframe = TIMEFRAMES.some((item) => item.id === message.timeframe) ? message.timeframe as FocusTimeframe : "1D";
          const configuredChartType: FocusChartType = ["candles", "bars", "line", "area", "heikin_ashi"].includes(message.chartType ?? "") ? message.chartType as FocusChartType : "candles";
          if (message.language) updatePreferences({ language: message.language });
          if (TIMEFRAMES.some((item) => item.id === message.timeframe)) setLayout((current) => ({ ...current, timeframe: configuredTimeframe }));
          if (["candles", "bars", "line", "area", "heikin_ashi"].includes(message.chartType ?? "")) setLayout((current) => ({ ...current, chart_type: configuredChartType }));
          if (message.sessionToken) {
            void fetch("/api/account/mobile-session", { method: "POST", headers: { Authorization: `Bearer ${message.sessionToken}` }, credentials: "same-origin" })
              .then(async (response) => { if (!response.ok) throw new Error("Mobile session bootstrap failed"); await refreshAccount(); })
              .catch((reason: unknown) => postNative({ type: "error", message: reason instanceof Error ? reason.message : "Mobile session unavailable" }));
          }
          postNative({ type: "configured", ticker, timeframe: configuredTimeframe, chartType: configuredChartType });
        }
        if (message.type === "timeframe" && TIMEFRAMES.some((item) => item.id === message.value)) setLayout((current) => ({ ...current, timeframe: message.value as FocusTimeframe }));
        if (message.type === "chartType" && ["candles", "bars", "line", "area", "heikin_ashi"].includes(message.value ?? "")) setLayout((current) => ({ ...current, chart_type: message.value as FocusChartType }));
        if (message.type === "drawingTool" && ["cursor", "trendline", "horizontal_line", "vertical_line", "ray", "rectangle", "parallel_channel", "fib_retracement", "fib_extension", "price_range", "date_range", "text"].includes(message.value ?? "")) setActiveTool(message.value as DrawingTool);
        if (message.type === "command") {
          const panelByCommand: Record<string, Exclude<Panel, null>> = { indicators: "indicators", compare: "compare", alert: "alerts", layouts: "layouts", strategy: "strategy", paper: "paper" };
          if (message.command && panelByCommand[message.command]) setPanel(panelByCommand[message.command]);
          if (message.command === "draw") setActiveTool("trendline");
          if (message.command === "fundamentals") setLayout((current) => ({ ...current, fundamentals_visible: !current.fundamentals_visible }));
          if (message.command === "undo") dispatchDrawing({ type: "undo" });
          if (message.command === "redo") dispatchDrawing({ type: "redo" });
        }
      } catch (reason) {
        postNative({ type: "error", message: reason instanceof Error ? reason.message : "Invalid native bridge message" });
      }
    };
    window.addEventListener("message", receive);
    postNative({ type: "ready", ticker });
    sendHeight();
    return () => {
      observer.disconnect();
      window.removeEventListener("message", receive);
      delete document.documentElement.dataset.focusEmbed;
    };
  }, [clientReady, embedded, postNative, refreshAccount, ticker, updatePreferences]);

  useEffect(() => {
    if(replay)return;
    let stopped = false;
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const connect = () => {
      if (stopped) return;
      setLiveState("connecting");
      socket = new WebSocket(quoteWebSocketUrl(route));
      socket.onopen = () => setLiveState("live");
      socket.onmessage = (event) => {
        try {
          const tick = JSON.parse(event.data) as Quote;
          if (sameListing(route, tick.ticker)) setQuote(tick);
        } catch { /* Ignore malformed ticks. */ }
      };
      socket.onerror = () => socket?.close();
      socket.onclose = () => {
        if (stopped) return;
        setLiveState("offline");
        retry = setTimeout(connect, 3_500);
      };
    };
    connect();
    return () => {
      stopped = true;
      if (retry) clearTimeout(retry);
      socket?.close();
    };
  }, [route,replay]);

  useEffect(() => {
    if (replay || section !== "chart") return;
    const controller = new AbortController();
    let active = true;
    const load = async (silent: boolean) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const next = await getFocusSnapshotForRange(
          route,
          timeframe.range,
          timeframe.providerInterval,
          controller.signal,
        );
        if (active) {
          setSnapshot(next);
          setQuote(next.quote);
          setError(null);
        }
      } catch (reason) {
        if (active && !(reason instanceof DOMException && reason.name === "AbortError")) setError(reason instanceof Error ? reason.message : "Focus API unavailable");
      } finally {
        if (active) { setLoading(false); setRefreshing(false); }
      }
    };
    void load(false);
    const interval = timeframe.refreshMs ? window.setInterval(() => void load(true), timeframe.refreshMs) : null;
    return () => {
      active = false;
      controller.abort();
      if (interval) window.clearInterval(interval);
    };
  }, [initialSnapshot, layout.timeframe, section, route,replay, timeframe.providerInterval, timeframe.range, timeframe.refreshMs]);

  useEffect(() => {
    const controller = new AbortController();
    if (replay || section !== "chart") return () => controller.abort();
    if (!layout.comparisons.length) {
      const timer = window.setTimeout(() => setComparisons([]), 0);
      return () => {
        window.clearTimeout(timer);
        controller.abort();
      };
    }
    void Promise.allSettled(layout.comparisons.map(async item=>{
      const {candles}=await getStockHistory(item.symbol,timeframe.range,timeframe.providerInterval,controller.signal);
      return {...item,name:item.symbol,frame:timeframe.id,candles:timeframe.aggregate?aggregateIntraday(candles,timeframe.aggregate):candles};
    })).then(results=>{
      if(!controller.signal.aborted)setComparisons(results.flatMap(r=>r.status==="fulfilled"?[r.value]:[]));
    });
    return () => controller.abort();
  }, [layout.comparisons, section,replay, timeframe.id, timeframe.aggregate, timeframe.providerInterval, timeframe.range]);

  useEffect(() => {
    if (replay || section !== "chart" || !layout.fundamentals_visible) return;
    const controller = new AbortController();
    let active = true;
    const timer = window.setTimeout(() => {
      if (!active) return;
      setFundamentalsLoading(true);
      void import("./chart/events").then(m=>{if(active)m.loadEvents(route,companyName,language,controller.signal,publications,requested);});
      void getFocusFundamentalOverlay(route, controller.signal)
        .then((value) => { if (active) setFundamentals(value); })
        .catch((reason: unknown) => {
          if (active && !(reason instanceof DOMException && reason.name === "AbortError")) {
            setError(reason instanceof Error ? reason.message : "Fundamentals unavailable");
          }
        })
        .finally(() => { if (active) setFundamentalsLoading(false); });
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [layout.fundamentals_visible, section, route,requested,replay,language,companyName]);

  const saveLayout = useCallback((candidate=layout,drawings=drawingState.items) => {
    const next = {
      ...candidate,
      drawings,
      panes:savePanes(candidate,mode,snapMode,link.visible()),
      updated_at: new Date().toISOString(),
    };
    const workspace = readLocalWorkspace().data;
    const nextLayouts = [next, ...workspace.focus_layouts.filter((item) => item.id !== next.id)].slice(0, 10);
    if (!saveWorkspaceField(user?.id, "focus_layouts", nextLayouts)) return;
    setLayout(next);
    setLayouts(nextLayouts);
    postNative({ type: "layoutSaved" });
  }, [drawingState.items, layout, postNative,link,mode,snapMode,user?.id]);

  const saveAlert = (rule: AlertRule) => {
    const workspace = readLocalWorkspace().data;
    if (!saveWorkspaceField(user?.id, "alerts", [rule, ...workspace.alerts].slice(0, 50))) return;
    setPanel(null);
    postNative({ type: "alertCreated" });
  };
  const saveScript = () => {
    const source = backtestRequest.script ?? "";
    const item: FocusScript = {
      id: `script-${Date.now()}`,
      name: scriptValidation?.name ?? `Anatole Script ${scripts.length + 1}`,
      source,
      updated_at: new Date().toISOString(),
    };
    const workspace = readLocalWorkspace().data;
    const next = [item, ...workspace.focus_scripts].slice(0, 10);
    if (!saveWorkspaceField(user?.id, "focus_scripts", next)) return;
    setScripts(next);
  };
  const validateScript = async () => {
    setValidating(true);
    try { setScriptValidation(await validateAnatoleScript(backtestRequest.script ?? "")); }
    finally { setValidating(false); }
  };
  const runBacktest = async () => {
    setBacktestLoading(true);
    setBacktestError(null);
    try {
      setBacktest(await runFocusBacktest(backtestRequest));
    } catch (reason) {
      setBacktestError(reason instanceof Error ? reason.message : "Backtest unavailable");
    } finally {
      setBacktestLoading(false);
    }
  };
  const togglePanel = (next: Exclude<Panel, null>) => setPanel((current) => current === next ? null : next);
  const selectedDrawing = drawingState.items.find((item) => item.id === drawingState.selectedId) ?? null;
  function edit(update:Partial<FocusLayout["drawings"][number]>){
    if(!selectedDrawing)return;
    const id=selectedDrawing.id;
    dispatchDrawing({type:"update",id,update});
    if(update.text!==undefined)saveLayout(layout,drawingState.items.map(d=>d.id===id?{...d,...update}:d));
  }
  const timeframeDrawings = drawingState.items.filter(
    (item) => !item.timeframe || item.timeframe === layout.timeframe,
  );
  const markers=layout.fundamentals_visible?[...buildFundamentalMarkers(fundamentals,language),...published].sort((a,b)=>a.time-b.time):[];
  const paperMarkers: FundamentalMarker[] = (paperAccount?.trades ?? [])
    .filter((trade) => trade.ticker === ticker)
    .map((trade) => ({
      id: `paper-${trade.id}`,
      time: Math.floor(Date.parse(trade.executed_at) / 1_000),
      kind: "corporate_event",
      title: trade.side === "buy" ? "B" : "S",
      detail: `${trade.side.toUpperCase()} ${trade.quantity} @ ${trade.price.toFixed(2)} CAD · PAPER`,
      source: "PAPER",
    }));
  const activeResearchSpace = fundamentalView === "diagnostic" || fundamentalView === "peers" || fundamentalView === "scenarios" ? fundamentalView : "financials";

  if(replay)return <Suspense fallback={<p>{t("Chargement…","Loading…")}</p>}><Replay key={route+user?.id} symbol={route} account={user?.id??"local"} language={language} close={()=>setReplay(false)}/></Suspense>;
  const count=mode==="one"?1:mode==="three"?3:mode==="four"?4:2;
  const secondary=views.filter(v=>v!==layout.chart_type).slice(0,count-1);
  const a=selectedDrawing?.anchors;
  return (
    <div className="focus-page" data-focus-embedded={embedded ? "true" : "false"} data-focus-ready={clientReady ? "true" : "false"}>
      {!embedded && <span hidden id="research-profile" data-name={quote.name} data-sector={quote.exchange ? snapshot.profile.sector : undefined} data-industry={snapshot.profile.industry} data-exchange={quote.exchange} data-currency={quote.currency} />}
      {!embedded ? <QuoteHeader quote={quote} stale={snapshot.stale} liveState={liveState} /> : null}
      {!embedded ? <nav className="fp-bottomTabs" aria-label="Focus sections">{SECTIONS.map((item) => <button key={item.id} className="fp-tabButton" aria-pressed={section === item.id} type="button" onClick={() => setSection(item.id)}>{pick(language, item.fr, item.en)}</button>)}<Link className="fp-button" href="/terminal">← Terminal Pro</Link></nav> : null}
      {section === "overview" || section === "fundamentals" ? (
        <>
          {section === "overview" ? (
            <FocusRangeChart ticker={route} initialSnapshot={initialSnapshot} language={language} />
          ) : null}
          {section === "fundamentals" ? <>
            <nav aria-label={pick(language, "Vues fondamentales", "Fundamental views")} className="fp-fundamentalSubtabs">
              {RESEARCH_SPACES.map(space => <button key={space.id} type="button" className="fp-tabButton" aria-pressed={activeResearchSpace === space.id}
                onClick={() => setFundamentalView(space.id)}>{pick(language, space.fr, space.en)}</button>)}
            </nav>
            {activeResearchSpace === "financials" ? <label className="fp-modulePicker">{pick(language, "Contenu à explorer", "Explore content")}
              <select aria-label={pick(language, "Contenu à explorer", "Explore content")} value={fundamentalView}
                onChange={event => setFundamentalView(event.target.value as typeof fundamentalView)}>
                <option value="financials">{pick(language, "États financiers", "Financial statements")}</option>
                <option value="capital">{pick(language, "Capital et consensus", "Capital and consensus")}</option>
                <option value="documents">{pick(language, "Documents officiels", "Official documents")}</option>
                <option value="fundamentals">{pick(language, "Métriques avancées", "Advanced metrics")}</option>
              </select>
            </label> : null}
            <div className="fp-inlineActions"><Link className="fp-button" href={`/alertes?symbol=${encodeURIComponent(ticker)}`}>{pick(language, "Créer une alerte", "Create an alert")}</Link><button className="fp-button" type="button" onClick={() => openAssistant(focusAssistantContext)}>{pick(language, "Interroger Anatole", "Ask Anatole")}</button></div>
          </> : null}
          {section === "fundamentals" && fundamentalView === "diagnostic" ? <FocusDiagnostic ticker={route} focusSection={diagnosticSection} />
            : section === "fundamentals" && fundamentalView === "peers" ? <FocusPeers key={route} ticker={route} />
              : section === "fundamentals" && fundamentalView === "scenarios" ? <FocusScenarios key={route} ticker={route} company={companyName} />
                : section === "fundamentals" && fundamentalView === "documents" ? <FocusDocuments key={route} ticker={route} />
                  : section === "fundamentals" && fundamentalView === "capital" ? <FocusCapital key={route} ticker={route} /> : <FocusFundamentals
            key={route}
            ticker={route}
            view={section === "overview" ? "valuation" : fundamentalView as FundamentalView}
          />}
          {section === "overview" ? (
            <nav className="fp-inlineActions" aria-label={pick(language, "Approfondir le titre", "Explore the stock")}>
              <button className="fp-button" type="button" onClick={() => { setFundamentalView("financials"); setSection("fundamentals"); }}>{pick(language, "Résultats financiers", "Financial results")}</button>
              <button className="fp-button" type="button" onClick={() => { setFundamentalView("capital"); setSection("fundamentals"); }}>{pick(language, "Analystes et capital", "Analysts and capital")}</button>
              <button className="fp-button" type="button" onClick={() => { setFundamentalView("peers"); setSection("fundamentals"); }}>{pick(language, "Comparer", "Compare")}</button>
              <Link className="fp-button" href={`/options?symbol=${encodeURIComponent(ticker)}`}>{pick(language, "Voir les options canadiennes", "View Canadian options")}</Link>
            </nav>
          ) : null}
          {section === "overview" ? (
            <FocusStockNews
              ticker={ticker}
              company={initialSnapshot.profile.name ?? ticker}
              language={language}
            />
          ) : null}
        </>
      ) : section === "ecosystem" ? <CompanyEcosystem key={route} ticker={route} language={language} /> : (
        <div className="fp-workspace">
          <FocusToolbar ticker={route} timeframe={layout.timeframe} chartType={layout.chart_type} language={language} onTimeframe={(value) => {setLink(createLink());setLayout({ ...layout, timeframe: value });selectResearch({period:TIMEFRAMES.find(t=>t.id===value)?.range});}} onChartType={(value) => setLayout({ ...layout, chart_type: value })} onToggleIndicators={() => togglePanel("indicators")} onToggleCompare={() => togglePanel("compare")} onCreateAlert={() => togglePanel("alerts")} onToggleLayouts={() => togglePanel("layouts")} onToggleStrategy={() => togglePanel("strategy")} onTogglePaper={() => togglePanel("paper")} onSaveLayout={() => saveLayout()} />
          <div className="fp-desk">
            <label>{t("Disposition","Arrangement")} <select disabled={!clientReady} className="fp-select" value={mode} onChange={e=>{setMode(e.target.value as ChartMode);selectPane(0);}}>
              <option value="one">1</option><option value="row">2 ↔</option><option value="column">2 ↕</option>
              <option value="three">3 · 1 + 2</option><option value="four">4 · 2 × 2</option>
            </select></label>
            <button disabled={!clientReady} type="button" className="fp-button" onClick={()=>setReplay(true)}>{t("Relecture historique","Historical replay")}</button>
            {count>1&&<><span>{t("Ajoutez des symboles avec Comparer.","Add symbols with Compare.")}</span>
              {Array.from({length:count},(_,i)=><button key={i} className="fp-swap" aria-pressed={mobile===i} onClick={()=>selectPane(i)}>{i+1}</button>)}</>}
            {a&&a.length===2&&<output>{(a[1].price-a[0].price).toLocaleString(language+"-CA",{maximumFractionDigits:6})} {quote.currency} · {a[0].price?(100*(a[1].price/a[0].price-1)).toLocaleString(language+"-CA",{maximumFractionDigits:4})+" %":"—"} · {Math.floor(Math.abs(a[1].time-a[0].time)/86400)} {t("j","d")} {Math.round(Math.abs(a[1].time-a[0].time)%86400/60)} min</output>}
          </div>
          <div className={`fp-mainGrid ${panel ? "" : "fp-mainGridNoSide"}`}>
            <FocusDrawingToolbar activeTool={activeTool} snapMode={snapMode} drawingsCount={timeframeDrawings.length} selected={selectedDrawing?.timeframe && selectedDrawing.timeframe !== layout.timeframe ? null : selectedDrawing} canUndo={drawingState.past.length > 0} canRedo={drawingState.future.length > 0} language={language} onTool={setActiveTool} onSnap={setSnapMode} onUndo={() => dispatchDrawing({ type: "undo" })} onRedo={() => dispatchDrawing({ type: "redo" })} onDuplicate={() => selectedDrawing && dispatchDrawing({ type: "duplicate", id: selectedDrawing.id })} onToggleLock={()=>edit({locked:!selectedDrawing?.locked})} onToggleHidden={()=>edit({hidden:!selectedDrawing?.hidden})} onDelete={() => selectedDrawing && dispatchDrawing({ type: "delete", id: selectedDrawing.id })} onFibLevels={fib_levels=>edit({fib_levels})} onText={text=>edit({text})} />
            <div className={"fp-linked fp-"+mode} data-pane={mobile}>
            <FocusChart link={link} candles={candles} quote={quote} technicals={snapshot.technicals} chartType={layout.chart_type} timeframe={layout.timeframe} indicators={layout.indicators} drawings={timeframeDrawings} comparisons={comparisons} fundamentalMarkers={[...markers, ...paperMarkers]} activeDrawingTool={activeTool} snapMode={snapMode} language={language} loading={loading} refreshing={refreshing} error={error} onAddDrawing={(drawing) => dispatchDrawing({ type: "add", drawing: { ...drawing, timeframe: layout.timeframe } })} onUpdateDrawing={(id, update) => dispatchDrawing({ type: "update", id, update })} onSelectDrawing={(id) => dispatchDrawing({ type: "select", id })} selectedDrawingId={drawingState.selectedId} onSelectMarker={setSelectedMarker} />
              {secondary.map((style,i)=>{
                const target=layout.comparisons[i],c=comparisons.find(s=>s.symbol===target?.symbol);
                if(target&&!c)return <p key={i}>{target.symbol} · {t("En attente de données","Awaiting data")}</p>;
                return <FocusChart key={i} link={link} candles={c?.candles??candles}
                  quote={c?{symbol:c.symbol,currency:c.symbol.startsWith("^")?"pts":/[:=]/.test(c.symbol)?"FX ?":"CAD",source:t("Historique","History"),delayed:true}:quote}
                  chartType={c?layout.chart_type:style} timeframe={layout.timeframe} indicators={empty} fundamentalMarkers={empty}
                  language={language} loading={loading} refreshing={refreshing} error={null}/>;
              })}
            </div>
            {panel ? <aside className="fp-sidePanel">
              {panel === "indicators" ? <FocusIndicatorPanel indicators={layout.indicators} language={language} onChange={(items) => setLayout({ ...layout, indicators: items })} onClose={() => setPanel(null)} /> : null}
              {panel === "compare" ? <FocusComparePanel ticker={ticker} comparisons={layout.comparisons} language={language} onChange={(items) => setLayout({ ...layout, comparisons: items })} onClose={() => setPanel(null)} /> : null}
              {panel === "alerts" ? <FocusAlertPanel ticker={ticker} price={quote.price} drawings={timeframeDrawings} language={language} onSave={saveAlert} onClose={() => setPanel(null)} /> : null}
              {panel === "layouts" ? <FocusLayoutsPanel language={language} layouts={layouts.filter(l=>l.ticker===route)} currentId={layout.id} onLoad={restore} onCreate={() => { const item = { ...createDefaultFocusLayout(route), id: `layout-${crypto.randomUUID()}`, name: `Focus ${layouts.length + 1}` }; restore(item); }} onDelete={(id) => { const workspace = readLocalWorkspace().data; const next = workspace.focus_layouts.filter((item) => item.id !== id); if (saveWorkspaceField(user?.id, "focus_layouts", next)) setLayouts(next); }} onClose={() => setPanel(null)} /> : null}
              {panel === "strategy" ? <FocusStrategyPanel language={language} strategy={backtestRequest.strategy} parameters={backtestRequest.strategy_parameters} script={backtestRequest.script ?? ""} scripts={scripts} validation={scriptValidation} validating={validating} onStrategy={(strategy) => setBacktestRequest({ ...backtestRequest, strategy })} onParameters={(strategy_parameters) => setBacktestRequest({ ...backtestRequest, strategy_parameters })} onScript={(script) => { setBacktestRequest({ ...backtestRequest, script }); setScriptValidation(null); }} onValidate={validateScript} onSaveScript={saveScript} onLoadScript={(item) => setBacktestRequest({ ...backtestRequest, strategy: "anatole_script", script: item.source })} onRun={runBacktest} onClose={() => setPanel(null)} /> : null}
              {panel === "paper" ? <FocusPaperTrading ticker={ticker} language={language} authenticated={Boolean(user)} account={paperAccount} onAccount={onPaperAccount} /> : null}
            </aside> : null}
          </div>
          <div className="fp-sidePanel" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}><TechnicalSummary technicals={snapshot.technicals} /><KeyLevels technicals={snapshot.technicals} /><FocusFundamentalOverlay enabled={layout.fundamentals_visible} loading={fundamentalsLoading} markers={markers} selected={selectedMarker} language={language} onToggle={() => setLayout({ ...layout, fundamentals_visible: !layout.fundamentals_visible })} onSelect={setSelectedMarker} /></div>
          <div className="fp-inlineActions"><button className="fp-button" type="button" onClick={() => togglePanel("strategy")}><FocusGlyph name="FlaskConical" />Strategy Lab</button><button className="fp-button" type="button" onClick={() => togglePanel("paper")}><FocusGlyph name="WalletCards" />PAPER</button></div>
          <FocusBacktestPanel language={language} request={backtestRequest} result={backtest} loading={backtestLoading} error={backtestError} onChange={setBacktestRequest} onRun={runBacktest} />
          <FocusBottomPanel language={language} account={paperAccount} backtest={backtest} />
        </div>
      )}
    </div>
  );
}
