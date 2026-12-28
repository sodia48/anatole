import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { router } from "expo-router";
import { Linking } from "react-native";
import Funds from "@/app/etf";
import MutualFundScreen from "@/app/fund/[code]";
import { toggleCode } from "@/src/components/funds/FundComparison";
import { FundLink, PeriodPicker, webFundUrl } from "@/src/components/funds/FundUi";
import { fundsApi, type FundWindow } from "@/src/lib/api/funds";
import { setActiveMobileTheme } from "@/src/theme/palettes";

const mockRequest = jest.fn();
let mockCode = "ABC123";
let mockLanguage = "fr";

jest.mock("expo-router", () => ({
  router: { push: jest.fn(), setParams: jest.fn() },
  useLocalSearchParams: () => ({ code: mockCode }),
}));
jest.mock("expo-constants", () => ({ expoConfig: { extra: { webUrl: "https://web.example/" } } }));
jest.mock("@/src/lib/i18n", () => ({ useLocale: () => ({
  language: mockLanguage, pick: (fr: string, en: string) => mockLanguage === "fr" ? fr : en,
  t: (key: string) => key,
}) }));
jest.mock("@/src/lib/api/base", () => ({
  apiRequest: (...args: unknown[]) => mockRequest(...args),
  shouldSuppressQueryError: () => false,
}));
jest.mock("@/src/lib/api/market", () => ({ marketApi: { etfDirectory: jest.fn(async () => ({ items: [] })) } }));

const fund = {
  kind: "mutual", code: "ABC123", manager: "Alpha & Co", name: "Maple", series: "A",
  category: "canadian_equity", currency: "CAD", as_of: "2025-02-17", mer_pct: 1.5,
  conditions_fr: "Compte admissible requis.", conditions_en: "Eligible account required.",
  source_url: "https://issuer.example/facts.pdf", calendar_returns: { "2024": -2, "2023": 0 },
  holdings: [{ name: "Example Company", weight_pct: 6.8 }], holdings_date: "2024-12-31",
  siblings: [{ code: "ABC123", currency: "CAD", series: "A" }, { code: "ABC456", currency: "CAD", series: "F" }],
};
const exchange = { kind: "etf", code: "XYZ", manager: "Beta", name: "Index", category: "Equity", currency: "CAD" };
const managed = {
  kind: "managed", manager: "Wealthsimple", name_fr: "Profil test", name_en: "Test profile",
  conditions_fr: "Mandat de test", conditions_en: "Test mandate",
  service_fee_fr: "Tarif selon le profil", service_fee_en: "Profile-based fee",
  underlying_mer_fr: "RFG pondéré", underlying_mer_en: "Weighted MER",
  source_url: "https://help.wealthsimple.com/hc/en-ca/articles/test",
  source_url_fr: "https://help.wealthsimple.com/hc/fr-ca/articles/test",
  fees_url: "https://help.wealthsimple.com/hc/en-ca/articles/fees",
  fees_url_fr: "https://help.wealthsimple.com/hc/fr-ca/articles/frais",
  verified_at: "2026-11-30",
};
const endpoint = "/api/v1/discovery/funds";
let client: QueryClient;

function screen(child: React.ReactNode) {
  return render(<QueryClientProvider client={client}>{child}</QueryClientProvider>);
}

beforeEach(() => {
  mockLanguage = "fr";
  mockCode = fund.code;
  jest.clearAllMocks();
  jest.spyOn(Linking, "openURL").mockResolvedValue(true);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  mockRequest.mockImplementation(async (path: string) => {
    if (path.endsWith("/managed")) return { items: [managed] };
    if (path.includes("/compare?")) return { items: [{
      ...fund, nav: 9.25, nav_date: "2025-02-14", management_fee_pct: 1.1, risk: "low_medium",
      distributions: "monthly", benchmark: "Test Index", nav_change: 2.5,
      published_return: 4, published_cumulative: 4, returns_date: "2025-01-31",
    }, exchange] };
    if (path.endsWith("/analysis?window=10y")) return {
      fund, metrics: { basis: "nav", start_date: "2015-01-02", end_date: "2025-01-02", annualized_return_pct: 2.16 },
    };
    if (path.includes("/analysis")) return {
      fund: path.includes("/XYZ/") ? exchange : fund,
      metrics: { basis: path.includes("/XYZ/") ? "price" : "nav" },
    };
    const params = new URL(path, "https://api.example").searchParams;
    const all = params.get("kind") === "all";
    return {
      items: params.get("offset") === "0" ? [fund] : [exchange],
      managers: [{ name: fund.manager }], categories: [fund.category], total: all ? 2 : 1,
    };
  });
});

