import { fireEvent, render } from "@testing-library/react-native";
import { Alert } from "react-native";
import { PortfolioEditor } from "./PortfolioEditor";

jest.mock("@/src/lib/i18n", () => ({ useLocale: () => ({ pick: (fr: string) => fr }) }));
jest.mock("expo-haptics", () => ({ selectionAsync: jest.fn() }));

it("keeps the imported and Toronto lines, edits Venture only and refuses a US suffix conflict", async () => {
  const toronto = { symbol: "NA", quantity: 3, average_cost: 12 };
  const imported = { ...toronto, account: "CSV · A1", symbol: "NA.V" };
  const venture = { ...toronto, symbol: "NA.V" };
  const save = jest.fn().mockResolvedValue(undefined);
  const view = await render(<PortfolioEditor positions={[toronto, imported, venture]} onSave={save} />);
  await fireEvent.changeText(view.getByPlaceholderText("RY"), "NA.V");
  await fireEvent.changeText(view.getByLabelText("Quantité"), "4");
  await fireEvent.changeText(view.getByLabelText("Coût moyen"), "0");
  await fireEvent.press(view.getByText("Ajouter ou mettre à jour"));
  expect(save).toHaveBeenCalledWith([toronto, imported, { ...venture, market: "CA", quantity: 4, average_cost: 0 }]);
  await fireEvent.press(view.getByText("États-Unis"));
  await fireEvent.changeText(view.getByPlaceholderText("AAPL"), "NA.TO");
  await fireEvent.changeText(view.getByLabelText("Quantité"), "1");
  await fireEvent.changeText(view.getByLabelText("Coût moyen"), "2");
  const alert = jest.spyOn(Alert, "alert").mockImplementation(()=>{});
  await fireEvent.press(view.getByText("Ajouter ou mettre à jour"));
  expect(alert).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledTimes(1);
  alert.mockRestore();
  await view.unmount();
});
