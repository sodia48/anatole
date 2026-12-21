import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, waitFor, within } from "@testing-library/react-native";
import { workspaceApi } from "@/src/lib/api/workspace";
import type { PortfolioPositionInput } from "@/src/lib/api/types";
import { PortfolioIntelligenceScreen } from "./PortfolioIntelligenceScreen";
import { formatPortfolioMoney } from "./model";

let mockLanguage: "fr" | "en";
let mockPortfolio: PortfolioPositionInput[];
jest.mock("expo-router", () => ({ router: { push: jest.fn() } }));
jest.mock("@/src/lib/i18n", () => ({
  useLocale: () => ({ language: mockLanguage, t: (key: string) => key, pick: (fr: string, en: string) => mockLanguage === "fr" ? fr : en }),
}));
jest.mock("@/src/providers/MobileAccountProvider", () => ({
  useMobileAccount: () => ({ state: "authenticated", workspace: { data: { portfolio: mockPortfolio } } }),
}));
jest.mock("@/src/components/search/IntelligenceActions", () => ({ IntelligenceActions: () => null }));
jest.mock("@/src/lib/api/workspace", () => ({ workspaceApi: { portfolio: jest.fn() } }));

function line(symbol: string, kind: "stock" | "cash" | "bond", price: number): PortfolioPositionInput {
  return { symbol, market: "CA", quantity: 1, average_cost: 0,
    statement: { kind, price, currency: "CAD", cost_known: false } };
}

async function screenFor(portfolio: PortfolioPositionInput[]) {
  mockPortfolio = portfolio;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  return render(<QueryClientProvider client={client}><PortfolioIntelligenceScreen /></QueryClientProvider>);
}

const cash = line("CASH", "cash", 400);
const bond = line("BOND", "bond", 100);
const stock = line("RY", "stock", 480);

beforeEach(() => {
  jest.mocked(workspaceApi.portfolio).mockReset().mockResolvedValue({
    base_currency: "CAD", total_market_value: 500, total_day_change_percent: 1, total_day_pnl: 5, total_unrealized_pnl: null,
    sector_allocation: [], currency_allocation: [],
    positions: [{ ...stock, ticker: "RY.TO", name: "Royal Bank", sector: "Financials", price: 500, market_value: 500,
      unrealized_pnl: null, unrealized_pnl_percent: null, day_change_percent: 1, weight_percent: 100 }],
  });
});

it.each(["fr", "en"] as const)("labels only quoted value in a mixed portfolio (%s)", async language => {
  mockLanguage = language;
  const view = await screenFor([stock, cash, bond]);
  await waitFor(() => expect(workspaceApi.portfolio).toHaveBeenCalledTimes(2));
  for (const [rows] of jest.mocked(workspaceApi.portfolio).mock.calls) expect(rows).toEqual([stock]);
  const card = within(view.getByTestId("portfolio-value"));
  expect(card.getByText(language === "fr" ? "Valeur des titres cotés" : "Value of quoted securities")).toBeTruthy();
  expect(card.getByText(formatPortfolioMoney(500, language))).toBeTruthy();
  expect(view.queryByText(/^(Valeur totale|Total value)$/)).toBeNull();
  expect(view.getByText("CASH")).toBeTruthy();
  expect(view.getByText("BOND")).toBeTruthy();
  await view.unmount();
});

it("shows the cash statement without running either quote query or rendering a market total", async () => {
  mockLanguage = "fr";
  const view = await screenFor([cash]);
  expect(view.getByText("CASH")).toBeTruthy();
  expect(view.queryByTestId("portfolio-value")).toBeNull();
  expect(workspaceApi.portfolio).not.toHaveBeenCalled();
  await view.unmount();
});
