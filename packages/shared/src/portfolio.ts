// Toronto's implicit suffix is the only one that can be removed.
export function portfolioSymbol(value: string, market = "CA") {
  const symbol = value.trim().toUpperCase();
  return market === "CA" ? symbol.replace(/\.TO$/, "") : /\.(TO|V|CN|NE)$/.test(symbol) ? "" : symbol;
}

type Line = {
  symbol: string;
  market?: "CA" | "US" | "INTL";
  quantity: number;
  average_cost: number;
  statement?: {
    kind: "stock" | "fund" | "cash" | "bond";
    currency: string;
    cost_known: boolean;
  } | null;
};

export function quotedLine({ statement }: Line) {
  return !statement || statement.kind === "stock" || statement.kind === "fund";
}

// Keep a distinct, request-local slot for each account line until the server
// groups by listing. Neither broker, account alias, file nor statement price
// belongs in the quote service or in the assistant conversation.
export function analysisLines(lines: Line[], assistant = false) {
  return lines.map(({ symbol, market, quantity, average_cost, statement }, index) => ({
    symbol, market, quantity, average_cost,
    ...(statement && {
      account: String(index),
      statement: {
        ...(!assistant && { broker: "", sector: "" }), kind: statement.kind,
        currency: statement.currency, cost_known: statement.cost_known,
      },
    }),
  }));
}