afterEach(() => {
  setActiveMobileTheme("dark");
  jest.restoreAllMocks();
  client.clear();
});

it("filters the API directory, paginates and keeps fund codes out of ETF routes", async () => {
  const view = await screen(<Funds />);
  await fireEvent.press(view.getByTestId("fund-tab-mutual"));
  await fireEvent.press(await view.findByTestId("fund-row-ABC123"));
  expect(router.push).toHaveBeenCalledWith({ pathname: "/fund/[code]", params: { code: "ABC123" } });
  await fireEvent.press(view.getByText("Alpha & Co"));
  await fireEvent.changeText(view.getByPlaceholderText("Nom, code, gestionnaire…"), "ABC+ 1");
  await waitFor(() => {
    const params = new URL(mockRequest.mock.calls.at(-1)?.[0], "https://api.example").searchParams;
    expect(params.get("q")).toBe("ABC+ 1");
    expect(params.get("manager")).toBe("Alpha & Co");
    expect(params.get("kind")).toBe("mutual");
    expect(params.get("limit")).toBe("40");
  });
  await fireEvent.press(view.getByTestId("fund-tab-all"));
  await fireEvent.press(await view.findByText("Voir plus"));
  await fireEvent.press(await view.findByTestId("fund-row-XYZ"));
  expect(router.push).toHaveBeenCalledWith({ pathname: "/etf/[ticker]", params: { ticker: "XYZ" } });
  expect(mockRequest.mock.calls.at(-1)?.[0]).toContain("offset=1");
});

it("retains selections across tabs and loads analysis only on comparison", async () => {
  const view = await screen(<Funds />);
  await fireEvent.press(view.getByTestId("fund-tab-mutual"));
  await fireEvent.press(await view.findByTestId("compare-ABC123"));
  await fireEvent.press(view.getByTestId("fund-tab-all"));
  await fireEvent.press(await view.findByText("Voir plus"));
  await fireEvent.press(await view.findByTestId("compare-XYZ"));
  expect(mockRequest.mock.calls.some(([path]) => path.includes("/compare?"))).toBe(false);
  await fireEvent.press(view.getByText("Comparer · 2/5"));
  expect(await view.findByText("Rendement publié")).toBeTruthy();
  expect(await view.findByText("Variation du cours")).toBeTruthy();
  expect(view.getByText("Faible à moyen")).toBeTruthy();
  expect(view.getByText("Test Index")).toBeTruthy();
  expect(view.getByText("Chaque mois")).toBeTruthy();
  expect(view.getByText("Example Company")).toBeTruthy();
  expect(view.getByText("1,10 %")).toBeTruthy();
  expect(view.getByText("1,50 %")).toBeTruthy();
  expect(view.getByText("2025-02-14")).toBeTruthy();
  expect(mockRequest.mock.calls.at(-1)?.[0]).toBe(`${endpoint}/compare?selected=ABC123%2CXYZ&window=1y`);
  await fireEvent.press(view.getByText("3 ans"));
  await waitFor(() => expect(mockRequest.mock.calls.at(-1)?.[0]).toBe(`${endpoint}/compare?selected=ABC123%2CXYZ&window=3y`));
  await fireEvent.press(view.getByLabelText("Comparaison sur le Web"));
  expect(Linking.openURL).toHaveBeenCalledWith("https://web.example/etf?view=compare&selected=ABC123,XYZ&window=3y");
  await fireEvent.press(view.getByText("Fermer"));
  await fireEvent.press(view.getByTestId("compare-XYZ"));
  expect(view.getByText("Comparer · 1/5")).toBeTruthy();
});

it.each<[string, FundWindow]>([
  ["YTD", "ytd"], ["1 mois", "1mo"], ["3 mois", "3mo"], ["6 mois", "6mo"],
  ["1 an", "1y"], ["3 ans", "3y"], ["5 ans", "5y"], ["10 ans", "10y"], ["MAX", "max"],
])("routes the %s window to the matching comparison horizon", async (label, period) => {
  const view = await screen(<PeriodPicker period="1y" onChange={key => void fundsApi.compare(["ABC123", "XYZ"], key)} />);
  await fireEvent.press(view.getByText(label));
  expect(mockRequest.mock.calls[0]?.[0]).toBe(`${endpoint}/compare?selected=ABC123%2CXYZ&window=${period}`);
});

