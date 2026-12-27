// Server-built static example. Selecting the demo is the only way these records enter a workspace.
import { studio, example } from "./example";
import { decide } from "./engine";
export function commercialExample() {
  const book = studio(),
    p = example(),
    today = p.date;
  const deal = { type: "deal", partner: "R", currency: "CAD", owner: "Alex", origin: "Web", squad: "Orion" };
  book.rows.push(
    { type: "partner", id: "R", roles: "customer,prospect,supplier", name: "Orbe" },
    {
      ...deal,
      id: "A",
      name: "Atlas",
      stage: "won",
      closed: "2027-06-02",
      amount: "25000",
      job: "M1",
      action: "Relancer le devis",
      follow: "2027-06-11",
    },
    { ...deal, id: "B", name: "Iris", stage: "lost", closed: "2027-06-03", amount: "4000" },
    {
      type: "order",
      id: "O",
      partner: "R",
      offer: "A",
      direction: "out",
      sku: "Atlas",
      unit: "u",
      quantity: "100",
      date: "2027-06-02",
      amount: "10000",
      paid: "3000",
      invoice: "FAC-16",
      due: "2027-06-15",
      expected: "2027-06-11",
      shipped: "60",
      received: "60",
      rejected: "0",
      delivered: "2027-06-04",
      direct: "6400",
      basis: "D-6400",
    },
    {
      type: "contract",
      id: "K",
      partner: "R",
      name: "Orbe · 2027",
      owner: "Alex",
      action: "Examiner les conditions",
      follow: "2027-06-08",
      state: "open",
    },
    {
      ...deal,
      id: "P",
      name: "Horizon",
      stage: "lead",
      amount: "25000",
      action: "Valider le besoin",
      follow: "2027-06-11",
      expected: today,
    },
  );
  return { book, plan: decide(decide(p, book, "M1", "offer", "S"), book, "M1", "accept") };
}
