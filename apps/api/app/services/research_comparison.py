"""Like-for-like common periods. No interpolation, currency conversion or total-return claims."""
import asyncio
from calendar import monthrange
from datetime import UTC, date, datetime
import math
import statistics
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.services.native_history import native_history, SYMBOL
from app.services.market_data import market_data_service
from app.services.rates_series import canadian, LENDING
from app.services.tsx60 import TSX60, TSX60_AS_OF, TSX60_SOURCE
from app.services.tsx_composite_universe import tsx_composite_universe_service

RATES = {"BOC:POLICY": "Policy", "BOC:10Y": "10Y", "BOC:2Y": "2Y", "BOC:CPI": "CPI",
         "BOC:MORTGAGE": "Mortgage5Y", "BOC:PRIME": "Prime"}


class Comparison(BaseModel):
    symbols: list[str] = Field(min_length=2, max_length=5)
    window: Literal["1mo", "3mo", "6mo", "ytd", "1y", "3y", "5y", "10y", "max", "custom"] = "1y"
    start: date | None = None
    end: date | None = None

    @field_validator("symbols")
    @classmethod
    def instruments(cls, values):
        codes = [s.strip().upper() for s in values]
        if any(len(s)>24 or (s not in RATES and not SYMBOL.fullmatch(s)) for s in codes):
            raise ValueError("Unknown identifier")
        if len({s if s in RATES else market_data_service.normalize_ticker(s) for s in codes}) < len(codes):
            raise ValueError("Duplicate identifier")
        return codes


async def source(key, window):
    if key in RATES:
        metric = RATES[key]
        s = (await canadian(lending=metric in LENDING))[metric]
        return dict(symbol=key, unit=s["unit"], frequency=s["frequency"], source=s["source"],
                    as_of=s["date"], stale=s["freshness"]=="stale", observations=dict(s["history"]), rate=True)
    feed = await native_history(key, window)
    obs = {datetime.fromtimestamp(row["time"], UTC).date().isoformat(): row["close"] for row in feed["points"]}
    return dict(symbol=key, unit=feed["unit"], frequency="daily", source=feed["source"], as_of=feed["as_of"],
                stale=(datetime.now(UTC).date()-date.fromisoformat(feed["as_of"])).days > 7, observations=obs, rate=False)


def _period(day, frequency):
    if frequency=="monthly":
        return day[:7]
    if frequency=="weekly":
        year, week, _ = date.fromisoformat(day).isocalendar()
        return f"{year}-W{week:02}"
    return day


def _start(last, window):
    if window == "max":
        return date.min
    if window == "ytd":
        return date(last.year-1,12,31)
    months = int(window.removesuffix("mo")) if window.endswith("mo") else 12*int(window[:-1])
    year, m = divmod(last.year*12+last.month-1-months,12)
    return date(year,m+1,min(last.day, monthrange(year,m+1)[1]))


def compare_histories(rows, spec):
    if len(rows) < 2:
        return None
    freq = max((s["frequency"] for s in rows), key=["daily","weekly","monthly"].index)
    buckets=[]
    end=min(max(s["observations"]) for s in rows)
    if spec.window=="custom":
        end=min(end,spec.end.isoformat())
    start=spec.start if spec.window=="custom" else _start(date.fromisoformat(end),spec.window)
    for s in rows:
        grouped={}
        for day,value in sorted(s["observations"].items()):
            if start.isoformat()<=day<=end and value is not None and math.isfinite(value):
                grouped[_period(day,freq)] = (day,value)
        buckets.append(grouped)
    periods=sorted(set.intersection(*(set(g) for g in buckets)))
    if len(periods)<2:
        return None
    # Exclude gaps from volatility and correlation. Never treat a 2-month jump as a 1-month return.
    annual,max_gap={"daily":(252,7),"weekly":(52,12),"monthly":(12,42)}[freq]
    usable=[i for i in range(1,len(periods)) if all(
        0<(date.fromisoformat(g[periods[i]][0])-date.fromisoformat(g[periods[i-1]][0])).days<=max_gap
        for g in buckets)]
    changes=[]
    output=[]
    # The chart uses a shared subset. Risk statistics always use all aligned rows.
    step=max(1,math.ceil(len(periods)/900))
    idx=sorted(set(range(0,len(periods),step))|{len(periods)-1})
    for s,g in zip(rows,buckets):
        a=[g[k][1] for k in periods]
        curve=[100*v/a[0] if a[0]>0 else None for v in a]
        rate=s["rate"]
        moves=[100*((a[i]-a[i-1]) if rate else (a[i]/a[i-1]-1)) for i in usable]
        changes.append(moves)
        peak=a[0]
        fall=0
        for v in a:
            peak=max(peak,v)
            fall=min(fall,100*((v-peak) if rate else (v/peak-1)))
        meta={k:v for k,v in s.items() if k!="observations"}
        output.append({**meta,"first":g[periods[0]][0],"last":g[periods[-1]][0],
                       "change":100*(a[-1]-a[0]) if rate else 100*(a[-1]/a[0]-1),
                       "vol":statistics.stdev(moves)*math.sqrt(annual) if len(moves)>=20 else None,
                       "drawdown":fall,"points":[[g[periods[i]][0],a[i],curve[i]] for i in idx]})
    def corr(a,b):
        if len(a)<20 or min(a)==max(a) or min(b)==max(b):
            return None
        return max(-1,min(1,statistics.correlation(a,b)))
    return dict(series=output,frequency=freq,observations=len(periods),samples=len(usable),
                periods=[periods[i] for i in idx],matrix=[[corr(a,b) for b in changes] for a in changes])


async def comparison(spec):
    values = await asyncio.gather(*(source(s, "max" if spec.window=="custom" else spec.window)
                                  for s in spec.symbols),return_exceptions=True)
    rows=[r for r in values if isinstance(r,dict) and r["observations"]]
    return {"result":compare_histories(rows,spec),"missing":[s for s in spec.symbols if not any(x["symbol"]==s for x in rows)]}


async def containing_funds(ticker):
    # Documented positions only. Do not query the 175 funds for each stock.
    funds=[]
    if ticker.endswith(".TO") and not ticker.startswith(("US:", "INTL:")):
        code=ticker[:-3].replace("-", ".")
        if any(row.symbol==code for row in TSX60):
            funds.append(dict(ticker="XIU",date=TSX60_AS_OF,source=TSX60_SOURCE))
        xic=await tsx_composite_universe_service.find(code)
        if xic and tsx_composite_universe_service.as_of:
            funds.append(dict(ticker="XIC",date=tsx_composite_universe_service.as_of,source="BlackRock XIC holdings"))
    return {"ticker":ticker,"funds":funds}
