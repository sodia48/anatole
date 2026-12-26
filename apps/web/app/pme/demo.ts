import type { Book, Row } from "./model";
const flows: Row[] = [
  ["R1", "04", "in", "10000"],
  ["D1", "04", "out", "14000"],
  ["R2", "11", "in", "7000"],
  ["D2", "11", "out", "16000"],
  ["R3", "18", "in", "4000"],
  ["D3", "18", "out", "15000"],
  ["P8", "18", "out", "8000"],
  ["R4", "25", "in", "20000"],
  ["D4", "25", "out", "10000"],
].map(([id, date, direction, amount]) => ({
  type: "flow",
  id,
  date: "2027-01-" + date,
  direction,
  amount,
  memo: "Plan · A",
}));
const shifts: Row[] = ["low", "mid", "high"].flatMap((plan) =>
  (plan === "low" ? ["R2"] : ["R2", "P8"]).map((target) => ({
    type: "scenario",
    id: plan + target,
    kind: "move",
    plan,
    target,
    date: "2027-01-25",
    memo: target + " → 25/01",
  })),
);
export const demo: Book = {
  version: 1,
  demo: true,
  rows: [
    {
      type: "profile",
      id: "profile",
      name: "Atelier Boréal · 01",
      province: "QC",
      naics: "311",
      legal: "T2",
      staff: "14",
      goal: "cash",
      currency: "CAD",
      resolution: "week",
      opening: "32000",
      floor: "0",
      openingDate: "2027-01-04",
      through: "2027-02-28",
    },
    {
      type: "period",
      id: "FY24",
      from: "2024-01-01",
      to: "2024-12-31",
      source: "Démo / Demo",
      revenue: "1000000",
      cost: "600000",
      expenses: "250000",
      net: "100000",
      assets: "500000",
      liabilities: "300000",
      equity: "200000",
      ca: "225000",
      cl: "150000",
      inv: "50000",
      debt: "100000",
      interest: "5000",
    },
    {
      type: "partner",
      id: "P1",
      name: "Nord · 01",
      roles: "supplier,customer",
      need: "Lot A",
      dated: "2027-01-05",
      source: "A-21",
      action: "QA · LOT A",
      owner: "AB",
      follow: "2027-01-15",
      state: "open",
    },
    {
      type: "order",
      id: "O3",
      partner: "P1",
      sku: "AX-12",
      direction: "in",
      quantity: "100",
      unit: "u",
      date: "2026-12-18",
      expected: "2027-01-11",
      shipped: "60",
      received: "60",
      rejected: "0",
      delivered: "2027-01-08",
      amount: "10000",
      invoice: "I3",
      paid: "3000",
      due: "2027-01-18",
      stock: "18",
      demand: "5",
      lead: "7",
    },
    ...flows,
    ...shifts,
    {
      type: "scenario",
      id: "L1",
      plan: "high",
      kind: "credit",
      date: "2027-01-18",
      asked: "20000",
      approved: "12000",
      amount: "6000",
      memo: "L1 · 6 000 CAD",
    },
  ],
};
export const template = [
  "type;id;field;value",
  ...demo.rows
    .filter((x) => ["profile", "period", "flow"].includes(x.type))
    .slice(0, 4)
    .flatMap((x) =>
      Object.entries(x)
        .filter(([key]) => key !== "id" && key !== "type" && key !== "through")
        .map(([k, v]) => [x.type, x.id, k, v].join(";")),
    ),
].join("\r\n");

// Keep the v1 sample as a compatibility fixture. The pilot uses a separate,
// explicitly synthetic book. The linked invoice replaces R4, never adds to it.
export const pilot: Book = {
  format: "anatole-pme",
  version: 2,
  demo: true,
  rows: [
    ...demo.rows.map(
      (r): Row =>
        r.id === "FY24"
          ? {
              ...r,
              status: "final",
              fixed: "230000",
              variable: "620000",
              ar0: "75000",
              ar: "85000",
              ap0: "62000",
              ap: "58000",
              inv0: "45000",
              sales: "940000",
              purchases: "560000",
              operatingCash: "86000",
              capex: "32000",
            }
          : r.id === "R4"
            ? {
                id: "R4",
                type: "order",
                direction: "out",
                partner: "P2",
                sku: "AC-64",
                unit: "u",
                quantity: "100",
                date: "2026-12-17",
                invoice: "I4",
                amount: "20000",
                paid: "0",
                due: r.date,
                expected: "2027-01-08",
              }
            : r.id === "O3"
              ? { ...r, delivered: "2027-01-02" }
              : r.type === "flow"
                ? { ...r, status: r.id === "R1" ? "confirmed" : "forecast" }
                : r,
    ),
    {
      id: "P2",
      type: "partner",
      name: "Delta · 02",
      roles: "customer,distributor",
      action: "Lot B",
      state: "active",
      owner: "JD",
      follow: "2027-01-07",
    },
    {
      id: "FY23",
      type: "period",
      source: "Démo / Demo",
      status: "final",
      from: "2023-01-01",
      to: "2023-12-31",
      revenue: "900000",
      cost: "518000",
      expenses: "222000",
      net: "116000",
      assets: "465000",
      liabilities: "285000",
      equity: "180000",
      ca: "210000",
      cl: "125000",
      debt: "110000",
      ar: "75000",
      ap: "62000",
      inv: "45000",
      operatingCash: "94000",
      capex: "26000",
    },
  ],
};
