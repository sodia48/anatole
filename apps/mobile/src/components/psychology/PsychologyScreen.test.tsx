import { act, render, userEvent, within } from "@testing-library/react-native";
import { router } from "expo-router";
import { AppState } from "react-native";

import type { PsychologySnapshot } from "@/src/lib/api/types";
import { PsychologyScreen } from "./PsychologyScreen";
import { readingInstant, timestampLabel } from "./readingFormat";

const mockUseQuery = jest.fn();
const mockCancelQueries = jest.fn(async () => undefined);
const mockPsychology = jest.fn();
const mockEconomy = jest.fn();
let appStateHandler: ((state: string) => void) | undefined;
let mockLanguage: "fr" | "en" = "fr";
let refreshError = false;

let mockFocused = true;
jest.mock("expo-router", () => ({ useNavigation: () => ({ isFocused: () => mockFocused, addListener: () => () => undefined }), router: { navigate: jest.fn(), push: jest.fn() } }));
jest.mock("@/src/lib/i18n", () => ({ useLocale: () => ({ language: mockLanguage, pick: (fr: string, en: string) => mockLanguage === "fr" ? fr : en, t: (key: string) => key }) }));
jest.mock("@/src/lib/api/market", () => ({ marketApi: { marketContext: (...args: unknown[]) => mockEconomy(...args), psychology: (...args: unknown[]) => mockPsychology(...args) } }));
jest.mock("@tanstack/react-query", () => ({ useQuery: (options: unknown) => mockUseQuery(options), useQueryClient: () => ({ cancelQueries: mockCancelQueries }) }));

const psychologySnapshot: PsychologySnapshot = {
  score: 67, label: "Confiance", change_20d: 3.5, change_50d: 8.2, volatility_20d: 16.4, advance_ratio: 62,
  components: [
    { key: "breadth", label: "Largeur du marché", score: 70, description: "31 hausses contre 19 baisses." },
    { key: "momentum", label: "Momentum de l’indice", score: 65, description: "Variation observable sur 20 et 50 séances." },
  ],
  generated_at: new Date().toISOString(), refresh_after_seconds: 45, source: "S&P/TSX Composite + largeur du TSX 60",
};

function queryResult() {
  return { data: psychologySnapshot, isLoading: false, isError: refreshError, isRefetching: false, error: refreshError ? new Error("offline") : null, refetch: jest.fn(async () => ({ data: psychologySnapshot })) };
}

