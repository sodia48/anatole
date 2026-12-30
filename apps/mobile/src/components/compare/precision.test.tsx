import { fireEvent, render } from "@testing-library/react-native";
import { router } from "expo-router";
import { EtfHeatmap } from "@/src/components/etf/EtfHeatmap";
import { ComparatorScreen } from "./ComparatorScreen";

const mockLocale = { language: "fr", pick: (fr: string, en: string) => mockLocale.language === "fr" ? fr : en };
const mockSave = jest.fn();
const mockData = {
  instruments: [{ symbol: "AAA", name: "Alpha", total_return_percent: -0.004, volatility_percent: null,
    beta: 1.234567, momentum_20d: 0.004, rsi_14: 0, score: NaN }],
  series: [], methodology: "Fixture",
  correlation: { symbols: ["AAA", "BBB"], values: [[1, 0.1234567890123456], [null, 0]] },
};
jest.mock("@/src/lib/i18n", () => ({ useLocale: () => mockLocale }));
jest.mock("expo-router", () => ({ router: { push: jest.fn() }, useLocalSearchParams: () => ({ symbols: "AAA,BBB" }) }));
jest.mock("@/src/providers/MobileAccountProvider", () => ({
  useMobileAccount: () => ({ workspace: { data: {} }, saveWorkspace: mockSave }),
}));
jest.mock("@tanstack/react-query", () => ({ useQuery: () => ({ data: mockData }) }));
jest.mock("@/src/lib/api/intelligence", () => ({ intelligenceApi: {} }));

describe.each(["fr", "en"])("native precision %s", language => {
  beforeEach(() => { mockLocale.language = language; jest.clearAllMocks(); });
  const fr = language === "fr";
  const na = fr ? "N/D" : "N/A";
  const n = (value: string) => fr ? value.replace(".", ",") : value;

  it("exposes full precision only on request and keeps the instrument link", async () => {
    const view = await render(<ComparatorScreen />);
    const summary = n("−<0.01 %") + " · Vol " + na + " · Beta " + n("1.23") +
      " · Momentum " + n("<0.01 %") + " · RSI " + n("0.00") + " · Score " + na;
    expect(view.getByText(summary)).toBeTruthy();
    expect(view.getByText("AAA · " + n("1.00") + " " + n("0.12"))).toBeTruthy();
    expect(view.getByText("BBB · " + na + " " + n("0.00"))).toBeTruthy();
    const toggle = view.getByTestId("comparison-exact");
    expect(toggle.props.accessibilityState.expanded).toBe(false);
    const precise = "AAA · 1 " + n("0.1234567890123456");
    await fireEvent.press(toggle);
    expect(view.getByText(precise)).toBeTruthy();
    expect(view.getByText(n("-0.004 %") + " · Vol " + na + " · Beta " + n("1.234567") +
      " · Momentum " + n("0.004 %") + " · RSI 0 · Score " + na)).toBeTruthy();
    await fireEvent.press(toggle);
    expect(view.queryByText(precise)).toBeNull();
    expect(view.getByText(summary)).toBeTruthy();
    expect(mockSave).toHaveBeenCalledTimes(1);
    await fireEvent.press(view.getByText("AAA · Alpha"));
    expect(router.push).toHaveBeenCalledWith({ pathname: "/focus/[ticker]", params: { ticker: "AAA" } });
    expect(mockData.correlation.values[0]?.[1]).toBe(0.1234567890123456);
  });

  it.each([
    ["USD", -0.004, 1234567, "USD", "-0.004 %"],
    ["CAD", 0, 0, "CAD", "0 %"],
    ["", NaN, NaN, fr ? "devise N/D" : "currency N/A", na],
    [" ", 0.004, 1, fr ? "devise N/D" : "currency N/A", "0.004 %"],
  ] as const)("separates currency, unknowns and zero on the %s ETF tile and detail", async (currency, change, volume, unit, exact) => {
    const item = Object.freeze({ ticker: "XYZ", symbol: "XYZ.TO", name: "Fixture", provider: "Fixture", category: "Test",
      exposure: "Test", currency, price: 1.234567, change_percent: change, volume, source: "fixture", delayed: true });
    const open = jest.fn();
    const view = await render(<EtfHeatmap items={[item]} onOpen={open} />);
    const tile = view.getByTestId("etf-heatmap-tile-XYZ");
    // react-native-svg stores text on the host RNSVGTSpan, not in a Text node.
    const svg = JSON.stringify(view.toJSON());
    expect(svg).toContain('"content":"' + n("1.23") + " " + unit + '"');
    expect(svg).toContain('"content":"' + (Number.isNaN(change) ? na : n(change < 0 ? "−<0.01 %" : change > 0 ? "<0.01 %" : "0.00 %")) + '"');
    expect(tile.props.accessibilityLabel).toContain(n("1.234567") + " " + unit);
    await fireEvent(tile, "onLongPress");
    expect(view.getByText(n("1.234567") + " " + unit)).toBeTruthy();
    expect(view.getAllByText(n(exact)).length).toBeGreaterThan(0);
    expect(view.getByText("Volume: " + (Number.isNaN(volume) ? na : String(volume)))).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
    await fireEvent.press(view.getByText(fr ? "Ouvrir l’ETF" : "Open ETF"));
    expect(open).toHaveBeenCalledWith("XYZ");
  });
});
