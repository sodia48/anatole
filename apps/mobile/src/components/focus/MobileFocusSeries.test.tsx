import { fireEvent, render } from "@testing-library/react-native";
import { MobileFocusSeries } from "./MobileFocusSeries";

const mockLocale = { language: "fr", pick: (fr: string, en: string) => mockLocale.language === "fr" ? fr : en };
jest.mock("@/src/lib/i18n", () => ({ useLocale: () => mockLocale }));
afterEach(() => { mockLocale.language = "fr"; });

const periods = ["2015-12-31", "2018-12-31", "2020-12-31", "2022-12-31", "2024-12-31", "2025-12-31"];

it("selects multiple native metrics, an exact touch point, chart type and a real time window", async () => {
  const screen = await render(<MobileFocusSeries title="Historique" periods={periods} currency="CAD"
    source="Issuer fixture" sources={periods.map(period => `Issuer ${period}`)}
    series={[{ id: "revenue", fr: "Revenus", en: "Revenue", values: [40, 50, 70, 80, 100, 120] },
      { id: "income", fr: "Bénéfice net", en: "Net income", values: [4, 5, null, -2, 0, 10] }]} />);
  expect(screen.getByText("Courbe")).toBeTruthy();
  await fireEvent.press(screen.getByText("Aire"));
  await fireEvent.press(screen.getByText("1y"));
  await fireEvent.press(screen.getByTestId("focus-point-revenue-5"));
  expect(screen.getAllByText(/2025-12-31/).length).toBeGreaterThan(0);
  expect(screen.getByText("Source: Issuer 2025-12-31")).toBeTruthy();
  await fireEvent.press(screen.getAllByText("Bénéfice net")[0]!);
  await fireEvent.press(screen.getByText("Tout"));
  await fireEvent.press(screen.getByText("Base 100"));
  await fireEvent.press(screen.getByText("Comprendre le graphique"));
  expect(screen.getByText(/Base 100 au 2015-12-31/)).toBeTruthy();
});

describe.each(["fr", "en"])("rounded chart, exact selection in %s", language => {
  const fr = language === "fr";
  const tiny = fr ? "<0,01" : "<0.01";
  const na = fr ? "N/D" : "N/A";
  const dates = ["2023-03-31", "2023-06-30", "2023-09-30", "2023-12-31"];
  beforeEach(() => { mockLocale.language = language; });

  it("labels observations neutrally while retaining forecast and estimate labels", async () => {
    const props = { title: "Test", periods: dates.slice(0, 2), currency: "CAD", source: "Fixture",
      series: [{ id: "a", fr: "Ratio", en: "Ratio", values: [1, 2] },
        { id: "b", fr: "Prévu", en: "Forecast", nature: "estimate" as const, values: [3, 4] }] };
    const estimate = fr ? "Estimation" : "Estimate";
    const view = await render(<MobileFocusSeries {...props} />);
    expect(view.getByText("Observations · CAD")).toBeTruthy();
    await fireEvent.press(view.getByTestId("focus-point-a-0"));
    expect(view.getByText("Observation")).toBeTruthy();
    expect(view.getByText(estimate)).toBeTruthy();
    expect(view.queryByText(/publiée|published/i)).toBeNull();
    await view.rerender(<MobileFocusSeries {...props} forecast />);
    expect(view.getByText(fr ? "Prévisions / consensus · CAD" : "Forecasts / consensus · CAD")).toBeTruthy();
    expect(view.getAllByText(estimate)).toHaveLength(2);
    expect(view.queryByText("Observation")).toBeNull();
  });

  it("keeps signed tiny percentages distinct from zero and missing, and exposes precision by touch", async () => {
    const view = await render(<MobileFocusSeries title="Test" periods={dates} frequency="quarterly" currency="CAD"
      source="Fixture" unit="percent"
      series={[{ id: "m", fr: "Marge", en: "Margin", values: [0.00001, -0.00001, 0, null] }]} />);
    const name = fr ? "Marge" : "Margin";
    expect(view.getByText(name + ": " + tiny + " %")).toBeTruthy();
    expect(view.getByText(name + ": −(" + tiny + ") %")).toBeTruthy();
    expect(view.getByText(name + (fr ? ": 0,00 %" : ": 0.00 %"))).toBeTruthy();
    expect(view.getByText(name + ": " + na)).toBeTruthy();
    expect(view.queryByText(/0[,.]00001/)).toBeNull();
    await fireEvent.press(view.getByTestId("focus-point-m-0"));
    expect(view.getByText(fr ? "0,00001 %" : "0.00001 %")).toBeTruthy();
    expect(view.getAllByText(/Q1 2023 .*2023-03-31/).length).toBeGreaterThan(0);
    await fireEvent.press(view.getByRole("button", { name: fr ? "Fermer les détails" : "Close details" }));
    expect(view.queryByText(/0[,.]00001/)).toBeNull();
  });

  it("opens exact per-share amounts on a row even without a chart, never comparing different currencies", async () => {
    const view = await render(<MobileFocusSeries title="Test" periods={dates.slice(0, 2)} currency="CAD"
      currencies={["CAD", "USD"]} unit="per_share" source="Fixture"
      series={[{ id: "eps", fr: "BPA", en: "EPS", values: [0.00001, 2.123456] }]} />);
    expect(view.queryByText(/valeurs exactes restent|Exact values remain/)).toBeNull();
    expect(view.queryByTestId("focus-point-eps-1")).toBeNull();
    expect(view.getByText((fr ? "BPA: " : "EPS: ") + tiny + (fr ? " CAD / action" : " CAD / share"))).toBeTruthy();
    expect(view.queryByText(/2[,.]123456/)).toBeNull();
    const row = view.getByRole("button", { name: /2023-06-30/ });
    await fireEvent.press(row);
    expect(view.getByText(fr ? "2,123456 USD / action" : "2.123456 USD / share")).toBeTruthy();
    expect(view.queryByText(/depuis|since/)).toBeNull();
    await fireEvent.press(row);
    expect(view.queryByText(/2[,.]123456/)).toBeNull();
  });

  it("keeps raw number precision on demand and guards small derived changes", async () => {
    const view = await render(<MobileFocusSeries title="Test" periods={dates.slice(0, 2)} currency="CAD"
      source="Fixture" unit="number"
      series={[{ id: "x", fr: "Ratio", en: "Ratio", values: [1, 1.000000123456789] }]} />);
    expect(view.getAllByText("Ratio: 1")).toHaveLength(2);
    await fireEvent.press(view.getByTestId("focus-point-x-1"));
    expect(view.getByText(fr ? "1,000000123456789" : "1.000000123456789")).toBeTruthy();
    expect(view.getByText(tiny + (fr ? " % depuis " : " % since ") + dates[0])).toBeTruthy();
  });
});
