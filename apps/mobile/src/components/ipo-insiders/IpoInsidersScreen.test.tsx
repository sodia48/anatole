import { act, fireEvent, render, userEvent } from "@testing-library/react-native";
import { router } from "expo-router";
import { AppState, Linking } from "react-native";

import { IpoInsidersScreen } from "./IpoInsidersScreen";

const mockUseQuery = jest.fn();
const mockCancelQueries = jest.fn(async () => undefined);
const mockIpo = jest.fn();
const mockInsiders = jest.fn();
let appStateHandler: ((state: string) => void) | undefined;

jest.mock("expo-router", () => ({ router: { push: jest.fn() } }));
let mockEnglish = false;
jest.mock("@/src/lib/i18n", () => ({ useLocale: () => ({
  language: mockEnglish ? "en" : "fr", pick: (fr: string, en: string) => mockEnglish ? en : fr, t: (key: string) => key,
}) }));
jest.mock("@/src/lib/api/market", () => ({ marketApi: { ipo: (...args: unknown[]) => mockIpo(...args), insiders: (...args: unknown[]) => mockInsiders(...args) } }));
jest.mock("@tanstack/react-query", () => ({ useQuery: (options: unknown) => mockUseQuery(options), useQueryClient: () => ({ cancelQueries: mockCancelQueries }) }));

const ipoSnapshot = {
  items: [{ id: "ipo-1", event_date: "2026-09-15T12:00:00Z", company: "Maple Corp", symbol: "MAP", symbols: ["MAP"], exchange: "TSX", country: "Canada", event_type: "Nouvelle inscription", status: "À venir", instrument_type: "company", instrument_label: "Société", source_name: "TSX", source_url: "https://tsx.example/map", official: true, confidence_score: 100, focus_available: true, offer_price: 12, offer_price_low: null, offer_price_high: null, offer_currency: "CAD", offer_price_status: "final", offer_price_label: "Prix IPO final", price_source_url: null }],
  summary: { total: 1, canada: 1, united_states: 0, companies: 1, newly_listed: 1, regulatory_filings: 0 }, sources: [{ source: "TSX", status: "available", count: 1, detail: null, url: "https://tsx.example" }], generated_at: new Date().toISOString(), refresh_after_seconds: 1800, message: null,
};

const insiderSnapshot = {
  trades: [{ id: "trade-1", ticker: "RY", company: "Royal Bank", market: "Canada", insider_name: "Jane Doe", role: "Director", transaction_type: "buy", transaction_label: "Achat", transaction_code: "P", trade_date: "2026-08-28", filing_date: "2026-08-29", shares: 1000, price: 200, value: 200000, holdings_after: 5000, ownership: "Direct", unusual: true, source_name: "Finnhub", source_url: "https://example.com", official_verification_url: "https://official.example/ry", official_source: false }],
  summary: { transactions: 1, companies: 1, buys: 1, sells: 0, grants_and_exercises: 0, buy_value: 200000, sell_value: 0, net_value: 200000, buy_ratio_percent: 100, unusual_transactions: 1 }, sources: [{ source: "Finnhub", status: "available", count: 1, detail: null, url: "https://example.com" }], market: "Canada", requested_ticker: null, scanned_symbols: 8, generated_at: "2026-08-31T12:00:00Z", refresh_after_seconds: 900, message: null,
};

ipoSnapshot.items.push({
  ...ipoSnapshot.items[0]!,
  id: "ipo-2",
  company: "Maple Two",
  symbol: "MAP2",
  symbols: ["MAP2"],
  source_url: "https://tsx.example/map2",
  focus_available: false,
});
insiderSnapshot.trades.push({ ...insiderSnapshot.trades[0]! });

let currentInsiders: any = insiderSnapshot;