describe("mobile market psychology", () => {
  beforeEach(() => {
    mockLanguage = "fr";
    refreshError = false;
    mockUseQuery.mockReset();
    mockUseQuery.mockImplementation(queryResult);
    mockPsychology.mockResolvedValue(psychologySnapshot);
    mockCancelQueries.mockClear();
    jest.mocked(router.push).mockClear();
    mockFocused = true;
    jest.mocked(router.navigate).mockClear();
    jest.spyOn(AppState, "addEventListener").mockImplementation(((_type: string, handler: (state: string) => void) => {
      appStateHandler = handler;
      return { remove: jest.fn() };
    }) as typeof AppState.addEventListener);
  });

  afterEach(() => jest.restoreAllMocks());

  it("uses the psychology endpoint and preserves the backend score, label, KPI, components and source", async () => {
    const view = await render(<PsychologyScreen />);
    const user = userEvent.setup();
    const options = mockUseQuery.mock.calls.at(-1)?.[0];
    expect(options.queryKey).toEqual(["psychology"]);
    const controller = new AbortController();
    await options.queryFn({ signal: controller.signal });
    expect(mockPsychology).toHaveBeenCalledWith(controller.signal);
    expect(view.getByTestId("psychology-gauge")).toBeTruthy();
    expect(view.getByText("67")).toBeTruthy();
    expect(view.getByText("Confiance")).toBeTruthy();
    expect(view.getByText("3,50 %")).toBeTruthy();
    expect(view.getByText("8,20 %")).toBeTruthy();
    expect(view.getByText("16,40 %")).toBeTruthy();
    expect(view.getByText("62,00 %")).toBeTruthy();
    expect(view.getByTestId("psychology-component-breadth")).toBeTruthy();
    expect(view.getByText("31 hausses contre 19 baisses.")).toBeTruthy();
    expect(view.getByText(/S&P\/TSX Composite \+ largeur du TSX 60/)).toBeTruthy();
    await user.press(view.getByTestId("psychology-selected"));
    expect(router.navigate).not.toHaveBeenCalled();
    await user.press(view.getByTestId("psychology-open-terminal"));
    expect(router.navigate).toHaveBeenCalledTimes(1);
    expect(router.navigate).toHaveBeenCalledWith("/terminal");
    await view.unmount();
  });

  it.each(["fr", "en"] as const)("opens the Radar view in one tap without preloading Terminal (%s)", async (language) => {
    mockLanguage = language;
    const view = await render(<PsychologyScreen />);
    const user = userEvent.setup();
    await user.press(view.getByRole("tab", { name: "Radar" }));
    expect(router.navigate).toHaveBeenCalledTimes(1);
    expect(router.navigate).toHaveBeenCalledWith({ pathname: "/terminal", params: { view: "radar" } });
    expect(router.push).not.toHaveBeenCalled();
    expect(mockUseQuery.mock.calls.map(([options]) => options.queryKey))
      .toEqual([["psychology", "participation"], ["psychology"]]);
    await view.unmount();
  });

  it.each(["fr", "en"] as const)("loads economic context on demand, even without a score (%s)", async language => {
    mockLanguage = language;
    const fr = language === "fr";
    const heading = fr ? /Économie canadienne · hors score/ : /Canadian economy · excluded from score/;
    const row = { label: "Canada 2Y", period: "2026-12-29", published: null, source: "BoC", unit: "%", value: 1.234567 };
    mockUseQuery.mockImplementation(({ queryKey }) => queryKey[1] === "economy"
      ? { ...queryResult(), data: { generated_at: new Date().toISOString(), rows: [
          row, { ...row, label: "Zero", value: 0 }, { ...row, label: "Gap", unit: "pp", value: -.004 },
          { ...row, label: "Missing", value: null },
        ] } }
      : { ...queryResult(), data: null, isError: true, error: new Error("503") });
    const view = await render(<PsychologyScreen />);
    expect(view.queryByTestId("psychology-gauge")).toBeNull();
    expect(mockUseQuery.mock.calls.some(([o]) => o.queryKey[1] === "economy")).toBe(false);
    const user = userEvent.setup();
    await user.press(view.getByRole("button", { name: heading }));
    const options = mockUseQuery.mock.calls.find(([o]) => o.queryKey[1] === "economy")?.[0];
    expect(options.queryKey).toEqual(["psychology", "economy", language]);
    const signal = new AbortController().signal;
    await options.queryFn({ signal });
    expect(mockEconomy).toHaveBeenCalledWith(language, signal);
    expect(view.getByText("Zero · 0 %")).toBeTruthy();
    expect(view.getByText(fr ? "Gap · −<0,01 pp" : "Gap · −<0.01 pp")).toBeTruthy();
    expect(view.getByText(fr ? "Missing · N/D" : "Missing · N/A")).toBeTruthy();
    await user.press(view.getByText(fr ? "Canada 2Y · 1,23 %" : "Canada 2Y · 1.23 %"));
    expect(view.getByText(fr ? /1,234567 % · Diffusion N\/D/ : /1.234567 % · Released N\/A/)).toBeTruthy();
    await user.press(view.getByRole("button", { name: heading }));
    expect(view.queryByText(/Canada 2Y/)).toBeNull();
    await view.unmount();
  });

  it.each(["fr", "en"] as const)("shows a separate synthetic basket and its scope (%s)", async language => {
    mockLanguage = language;
    const fr = language === "fr";
    const reading = {
      demo: false, generated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 89_000).toISOString(),
      three_months: { start: "2026-10-01", session: "2026-12-29", closed: true, valid: 200, requested: 206,
        advancers: 90, decliners: 100, unchanged: 10, score: 47.5, realized_volatility_pct: 12.3456, volatility_valid: 200 },
      four_weeks: { start: "2026-11-27", session: "2026-12-29", closed: true, valid: 204, requested: 206,
        advancers: 120, decliners: 80, unchanged: 4, score: 12200 / 204, realized_volatility_pct: 0, volatility_valid: 200 },
      day: { start: null, session: "2026-12-29", closed: true, valid: 204, requested: 206,
        advancers: 0, decliners: 0, unchanged: 204, score: 50 },
    };
    let failed = false;
    mockUseQuery.mockImplementation(({ queryKey }) => queryKey[1] === "participation"
      ? { ...queryResult(), data: reading, isError: failed }
      : { ...queryResult(), data: undefined, isError: true });
    const view = await render(<PsychologyScreen />);
    const card = view.getByTestId("anatole-basket");
    expect(within(card).getByRole("button", { name: fr ? /3 mois · 60 séances/ : /3 months · 60 sessions/, selected: true })).toBeTruthy();
    expect(within(card).getByText(fr ? "47,5 / 100" : "47.5 / 100")).toBeTruthy();
    expect(within(card).getByText("2026-10-01 – 2026-12-29")).toBeTruthy();
    expect(within(card).getByText(fr ? "Couverture partielle 200/206" : "Partial coverage 200/206")).toBeTruthy();
    const volatility = () => within(card).getByTestId("basket-volatility");
    expect(within(volatility()).getByText(fr ? "Volatilité réalisée Anatole · 12,35 % (n=200)" : "Anatole realized volatility · 12.35 % (n=200)")).toBeTruthy();
    expect(volatility()).toHaveTextContent(fr ? /équipondéré.*√252.*hors score/ : /equal weights.*√252.*excluded from score/);
    for (const invalid of [null, -1, Infinity, NaN]) {
      Object.assign(reading.three_months, { realized_volatility_pct: invalid });
      await view.rerender(<PsychologyScreen />);
      expect(within(volatility()).getByText(fr ? "Volatilité réalisée Anatole · N/D" : "Anatole realized volatility · N/A")).toBeTruthy();
      expect(within(card).getByText(fr ? "47,5 / 100" : "47.5 / 100")).toBeTruthy();
    }
    expect(card).toHaveTextContent(/XIC.*61.*CAD/);
    await userEvent.setup().press(within(card).getByRole("button", { name: fr ? /4 semaines/ : /4 weeks/ }));
    expect(card).toHaveTextContent(/XIC.*21.*CAD/);
    expect(within(volatility()).getByText(fr ? "Volatilité réalisée Anatole · 0 % (n=200)" : "Anatole realized volatility · 0 % (n=200)")).toBeTruthy();
    expect(within(card).getByText(fr ? "59,8 / 100" : "59.8 / 100")).toBeTruthy();
    expect(within(card).getByText(fr ? "Couverture partielle 204/206" : "Partial coverage 204/206")).toBeTruthy();
    expect(within(card).getByText("2026-11-27 – 2026-12-29")).toBeTruthy();
    await userEvent.setup().press(view.getByRole("button", { name: fr ? "1 jour" : "1 day" }));
    expect(within(card).getByText("50 / 100")).toBeTruthy();
    expect(within(card).queryByTestId("basket-volatility")).toBeNull();
    expect(within(card).getByText(fr ? "Dernière séance terminée · 2026-12-29" : "Last completed session · 2026-12-29")).toBeTruthy();
    await userEvent.setup().press(view.getByRole("button", { name: fr ? /4 semaines/ : /4 weeks/ }));
    expect(view.queryByTestId("psychology-gauge")).toBeNull();
    await userEvent.setup().press(view.getByRole("button", { name: fr ? /Comment lire/ : /How to read/ }));
    expect(card).toHaveTextContent(/95.*TSX 60/);
    Object.assign(reading.four_weeks, { score: 0, advancers: 0, decliners: 204, unchanged: 0 });
    await view.rerender(<PsychologyScreen />);
    expect(within(card).getByText("0 / 100")).toBeTruthy();
    Object.assign(reading.four_weeks, { score: null, valid: 0 });
    await view.rerender(<PsychologyScreen />);
    expect(card).toHaveTextContent(fr ? /Historique ajusté/ : /Insufficient verified/);
    expect(within(card).getByText(fr ? "Couverture partielle 0/206" : "Partial coverage 0/206")).toBeTruthy();
    expect(within(card).getByText(fr ? "N/D / 100" : "N/A / 100")).toBeTruthy();
    failed = true;
    await view.rerender(<PsychologyScreen />);
    expect(within(card).getByText(fr ? "N/D / 100" : "N/A / 100")).toBeTruthy();
    expect(within(card).queryByText(/204.206/)).toBeNull();
    await view.unmount();
  });

  it.each(["fr", "en"] as const)("never substitutes a shorter period for missing or insufficient 60-session coverage (%s)", async language => {
    mockLanguage = language;
    const fr = language === "fr";
    const reading = {
      demo: false, generated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 89_000).toISOString(),
      four_weeks: { start: "2026-11-27", session: "2026-12-29", closed: true, valid: 200, requested: 200,
        advancers: 0, decliners: 0, unchanged: 200, score: 50 },
      day: { start: null, session: "2026-12-29", closed: true, valid: 200, requested: 200,
        advancers: 200, decliners: 0, unchanged: 0, score: 100 },
    };
    mockUseQuery.mockImplementation(({ queryKey }) => queryKey[1] === "participation"
      ? { ...queryResult(), data: reading } : queryResult());
    const view = await render(<PsychologyScreen />);
    const card = within(view.getByTestId("anatole-basket"));
    expect(card.getByText(fr ? "N/D / 100" : "N/A / 100")).toBeTruthy();
    expect(card.queryByText(/2026-11-27/)).toBeNull();
    Object.assign(reading, { three_months: { start: "2026-10-01", session: "2026-12-29", closed: true,
      valid: 189, requested: 200, score: null } });
    await view.rerender(<PsychologyScreen />);
    expect(card.getByText(fr ? "N/D / 100" : "N/A / 100")).toBeTruthy();
    expect(card.getByText(/189\/200/)).toBeTruthy();
    expect(card.getByText("2026-10-01 – 2026-12-29")).toBeTruthy();
    await userEvent.setup().press(card.getByRole("button", { name: fr ? /4 semaines/ : /4 weeks/ }));
    expect(card.getByText("50 / 100")).toBeTruthy();
    expect(within(card.getByTestId("basket-volatility")).getByText(fr ? "Volatilité réalisée Anatole · N/D" : "Anatole realized volatility · N/A")).toBeTruthy();
    await userEvent.setup().press(card.getByRole("button", { name: fr ? /3 mois/ : /3 months/ }));
    expect(card.getByText(fr ? "N/D / 100" : "N/A / 100")).toBeTruthy();
    await view.unmount();
  });

  it("does not expose the panel when disabled", async () => {
    mockUseQuery.mockImplementation(({ queryKey }) => queryKey[1] === "participation"
      ? { ...queryResult(), data: null } : queryResult());
    const view = await render(<PsychologyScreen />);
    await act(async () => { appStateHandler?.("active"); });
    expect(mockUseQuery.mock.calls.at(-2)?.[0]).toMatchObject({ queryKey: ["psychology", "participation"], enabled: true });
    expect(view.queryByTestId("anatole-basket")).toBeNull();
    expect(mockUseQuery.mock.calls.at(-2)?.[0].refetchInterval({ state: { data: null } })).toBe(false);
    expect(view.getByTestId("psychology-gauge")).toBeTruthy();
    await view.unmount();
  });

  it("clears the reading but keeps polling on 503, then hides and stops on rollback", async () => {
    const reading = {
      demo: false, generated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 89_000).toISOString(),
      three_months: { start: "2026-10-01", session: "2026-12-29", closed: true, valid: 200, requested: 200,
        advancers: 0, decliners: 0, unchanged: 200, score: 50, realized_volatility_pct: 12.34 },
    };
    let data: typeof reading | null = reading;
    let isError = false;
    mockUseQuery.mockImplementation(({ queryKey }) => queryKey[1] === "participation"
      ? { ...queryResult(), data, isError, error: isError ? { status: 503 } : null } : queryResult());
    const view = await render(<PsychologyScreen />);
    await act(async () => { appStateHandler?.("active"); });
    expect(mockUseQuery.mock.calls.at(-2)?.[0]).toMatchObject({ queryKey: ["psychology", "participation"], enabled: true });
    const card = () => within(view.getByTestId("anatole-basket"));
    const interval = () => mockUseQuery.mock.calls.at(-2)?.[0].refetchInterval({ state: { data, status: isError ? "error" : "success" } });
    expect(card().getByText("50 / 100")).toBeTruthy();
    expect(card().getByText(/12,34 %/)).toBeTruthy();
    isError = true; // React Query retains the preceding data on a failed refetch.
    await view.rerender(<PsychologyScreen />);
    expect(card().getByText("N/D / 100")).toBeTruthy();
    expect(card().queryByText(/50 \/ 100|12,34 %|200\/200/)).toBeNull();
    expect(interval()).toBe(30_000);
    isError = false;
    await view.rerender(<PsychologyScreen />);
    expect(card().getByText("50 / 100")).toBeTruthy();
    data = null; // Both HTTP 404 and HTTP 200 disabled normalize to null.
    await view.rerender(<PsychologyScreen />);
    expect(view.queryByTestId("anatole-basket")).toBeNull();
    expect(interval()).toBe(false);
    expect(view.getByTestId("psychology-gauge")).toBeTruthy();
    await view.unmount();
  });

  it.each([false, true])("expires a short-lived basket without the index expiring (background=%s)", async background => {
    jest.useFakeTimers();
    try {
      const reading = {
        demo: false, generated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 1200).toISOString(),
        three_months: { start: "2026-10-01", session: "2026-12-29", closed: true, valid: 200, requested: 200,
          advancers: 0, decliners: 0, unchanged: 200, score: 50 },
      };
      mockUseQuery.mockImplementation(({ queryKey }) => queryKey[1] === "participation"
        ? { ...queryResult(), data: reading } : queryResult());
      const view = await render(<PsychologyScreen />);
      await act(async () => { appStateHandler?.("active"); });
      expect(mockUseQuery.mock.calls.at(-2)?.[0]).toMatchObject({
        queryKey: ["psychology", "participation"], enabled: true, retry: false,
      });
      const interval = mockUseQuery.mock.calls.at(-2)?.[0].refetchInterval;
      expect(interval({ state: { data: reading } })).toBe(30_000);
      expect(interval({ state: { data: null } })).toBe(false);
      await act(async () => { jest.advanceTimersByTime(1199); });
      expect(within(view.getByTestId("anatole-basket")).getByText("50 / 100")).toBeTruthy();
      if (background) await act(async () => { appStateHandler?.("background"); });
      await act(async () => { jest.advanceTimersByTime(1); });
      if (background) await act(async () => { appStateHandler?.("active"); });
      expect(within(view.getByTestId("anatole-basket")).getByText("N/D / 100")).toBeTruthy();
      expect(view.getByTestId("psychology-gauge")).toBeTruthy();
      await view.unmount();
    } finally {
      jest.useRealTimers();
    }
  });

  it("renders deterministic English UI while keeping the backend index semantics", async () => {
    mockLanguage = "en";
    const view = await render(<PsychologyScreen />);
    expect(view.getByText("MARKET PSYCHOLOGY")).toBeTruthy();
    expect(view.getByText("ANATOLE CANADA INDEX")).toBeTruthy();
    expect(view.getByText("Confidence")).toBeTruthy();
    expect(view.getByText("Market breadth")).toBeTruthy();
    expect(view.getByText("62% of TSX 60 securities are advancing.")).toBeTruthy();
    await view.unmount();
  });

  it("distinguishes the Composite and TSX 60 sessions, stale data and tiny changes", async () => {
    mockUseQuery.mockReturnValue({ ...queryResult(), data: { ...psychologySnapshot,
      stale: true, stale_reason: "refreshing", index_session: "2026-08-31", breadth_session: "2026-09-01",
      change_20d: -0.0004, change_50d: 0.0004, volatility_20d: 0 } });
    const view = await render(<PsychologyScreen />);
    expect(view.getByTestId("psychology-freshness")).toHaveTextContent(/Relevé précédent.*Séance de l’indice · 2026-08-31.*Largeur TSX 60 · 2026-09-01/);
    expect(view.getByText("−<0,01 %")).toBeTruthy();
    expect(view.getByText("+<0,01 %")).toBeTruthy();
    expect(view.getByText("0,00 %")).toBeTruthy();
    await view.unmount();
  });

  it("labels an English demo with no observation instead of using generation time", async () => {
    mockLanguage = "en";
    mockUseQuery.mockReturnValue({ ...queryResult(), data: { ...psychologySnapshot, source: "DEMO", stale: true, stale_reason: "unavailable" } });
    const view = await render(<PsychologyScreen />);
    expect(view.getByTestId("psychology-freshness")).toHaveTextContent(/Demo.*Latest available data.*Index session · N\/A.*TSX 60 breadth · N\/A/);
    expect(mockUseQuery.mock.calls.at(-1)?.[0].refetchInterval({ state: { data: { stale_reason: "unavailable" } } })).toBe(false);
    await view.unmount();
  });

  it("suspends the psychology observer on blur and resumes on focus without cancelling shared requests", async () => {
    mockFocused = false;
    const view = await render(<PsychologyScreen />);
    await act(async () => { appStateHandler?.("active"); });
    const current = () => mockUseQuery.mock.calls.at(-1)?.[0];
    expect(current()).toMatchObject({ enabled: false, subscribed: false });
    expect(current().refetchInterval({ state: { data: psychologySnapshot } })).toBe(false);
    mockFocused = true;
    await view.rerender(<PsychologyScreen />);
    expect(current().enabled).toBe(true);
    mockFocused = false;
    await view.rerender(<PsychologyScreen />);
    expect(current().enabled).toBe(false);
    expect(mockCancelQueries).not.toHaveBeenCalled();
    await view.unmount();
  });

  it("keeps calendar days stable and rejects impossible or local-only instants", () => {
    for (const language of ["fr", "en"] as const) {
      const na = language === "fr" ? "N/D" : "N/A";
      expect(timestampLabel("2026-12-24", language)).toBe("2026-12-24");
      expect(readingInstant("2026-12-24")).toBeNaN();
      for (const invalid of ["2026-02-31T18:00:00Z", "2026-12-24T18:00:00"]) {
        expect(timestampLabel(invalid, language)).toBe(na);
        expect(readingInstant(invalid)).toBeNaN();
      }
      for (const [utc, local] of [
        ["2026-12-29T15:00:00Z", "2026-12-29T10:00:00-05:00"],
        ["2026-07-10T14:00:00Z", "2026-07-10T10:00:00-04:00"],
      ] as const) {
        const text = timestampLabel(utc, language);
        expect(text).toEqual(timestampLabel(local, language));
        expect(text).toMatch(language === "fr" ? /10.*00.* HE$/ : /10:00.* ET$/);
      }
    }
  });

  it.each([false, true])("expires at original generation plus 30 minutes, background=%s", async background => {
    jest.useFakeTimers();
    try {
      const now = Date.parse("2026-12-29T15:00:00Z");
      jest.setSystemTime(now);
      mockUseQuery.mockReturnValue({ ...queryResult(), isError: true, data: {
        ...psychologySnapshot, generated_at: new Date(now - 1_799_000).toISOString(),
      } });
      const view = await render(<PsychologyScreen />);
      await act(async () => { appStateHandler?.("active"); });
      await act(async () => { jest.advanceTimersByTime(999); });
      expect(view.getByTestId("psychology-gauge")).toBeTruthy();
      if (background) await act(async () => { appStateHandler?.("background"); });
      await act(async () => { jest.advanceTimersByTime(1); });
      if (background) await act(async () => { appStateHandler?.("active"); });
      expect(view.queryByTestId("psychology-gauge")).toBeNull();
      await view.unmount();
    } finally {
      jest.useRealTimers();
    }
  });

  it("keeps stale data and cancels refresh in background", async () => {
    refreshError = true;
    const view = await render(<PsychologyScreen />);
    expect(view.getByText("Dernières données disponibles")).toBeTruthy();
    expect(view.getByText("Confiance")).toBeTruthy();
    await act(async () => { appStateHandler?.("active"); });
    let options = mockUseQuery.mock.calls.at(-1)?.[0];
    expect(options).toMatchObject({ enabled: true, subscribed: true, retry: false });
    expect(options.refetchInterval({ state: { data: psychologySnapshot, status: "error" } })).toBe(false);
    expect(options.refetchInterval({ state: { data: psychologySnapshot } })).toBe(45_000);
    await act(async () => { appStateHandler?.("background"); });
    options = mockUseQuery.mock.calls.at(-1)?.[0];
    expect(options.refetchInterval({ state: { data: psychologySnapshot } })).toBe(false);
    expect(options.enabled).toBe(false);
    expect(mockCancelQueries).toHaveBeenCalledWith({ queryKey: ["psychology"] });
    await view.unmount();
  });
  it("does not display an expired reading retained by a failed query", async () => {
    mockUseQuery.mockReturnValue({ ...queryResult(), isError: true, data: { ...psychologySnapshot,
      generated_at: new Date(Date.now() - 1_800_001).toISOString() } });
    const view = await render(<PsychologyScreen />);
    expect(view.queryByTestId("psychology-freshness")).toBeNull();
    await view.unmount();
  });
});
