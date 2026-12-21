from __future__ import annotations


def portfolio_provider_ticker(symbol: str, market: str) -> str:
    """Route a portfolio symbol without changing legacy Canadian defaults."""
    clean = symbol.strip().upper().removeprefix(f"{market}:")
    if market == "US":
        return f"US:{clean}"
    if market == "INTL":
        return f"INTL:{clean}"
    return clean


def distinguish_listings(rows):
    """Qualify only ambiguous non-Canadian tickers in symbol-keyed analytics."""
    counts = {}
    for row in rows:
        counts[row.symbol] = counts.get(row.symbol, 0) + 1
    return [
        row.model_copy(update={"symbol": f"{row.market}:{row.symbol}"})
        if counts[row.symbol] > 1 and row.market != "CA" else row
        for row in rows
    ]