it.each(["fr", "en"])("separates managed portfolios from selectable funds and only fetches on expansion in %s", async language => {
  mockLanguage = language;
  const fr = language === "fr";
  const view = await screen(<Funds />);
  await fireEvent.press(view.getByTestId("fund-tab-all"));
  await view.findByTestId("fund-row-ABC123");
  const requests = () => mockRequest.mock.calls.filter(([path]) => path.endsWith("/managed"));
  expect(requests()).toHaveLength(0);
  await fireEvent.press(view.getByTestId("managed-portfolios"));
  expect(await view.findByText(fr ? managed.name_fr : managed.name_en)).toBeTruthy();
  expect(view.getByText(fr ? managed.service_fee_fr : managed.service_fee_en)).toBeTruthy();
  expect(view.getByText(fr ? managed.underlying_mer_fr : managed.underlying_mer_en)).toBeTruthy();
  expect(view.getAllByRole("checkbox")).toHaveLength(1);
  await fireEvent.press(view.getByLabelText(fr ? "Tarifs et RFG" : "Fees and MER"));
  expect(Linking.openURL).toHaveBeenCalledWith(fr ? managed.fees_url_fr : managed.fees_url);
  await fireEvent.press(view.getByTestId("managed-portfolios"));
  await fireEvent.press(view.getByTestId("managed-portfolios"));
  expect(requests()).toHaveLength(1);
});

it("uses the observed window for NAV, restores the cached first period and forwards the window to the web", async () => {
  const view = await screen(<MutualFundScreen />);
  await fireEvent.press(await view.findByText("10 ans"));
  expect(await view.findByText("2015-01-02 – 2025-01-02")).toBeTruthy();
  expect(view.getByText("2,16 %")).toBeTruthy();
  await fireEvent.press(view.getByLabelText("Analyse complète sur le Web"));
  expect(Linking.openURL).toHaveBeenCalledWith("https://web.example/etf?view=analysis&code=ABC123&window=10y");
  await fireEvent.press(view.getByText("1 an"));
  expect(view.queryByText("2,16 %")).toBeNull();
  expect(view.getByText("Historique de VL insuffisant sur cette période.")).toBeTruthy();
  expect(mockRequest).toHaveBeenCalledTimes(2);
});

it.each(["fr", "en"])("shows only published series facts and accessible links in %s", async language => {
  mockLanguage = language;
  setActiveMobileTheme(language === "en" ? "blue" : "dark");
  const view = await screen(<MutualFundScreen />);
  expect(await view.findByText(language === "en" ? fund.conditions_en : fund.conditions_fr)).toBeTruthy();
  expect(mockRequest.mock.calls[0]?.[0]).toBe(`${endpoint}/ABC123/analysis`);
  expect(view.getByText(language === "en" ? "0.00 %" : "0,00 %")).toBeTruthy();
  expect(view.getAllByText(language === "en" ? "N/A" : "N/D").length).toBeGreaterThan(0);
  expect(view.getByText("Example Company")).toBeTruthy();
  await fireEvent.press(view.getByLabelText(language === "en" ? "Official source" : "Source officielle"));
  expect(Linking.openURL).toHaveBeenCalledWith(fund.source_url);
  await fireEvent.press(view.getByText("F · ABC456 · CAD"));
  expect(router.setParams).toHaveBeenCalledWith({ code: "ABC456" });
});

it.each(["fr", "en"])("dates NAV, fees, risk and returns independently on native series pages in %s", async language => {
  mockLanguage = language;
  const fr = language === "fr";
  const source = "https://issuer.example/observations";
  mockRequest.mockResolvedValue({ fund: {
    ...fund, nav: 123.9876, nav_date: "2025-02-14", management_fee_pct: 0, risk: "low",
    returns: { ytd: -1.25 }, returns_date: "2025-01-31",
    coverage: {
      nav: { status: "stale", as_of: "2025-02-14", source_url: source },
      mer_pct: { status: "available", as_of: "2024-12-31" },
      management_fee_pct: { status: "available", as_of: "2024-11-30" },
      risk: { status: "available", as_of: "2024-10-31" },
    },
  } });
  const view = await screen(<MutualFundScreen />);
  expect(await view.findByText(fr ? "123,9876 CAD" : "123.9876 CAD")).toBeTruthy();
  expect(view.getByText(fr ? "2025-02-14 · Périmé" : "2025-02-14 · Outdated")).toBeTruthy();
  for (const date of ["2024-12-31", "2024-11-30", "2024-10-31", "2025-01-31"]) {
    expect(view.getByText(date)).toBeTruthy();
  }
  expect(view.getByText(fr ? "-1,25 %" : "-1.25 %")).toBeTruthy();
  expect(view.getByText(fr ? "Faible" : "Low")).toBeTruthy();
  await fireEvent.press(view.getByLabelText(fr ? "Source de la donnée · 2025-02-14" : "Observation source · 2025-02-14"));
  expect(Linking.openURL).toHaveBeenCalledWith(source);
});