function resultFor(options: { queryKey: unknown[]; enabled?: boolean }) {
  const key = String(options.queryKey[0]);
  const data = key === "ipo" ? ipoSnapshot : options.queryKey[1] === "enriched" && options.enabled === false ? undefined : currentInsiders;
  return { data, isLoading: false, isError: false, isSuccess: true, isFetching: false, isRefetching: false, error: null, refetch: jest.fn(async () => ({ data })) };
}

describe("mobile IPO and insider radar", () => {
  beforeEach(() => {
    currentInsiders = insiderSnapshot;
    mockUseQuery.mockReset();
    mockUseQuery.mockImplementation(resultFor);
    mockCancelQueries.mockClear();
    mockIpo.mockResolvedValue(ipoSnapshot);
    mockInsiders.mockResolvedValue(insiderSnapshot);
    jest.mocked(router.push).mockClear();
    jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    jest.spyOn(AppState, "addEventListener").mockImplementation(((_type: string, handler: (state: string) => void) => {
      appStateHandler = handler;
      return { remove: jest.fn() };
    }) as typeof AppState.addEventListener);
  });

  afterEach(() => {
    mockEnglish = false;
    jest.restoreAllMocks();
  });

  it.each(["fr", "en"])("shows staged IPO prices and precise filing amounts on demand in %s", async language => {
    const fr = language === "fr";
    mockEnglish = !fr;
    const stamp = new Date().toISOString();
    const row = { ...ipoSnapshot.items[0]!, offer_price:1.234567, offer_currency:" USD " };
    mockUseQuery.mockImplementation(options => {
      const state = resultFor(options);
      return options.queryKey[0] === "ipo" ? { ...state, data:{ ...ipoSnapshot, items:[row], generated_at:stamp,
        sources:["TMX","SEC S-1","SEC F-1"].map(source=>({ source, status:"available", count:1, verified_at:stamp })) } } : state;
    });
    const trade = { ...insiderSnapshot.trades[0]!, shares:0.004, holdings_after:1.23456, price:-0.004,
      price_currency:" ", value:1_935_000.12345, value_currency:"CAD",
      market_price_ranges:[{listing:"FXT",low:1.23456,high:2,currency:"USD"}] };
    currentInsiders = { ...insiderSnapshot, generated_at:stamp, trades:[trade],
      summary:{ ...insiderSnapshot.summary, buy_value:78123, buy_value_currency:" ", buy_ratio_percent:0.004 } };
    const view = await render(<IpoInsidersScreen />);
    const user = userEvent.setup();
    const toggle = () => view.getByRole("switch",{name:fr ? "Valeurs exactes":"Exact values"});
    expect(view.getByText(fr?"1,23 USD":"1.23 USD")).toBeTruthy();
    expect(view.getByText(fr?"Prix IPO final":"Final IPO price")).toBeTruthy();
    await user.press(toggle());
    expect(view.getByText(fr?"1,234567 USD":"1.234567 USD")).toBeTruthy();
    expect(view.getByText("Source : TSX")).toBeTruthy();
    await user.press(view.getByTestId("insiders-tab"));
    expect(view.getByText(fr?"<0,01 actions":"<0.01 shares")).toBeTruthy();
    expect(view.getByText(fr?/−<0,01 — devise non fournie/:/−<0.01 — currency unavailable/)).toBeTruthy();
    expect(view.getByText(fr?"<0,01 %":"<0.01 %")).toBeTruthy();
    expect(view.getByText(fr?"FXT: 1,23–2,00 USD":"FXT: 1.23–2.00 USD")).toBeTruthy();
    expect(view.queryByText(/78.123/)).toBeNull();
    await user.press(toggle());
    expect(view.getByText(fr?"0,004 actions":"0.004 shares")).toBeTruthy();
    expect(view.getByText(fr?/1,23456$/:/1\.23456$/)).toBeTruthy();
    expect(view.getByText(fr?/1\s935\s000,12345 CAD/:/1,935,000\.12345 CAD/)).toBeTruthy();
    expect(view.queryByText(/78.123/)).toBeNull();
    expect(mockInsiders).not.toHaveBeenCalled();
    expect(mockIpo).not.toHaveBeenCalled();
    expect(Linking.openURL).not.toHaveBeenCalled();
    await user.press(toggle());
    expect(view.getByText(fr?"<0,01 actions":"<0.01 shares")).toBeTruthy();
  });

  it("distinguishes an English partial source from a verified zero", async () => {
    mockEnglish = true;
    let incomplete = true;
    const stamp = new Date().toISOString();
    mockUseQuery.mockImplementation(options => {
      const state = resultFor(options);
      if (options.queryKey[0] !== "ipo") return state;
      return { ...state, data: { ...ipoSnapshot, generated_at: stamp, items: [],
        summary: { total: 0, canada: 0, united_states: 0, newly_listed: 0, regulatory_filings: 0, companies: 0 },
        sources: ["TMX", "SEC S-1", "SEC F-1"].map((source, i) => ({
          source, count: 0, status: "available", verified_at: incomplete && i === 1 ? null : stamp,
        })),
      }};
    });
    const view = await render(<IpoInsidersScreen />);
    expect(view.getByText("Sources unavailable")).toBeTruthy();
    expect(view.getByText(/SEC S-1 · Unavailable/)).toBeTruthy();
    expect(view.queryByText("0")).toBeNull();
    await fireEvent.changeText(view.getByPlaceholderText("Symbol or company"), "Maple");
    incomplete = false;
    await view.rerender(<IpoInsidersScreen />);
    expect(view.getByText(/Snapshot ·/)).toBeTruthy();
    expect(view.getAllByText("0")).toHaveLength(6);
    expect(view.getByDisplayValue("Maple")).toBeTruthy();
  });

  it.each([true, false])("expires old query data without a false zero and preserves search (retained=%s)", async wasRetained => {
    jest.useFakeTimers();
    try {
      const start = Date.now();
      const stamp = new Date(start).toISOString();
      jest.setSystemTime(start + 359 * 60000);
      let retained = true;
      mockUseQuery.mockImplementation(options => {
        const state = resultFor(options);
        if (options.queryKey[0] !== "ipo") return state;
        const checked = retained ? stamp : new Date(Date.now()).toISOString();
        return { ...state, data: { ...ipoSnapshot, generated_at: checked, retained: wasRetained && retained,
          sources: [{ source: "TMX", status: "available", count: 1, verified_at: checked }],
          prices_pending: wasRetained && retained ? 2 : 0,
        }};
      });
      const view = await render(<IpoInsidersScreen />);
      if (wasRetained) expect(view.getByText(/Dernière liste complète/)).toBeTruthy();
      expect(view.queryByText(/Prix en vérification/)).toBeNull();
      await fireEvent.changeText(view.getByPlaceholderText("Symbole ou société"), "Maple");
      expect(view.getByText("Maple Corp")).toBeTruthy();
      await act(async () => { jest.advanceTimersByTime(61000); });
      expect(view.queryByText("Maple Corp")).toBeNull();
      expect(view.getByText("Sources indisponibles")).toBeTruthy();
      expect(view.queryByText("0")).toBeNull();
      retained = false;
      await view.rerender(<IpoInsidersScreen />);
      expect(view.getByText("Maple Corp")).toBeTruthy();
      expect(view.getByDisplayValue("Maple")).toBeTruthy();
    } finally { jest.useRealTimers(); }
  });

  it("renders IPOs, then applies the complete progressive insider flow", async () => {
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => undefined);
    const view = await render(<IpoInsidersScreen />);
    const user = userEvent.setup();
    expect(new Set(ipoSnapshot.items.map((item) => item.id)).size).toBe(ipoSnapshot.items.length);
    expect(view.getByTestId("ipo-card-ipo-1")).toBeTruthy();
    expect(view.getByTestId("ipo-card-ipo-2")).toBeTruthy();
    expect(view.getByText("Maple Corp")).toBeTruthy();
    expect(view.getAllByText(/12,00/)).toHaveLength(2);
    expect(view.getAllByText("Source : TSX")).toHaveLength(2);
    await user.press(view.getByTestId("ipo-focus-MAP"));
    expect(router.push).toHaveBeenCalledWith({ pathname: "/focus/[ticker]", params: { ticker: "MAP" } });
    await user.press(view.getByTestId("ipo-source-ipo-1"));
    expect(Linking.openURL).toHaveBeenCalledWith("https://tsx.example/map");
    await user.press(view.getByTestId("insiders-tab"));
    expect(view.getAllByTestId("insider-card-trade-1")).toHaveLength(1);
    expect(consoleError.mock.calls.flat().join(" ")).not.toMatch(/same key|duplicate key/i);
    expect(view.getByText("Royal Bank")).toBeTruthy();
    expect(view.getByText("Donnée : Finnhub")).toBeTruthy();
    expect(view.getByText(/Prix déclaré: 200,00 — devise non fournie/)).toBeTruthy();
    expect(view.getByText(/Transaction: 28 août 2026/)).toBeTruthy();
    expect(view.getByText(/Dépôt: 29 août 2026/)).toBeTruthy();
    const previewOptions = mockUseQuery.mock.calls.map(([value]) => value).find((value) => value.queryKey?.[1] === "preview");
    const previewController = new AbortController();
    await previewOptions.queryFn({ signal: previewController.signal });
    expect(mockInsiders).toHaveBeenCalledWith(expect.objectContaining({ market: "canada", days: 180, scanLimit: 8 }), previewController.signal);

    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 750)); });
    const enrichedOptions = mockUseQuery.mock.calls.map(([value]) => value).filter((value) => value.queryKey?.[1] === "enriched").at(-1);
    expect(enrichedOptions.enabled).toBe(true);
    await enrichedOptions.queryFn({ signal: previewController.signal });
    expect(mockInsiders).toHaveBeenCalledWith(expect.objectContaining({ scanLimit: 24 }), previewController.signal);

    await user.press(view.getByTestId("insider-focus-RY"));
    expect(router.push).toHaveBeenCalledWith({ pathname: "/focus/[ticker]", params: { ticker: "RY" } });
    fireEvent.press(view.getByTestId("insider-source-trade-1"));
    expect(Linking.openURL).toHaveBeenCalledWith("https://official.example/ry");
    await user.press(view.getByTestId("insider-market-us"));
    const usPreview = mockUseQuery.mock.calls.map(([value]) => value).filter((value) => value.queryKey?.[1] === "preview" && value.queryKey?.[2] === "us").at(-1);
    await usPreview.queryFn({ signal: previewController.signal });
    expect(mockInsiders).toHaveBeenCalledWith(expect.objectContaining({ market: "us", scanLimit: 10 }), previewController.signal);
    await user.press(view.getByTestId("insider-days-30"));
    await user.press(view.getByTestId("insider-type-sell"));
    expect(view.getByTestId("insider-type-sell").props.accessibilityState.selected).toBe(true);
    fireEvent.changeText(view.getByPlaceholderText("RY"), "RY");
    await user.press(view.getByTestId("insider-ticker-submit"));
    const tickerPreview = mockUseQuery.mock.calls.map(([value]) => value).filter((value) => value.queryKey?.[1] === "preview" && value.queryKey?.[4] === "RY").at(-1);
    await tickerPreview.queryFn({ signal: previewController.signal });
    expect(mockInsiders).toHaveBeenCalledWith(expect.objectContaining({ ticker: "RY", scanLimit: 1 }), previewController.signal);
    act(() => appStateHandler?.("background"));
    expect(mockCancelQueries).toHaveBeenCalledWith({ queryKey: ["insiders"] });
    await view.unmount();
  });
});
