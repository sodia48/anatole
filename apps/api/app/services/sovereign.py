"""Additional sovereign tenors. Do not mix fitted spots with benchmark spreads."""
import asyncio
import csv
import io
import re
from datetime import datetime, timedelta

from app.services.rates_series import _batch, _number, series, today

JP = "https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/"
AU = "https://www.rba.gov.au/statistics/tables/csv/f2-data.csv"
DE = ("https://api.statistiken.bundesbank.de/rest/data/BBSIS/"
      "D.I.ZST.ZI.EUR.S1311.B.A604.R02XX+R05XX+R10XX+R30XX.R.A.A._Z._Z.A")
TENORS = ("2Y", "3Y", "5Y", "7Y", "10Y", "20Y", "30Y")


def parse_country(country, data):
    stream = io.StringIO(data.decode("utf-8-sig", errors="replace"))
    rows = csv.reader(stream, delimiter=";" if country == "DE" else ",")
    if country == "AU":
        header = next((r for r in rows if r[:1] == ["Series ID"]), [])
        names = {i: m[1] + "Y" for i, key in enumerate(header)
                 if (m := re.fullmatch(r"FCMYGBAG(2|3|5|10)D", key))}
        pattern = "%d-%b-%Y"
    elif country == "JP":
        header = next((r for r in rows if r[:1] == ["Date"]), [])
        names = {i: key for i, key in enumerate(header) if key in TENORS}
        pattern = "%Y/%m/%d"
    else:
        header = next(rows, [])
        names = {i: str(int(m[1])) + "Y" for i, key in enumerate(header)
                 if (m := re.fullmatch(r"BBSIS\.D\.I\.ZST\.ZI\.EUR\.S1311\.B\.A604\.R(02|05|10|30)XX\.R\.A\.A\._Z\._Z\.A", key))}
        pattern = "%Y-%m-%d"
    if len(names) < 3 or "10Y" not in names.values():
        raise ValueError("Unexpected sovereign dataset")
    values = {k: {} for k in names.values()}
    end = today()
    for row in rows:
        if not row or not row[0][:1].isdigit():
            continue
        try:
            stamp = datetime.strptime(row[0], pattern).date()
        except ValueError:
            continue
        if not end - timedelta(days=390) <= stamp <= end:
            continue
        for i, k in names.items():
            if i < len(row) and (v := _number(row[i].replace(",", "."))) is not None:
                values[k][stamp.isoformat()] = v
    return values


async def foreign_curves():
    de, au, jp, recent = await asyncio.gather(
        _batch("de", DE, {"format": "csv", "startPeriod": str(today() - timedelta(days=390))},
               lambda b: parse_country("DE", b), 86400),
        _batch("au", AU, {}, lambda b: parse_country("AU", b), 86400),
        _batch("jp-archive", JP + "historical/jgbcme_all.csv", {}, lambda b: parse_country("JP", b), 7 * 86400),
        _batch("jp", JP + "jgbcme.csv", {}, lambda b: parse_country("JP", b), 86400),
    )
    japan = {}
    for k in jp.keys() | recent.keys():
        history = dict(jp.get(k, {}).get("history", []))
        history.update(recent.get(k, {}).get("history", []))
        japan[k] = {**(recent.get(k) or jp[k]), "history": sorted(history.items())}
    sources = [
        ("DE", "EUR", "spot", de, "Source: Deutsche Bundesbank", DE + "?format=csv"),
        ("AU", "AUD", "interpolated", au, f"Source: Reserve Bank of Australia {today().year}", AU),
        ("JP", "JPY", "jgb", japan, "Ministry of Finance, Japan · PDL 1.0", JP + "jgbcme.csv"),
    ]
    return {country: {"currency": currency, "method": method, "source": source, "url": url,
                      "series": {k: series(v, k, source, url) for k, v in group.items()}}
            for country, currency, method, group, source, url in sources}