it.each(["fr", "en"])("opens the exact series document from the directory and comparison when MER is missing in %s", async language => {
  mockLanguage = language;
  const fr = language === "fr";
  const row = { ...fund, mer_pct: undefined, document_only: true };
  const reference = { ...row, code: "ABC456", series: "F", source_url: undefined };
  mockRequest.mockResolvedValue({ items: [row, reference], managers: [], categories: [], total: 2 });
  const view = await screen(<Funds />);
  await fireEvent.press(view.getByTestId("fund-tab-mutual"));
  const label = fr ? "Document du fonds · ABC123" : "Fund document · ABC123";
  await fireEvent.press(await view.findByLabelText(label));
  expect(view.getAllByText(fr ? "RFG N/D" : "MER N/A")).toHaveLength(2);
  expect(Linking.openURL).toHaveBeenCalledWith(fund.source_url);
  expect(router.push).not.toHaveBeenCalled();
  await fireEvent.press(view.getByTestId("compare-ABC123"));
  await fireEvent.press(view.getByTestId("compare-ABC456"));
  await fireEvent.press(view.getByText(fr ? "Comparer · 2/5" : "Compare · 2/5"));
  await view.findAllByText(fr ? "Rendement publié" : "Published return");
  const link = view.getAllByLabelText(label).at(-1);
  if (!link) throw new Error("Missing series document in comparison");
  await fireEvent.press(link);
  expect(Linking.openURL).toHaveBeenCalledTimes(2);
  expect(Linking.openURL).toHaveBeenLastCalledWith(fund.source_url);
});

it.each(["fr", "en"])("shows a searchable series reference when direct links are restricted in %s", async language => {
  mockLanguage = language;
  mockRequest.mockResolvedValue({ fund: { ...fund, document_only: true, mer_pct: undefined, source_url: undefined } });
  const view = await screen(<MutualFundScreen />);
  expect(await view.findByText(language === "fr" ? "Recherchez ABC123 sur le site de Alpha & Co"
    : "Search for ABC123 on Alpha & Co’s website")).toBeTruthy();
  expect(view.queryByLabelText(/Document du fonds|Fund document/)).toBeNull();
  expect(Linking.openURL).not.toHaveBeenCalled();
});

it("limits the selection and rejects untrusted schemes or invalid identifiers", async () => {
  const selected = ["X", "Y", "Z", "A", "B"];
  expect(toggleCode(selected, "C")).toBe(selected);
  expect(toggleCode(selected, "A")).toEqual(["X", "Y", "Z", "B"]);
  expect(webFundUrl(["ABC123"])).toBe("https://web.example/etf?view=analysis&code=ABC123");
  expect(webFundUrl(["ABC123&other=X"])).toBeNull();
  const link = await screen(<FundLink label="Source" url="javascript:alert(1)" />);
  expect(link.queryByRole("link")).toBeNull();
  mockCode = "../ABC123";
  await screen(<MutualFundScreen />);
  expect(mockRequest).not.toHaveBeenCalled();
});

it.each(["fr", "en"])("clears figures after a failed revalidation and a withdrawal in %s", async language => {
  mockLanguage = language;
  const fr = language === "fr";
  mockRequest.mockResolvedValueOnce({ fund: { ...fund, nav: 123.9876, nav_date: "2025-02-14" }, metrics: {} });
  const view = await screen(<MutualFundScreen />);
  expect(await view.findByText(/123[.,]9876/)).toBeTruthy();
  expect(mockRequest.mock.calls[0][1].cache).toBe("no-store");
  mockRequest.mockRejectedValueOnce(new Error("offline"));
  await client.invalidateQueries({ queryKey: ["fund-analysis", fund.code] });
  await waitFor(() => expect(view.queryByText(/123[.,]9876/)).toBeNull());
  mockRequest.mockResolvedValue({ fund: {
    ...fund, mer_pct: 0,
    coverage: { nav: { status: "unavailable" }, mer_pct: { status: "available", as_of: "2026-01-01" },
      risk: { status: "not_supplied" }, returns: { status: "rights_pending" } },
  }, metrics: {} });
  await client.invalidateQueries({ queryKey: ["fund-analysis", fund.code] });
  expect(await view.findByText(fr ? "Source inaccessible" : "Source unavailable")).toBeTruthy();
  expect(view.getByText(fr ? "Non fourni" : "Not supplied")).toBeTruthy();
  expect(view.getByText(fr ? "Diffusion en attente d’autorisation" : "Redistribution pending approval")).toBeTruthy();
  expect(view.getByText("2026-01-01")).toBeTruthy();
  expect(view.queryByText(/123[.,]9876/)).toBeNull();
});
