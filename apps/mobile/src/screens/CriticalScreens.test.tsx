import { render, userEvent, waitFor } from "@testing-library/react-native";
import { router } from "expo-router";

import MarketsScreen from "@/app/(tabs)/markets";
import MoreScreen from "@/app/(tabs)/more";
import PortfolioScreen from "@/app/(tabs)/portfolio";
import TodayScreen from "@/app/(tabs)/today";
import NotificationsScreen from "@/app/notifications";
import { PsychologyScreen } from "@/src/components/psychology/PsychologyScreen";
import StockDetailScreen from "@/app/stock/[ticker]";
import WatchlistScreen from "@/app/watchlist";
import { marketApi } from "@/src/lib/api/market";
import { workspaceApi } from "@/src/lib/api/workspace";

jest.mock("expo-router", () => ({ useNavigation: () => ({ isFocused: () => true, addListener: () => () => undefined }), router: { push: jest.fn(), replace: jest.fn() }, useLocalSearchParams: () => ({ ticker: "RY" }) }));
let mockLanguage = "fr";
jest.mock("@/src/lib/i18n", () => ({ useLocale: () => ({ language: mockLanguage, pick: (fr: string,en: string) => mockLanguage === "fr" ? fr : en, t: (key: string) => key }) }));
jest.mock("@/src/components/ChartWebView", () => {
  const { View } = jest.requireActual("react-native");
  return { ChartWebView: () => <View testID="focus-chart-webview" /> };
});
jest.mock("@/src/hooks/useLiveQuote", () => ({ useLiveQuote: (_ticker: string, quote: unknown) => ({ quote, state: "live" }) }));
jest.mock("@/src/providers/MobileAccountProvider", () => ({
  useMobileAccount: () => ({
    state: "authenticated", user: { email: "mobile@example.com" }, saveWorkspace: jest.fn(),
    workspace: { revision: 1, data: { watchlist: ["RY"], portfolio: [{ symbol: "RY", quantity: 2, average_cost: 100 }], alerts: [], preferences: {}, comparator_symbols: [], focus_layouts: [], focus_scripts: [], terminal_presets: [] } },
  }),
}));
jest.mock("@/src/lib/api/market", () => ({ marketApi: { cockpit: jest.fn(), focus: jest.fn(), stockNews: jest.fn(), watchlist: jest.fn() } }));
jest.mock("@/src/lib/api/workspace", () => ({ workspaceApi: { portfolio: jest.fn() } }));
jest.mock("@/src/lib/api/notifications", () => ({ notificationApi: { feed: jest.fn(), markRead: jest.fn(), markAllRead: jest.fn() } }));

const tile = { ticker: "RY", symbol: "RY.TO", name: "Royal Bank", sector: "Financials", weight: 1, price: 200, change: 2, change_percent: 1, volume: 100, source: "demo", delayed: false, timestamp: "2026-08-30T00:00:00Z" };
const mockQueryData: Record<string, unknown> = {
  cockpit: { universe: "tsx60", weighted_change_percent: 0.5, breadth: { advancers: 35, decliners: 20, unchanged: 5, advance_ratio: 0.64 }, sectors: [{ sector: "Financials", change_percent: 1, weight: 1, advancers: 1, decliners: 0, unchanged: 0 }], constituents: [tile], top_gainers: [tile], top_losers: [], generated_at: "2026-08-30T00:00:00Z", refresh_after_seconds: 45 },
  focus: { quote: { ...tile, currency: "CAD", previous_close: 198, day_high: 202, day_low: 197 }, history: [{ time: "2026-08-29", open: 198, high: 202, low: 197, close: 200, volume: 100 }], technicals: { rsi_14: 55 }, profile: { name: "Royal Bank", sector: "Financials" }, generated_at: "2026-08-30T00:00:00Z" },
  "stock-news": { ticker: "RY", company: "Royal Bank", items: [], status: "ok", detail: null, generated_at: "2026-08-30T00:00:00Z" },
  portfolio: { total_market_value: 400, total_day_pnl: 4, total_day_change_percent: 1, total_unrealized_pnl: 200, sector_allocation: [{ key: "Financials", label: "Financials", value: 400, weight_percent: 100 }], positions: [{ symbol: "RY", ticker: "RY", name: "Royal Bank", quantity: 2, average_cost: 100, price: 200, market_value: 400, unrealized_pnl: 200, unrealized_pnl_percent: 100, day_change_percent: 1 }] },
  notifications: { unread_count: 1, generated_at: "2026-08-30T00:00:00Z", items: [{ id: "n1", kind: "alert", title: "RY", message: "Seuil atteint", severity: "important", symbol: "RY", route: null, created_at: "2026-08-30T00:00:00Z", read_at: null }] },
  watchlist: { tickers: ["RY"], items: [{ ...tile, currency: "CAD", previous_close: 198, day_high: 202, day_low: 197 }], summary: { advancers: 1, decliners: 0, unchanged: 0, average_change_percent: 1 }, generated_at: "2026-08-30T00:00:00Z", refresh_after_seconds: 45 },
};
const mockObservedQueries: { queryKey: unknown[]; enabled?: boolean; queryFn?: (context: { signal: AbortSignal }) => unknown }[] = [];

