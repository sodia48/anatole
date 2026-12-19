import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { router } from "expo-router";
import { Linking } from "react-native";
import Funds from "@/app/etf";
import MutualFundScreen from "@/app/fund/[code]";
import { toggleCode } from "@/src/components/funds/FundComparison";
import { FundLink, webFundUrl } from "@/src/components/funds/FundUi";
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
    if (path.includes("/compare?")) return { items: [fund, exchange] };
    if (path.endsWith("/analysis")) return {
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
  expect(mockRequest.mock.calls.at(-1)?.[0]).toBe(`${endpoint}/compare?selected=ABC123%2CXYZ&window=1y`);
  await fireEvent.press(view.getByText("3 ans"));
  await waitFor(() => expect(mockRequest.mock.calls.at(-1)?.[0]).toContain("window=3y"));
  await fireEvent.press(view.getByLabelText("Comparaison sur le Web"));
  expect(Linking.openURL).toHaveBeenCalledWith("https://web.example/etf?view=compare&selected=ABC123,XYZ");
  await fireEvent.press(view.getByText("Fermer"));
  await fireEvent.press(view.getByTestId("compare-XYZ"));
  expect(view.getByText("Comparer · 1/5")).toBeTruthy();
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