jest.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey, enabled, queryFn }: { queryKey: unknown[]; enabled?: boolean; queryFn?: (context: { signal: AbortSignal }) => unknown }) => {
    mockObservedQueries.push({ queryKey, enabled, queryFn });
    return { data: mockQueryData[String(queryKey[0])], isLoading: false, isError: false, isRefetching: false, error: null, refetch: jest.fn() };
  },
  useQueryClient: () => ({ cancelQueries: jest.fn() }),
}));

describe("critical native screens", () => {
  beforeEach(() => mockObservedQueries.splice(0));

  it("keeps the staged Terminal query disabled on initial Today render and absent elsewhere", async () => {
    const today = await render(<TodayScreen />);
    expect(mockObservedQueries.find(({ queryKey }) => queryKey[0] === "terminal")?.enabled).toBe(false);
    await today.unmount();
    mockObservedQueries.splice(0);
    const markets = await render(<MarketsScreen />);
    expect(mockObservedQueries.some(({ queryKey }) => queryKey[0] === "terminal")).toBe(false);
    await markets.unmount();
    mockObservedQueries.splice(0);
    const psychology = await render(<PsychologyScreen />);
    expect(mockObservedQueries.map(({ queryKey }) => queryKey))
      .toEqual([["psychology", "participation"], ["psychology"]]);
    await psychology.unmount();
  });

  it("renders the Cockpit mobile heatmap", async () => {
    const view = await render(<MarketsScreen />);
    expect(view.getByTestId("cockpit-heatmap")).toBeTruthy();
    expect(view.getByTestId("cockpit-contributions")).toBeTruthy();
    expect(view.getByText("Panier indicatif · Couverture inconnue")).toBeTruthy();
    expect(view.queryByText("Détails du calcul")).toBeNull();
    expect(view.queryByText("Panier indicatif, hors indice officiel")).toBeNull();
    expect(view.getByTestId("market-heatmap-svg")).toBeTruthy();
    await view.unmount();
  }, 30_000);

  it.each(["fr","en"])("keeps basket units and only a short coverage warning in %s", async language => {
    const original = mockQueryData.cockpit;
    mockLanguage = language;
    mockQueryData.cockpit = {
      ...original as object,
      sectors: [
        { sector: "Financials", weight: 33.27654, change_percent: .6, contribution_pp: .2055, advancers: 21, decliners: 2 },
        { sector: "Energy", weight: 3.3, change_percent: -.4, contribution_pp: -.01, advancers: 0, decliners: 1 },
      ],
      coverage: { requested: 3, completed: 3, valid: 2, missing: 1, carried: 1, zero_weights: 0, unknown_weights: 0,
        used_weight: 36.57654, known_weight: 100, method: "reported", first_session: "2026-12-23",
        last_session: "2026-12-24", latest_weight: 3.3, latest_change_percent: -.4 },
    };
    try {
      const view = await render(<MarketsScreen />);
      const fr = language === "fr";
      const name = fr ? "Détails du calcul" : "Calculation details";
      expect(view.getByText(fr ? /Finance · \+0,21 %/ : /Financials · \+0\.21 %/)).toBeTruthy();
      expect(view.getByText(fr ? /Énergie · -0,01 %/ : /Energy · -0\.01 %/)).toBeTruthy();
      expect(view.getByText(fr ? /Poids 33,28 % · Variation \+0,60 % · 21 ↑/ : /Weight 33\.28 % · Change \+0\.60 % · 21 ↑/)).toBeTruthy();
      expect(view.getByText(fr ? "Séances mixtes · 1 reprise · Panier partiel" : "Mixed sessions · 1 carried · Partial basket")).toBeTruthy();
      expect(view.getByLabelText(fr ? /Séances mixtes · Cotations reprises/ : /Mixed sessions · Carried quotes/)).toBeTruthy();
      expect(view.getByLabelText(fr ? "Finance · Contribution en points de pourcentage · +0,21 %" : "Financials · Contribution in percentage points · +0.21 %")).toBeTruthy();
      expect(view.queryByRole("button", { name })).toBeNull();
      expect(view.queryByText(name)).toBeNull();
      expect(view.queryByText(/2026-12-23 → 2026-12-24|Poids retenu|Included . known/)).toBeNull();
      await view.unmount();
    } finally {
      mockLanguage = "fr";
      mockQueryData.cockpit = original;
    }
  }, 30000);

  it.each(["fr","en"])("labels a simple average next to the score without inventing contributions in %s", async language => {
    const original = mockQueryData.cockpit;
    const fr = language === "fr";
    mockLanguage = language;
    mockQueryData.cockpit = {
      ...original as object, weighted_change_percent: .5,
      sectors: [
        { sector: "Financials", weight: 0, change_percent: 2, contribution_pp: null, advancers: 1, decliners: 0 },
        { sector: "Energy", weight: 0, change_percent: -1, contribution_pp: null, advancers: 0, decliners: 1 },
      ],
      coverage: { method: "unweighted", requested: 2, completed: 2, valid: 2, unknown_weights: 2,
        missing: 0, carried: 0, zero_weights: 0, used_weight: 0, known_weight: 0,
        first_session: "2026-12-24", last_session: "2026-12-24" },
    };
    try {
      const view = await render(<MarketsScreen />);
      const label = view.getByText(fr ? "Moyenne simple – poids indisponibles" : "Simple average – weights unavailable");
      expect(label.parent).toHaveTextContent(fr ? "Moyenne simple – poids indisponibles+0,50 %" : "Simple average – weights unavailable+0.50 %");
      expect(view.getByText(fr ? "Finance · N/D" : "Financials · N/A")).toBeTruthy();
      expect(view.getByText(fr ? "Énergie · N/D" : "Energy · N/A")).toBeTruthy();
      await view.unmount();
    } finally {
      mockLanguage = "fr";
      mockQueryData.cockpit = original;
    }
  }, 30000);

  it("opens Screener and a single psychology-first entry from Markets", async () => {
    jest.mocked(router.push).mockClear();
    const view = await render(<MarketsScreen />);
    const user = userEvent.setup();
    await user.press(view.getByText("Screener"));
    expect(router.push).toHaveBeenCalledWith("/screener");
    expect(view.queryByText("Terminal Pro")).toBeNull();
    expect(view.queryByText("Psychologie")).toBeNull();
    await user.press(view.getByText("Psychologie & Terminal Pro"));
    expect(router.push).not.toHaveBeenCalledWith("/terminal");
    expect(router.push).toHaveBeenCalledWith("/psychology");
    expect(view.queryByText("Bientôt sur mobile. La migration utilisera le même backend que le web.")).toBeNull();
    await view.unmount();
  }, 30_000);

  it("exposes one combined English entry in More and opens psychology first", async () => {
    mockLanguage = "en";
    try {
      jest.mocked(router.push).mockClear();
      const view = await render(<MoreScreen />);
      const user = userEvent.setup();
      expect(view.queryByText("Terminal Pro")).toBeNull();
      expect(view.queryByText("Psychology")).toBeNull();
      await user.press(view.getByText("Psychology & Terminal Pro"));
      expect(router.push).toHaveBeenCalledTimes(1);
      expect(router.push).toHaveBeenCalledWith("/psychology");
      await view.unmount();
    } finally {
      mockLanguage = "fr";
    }
  });

  it("renders the native Focus shell with its specialized chart", async () => {
    const view = await render(<StockDetailScreen />);
    const overview = view.getByTestId("focus-overview-section");
    const valuation = view.getByTestId("focus-valuation-section");
    const news = view.getByTestId("focus-news-section");
    expect(overview).toBeTruthy();
    expect(view.getByTestId("focus-chart-webview")).toBeTruthy();
    expect(view.getByText("RY · LIVE")).toBeTruthy();
    expect(overview.children.indexOf(valuation)).toBeLessThan(overview.children.indexOf(news));
    await view.unmount();
  }, 30_000);

  it("forwards React Query cancellation to stock news", async () => {
    const view = await render(<StockDetailScreen />);
    const stockNews = mockObservedQueries.find(({ queryKey }) => queryKey[0] === "stock-news");
    const controller = new AbortController();

    await stockNews?.queryFn?.({ signal: controller.signal });

    expect(marketApi.stockNews).toHaveBeenCalledWith("RY", "Royal Bank", "fr", controller.signal);
    controller.abort();
    expect(controller.signal.aborted).toBe(true);
    await view.unmount();
  }, 30_000);

  it("preloads Focus Pro once and keeps its bridge state across section switches", async () => {
    const view = await render(<StockDetailScreen />);
    await waitFor(() => expect(view.getAllByTestId("focus-pro-webview")).toHaveLength(1));
    const webview = view.getByTestId("focus-pro-webview");
    const user = userEvent.setup();
    await user.press(view.getByText("Pro"));
    await user.press(view.getByText("Fondamentaux"));
    await user.press(view.getByText("Pro"));
    expect(view.getAllByTestId("focus-pro-webview")).toHaveLength(1);
    expect(view.getByTestId("focus-pro-webview")).toBe(webview);
    await view.unmount();
  }, 30_000);

  it("renders portfolio value and allocation", async () => {
    const view = await render(<PortfolioScreen />);
    expect(view.getByTestId("portfolio-value")).toBeTruthy();
    expect(view.getByTestId("portfolio-allocation")).toBeTruthy();
    const portfolioQueries = mockObservedQueries.filter(({ queryKey }) => queryKey[0] === "portfolio");
    expect(portfolioQueries.map(({ queryKey }) => queryKey[1])).toEqual(["fast", "full"]);
    const controller = new AbortController();
    await portfolioQueries[0]?.queryFn?.({ signal: controller.signal });
    expect(workspaceApi.portfolio).toHaveBeenCalledWith(
      [{ symbol: "RY", quantity: 2, average_cost: 100 }],
      controller.signal,
      true,
    );
    await view.unmount();
  }, 30_000);

  it("renders the account notification feed", async () => {
    const view = await render(<NotificationsScreen />);
    expect(view.getByTestId("notifications-screen")).toBeTruthy();
    expect(view.getByText("Seuil atteint")).toBeTruthy();
    await view.unmount();
  }, 30_000);

  it("renders the synchronized native watchlist", async () => {
    const view = await render(<WatchlistScreen />);
    expect(view.getByTestId("watchlist-screen")).toBeTruthy();
    expect(view.getByText("Royal Bank")).toBeTruthy();
    await view.unmount();
  }, 30_000);
});
