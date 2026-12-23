"""Import ponctuel des positions IBKR Flex. Python 3.10+, sans dépendances."""
import csv
import datetime as dt
import getpass
import http.client
import io
import os
import re
import ssl
import sys
import time
import urllib.parse
import warnings
import xml.etree.ElementTree as ET
from decimal import Decimal
from pathlib import Path

HOST = "ndcdyn.interactivebrokers.com"
LIMIT = 2_000_000


def request(action, token, query):
    if action not in {"SendRequest", "GetStatement"}:
        raise ValueError
    params = urllib.parse.urlencode({"t": token, "q": query, "v": "3"})
    conn = http.client.HTTPSConnection(HOST, timeout=25, context=ssl.create_default_context())
    try:
        conn.request("GET", "/AccountManagement/FlexWebService/" + action + "?" + params,
                     headers={"User-Agent": "AnatoleLocalPortfolio/1.0", "Cache-Control": "no-store"})
        res = conn.getresponse()
        if res.status != 200:
            raise ValueError
        raw = res.read(LIMIT + 1)
        if len(raw) > LIMIT:
            raise ValueError
        return raw.decode("utf-8-sig").strip()
    finally:
        conn.close()


def xml(text):
    if len(text) > 16384 or "<!" in text:
        raise ValueError
    return ET.fromstring(text)


def download(token, query, fetch=request, pause=time.sleep):
    if not re.fullmatch(r"[0-9]+", query) or not token.strip():
        raise ValueError
    response = xml(fetch("SendRequest", token, query))
    ref = (response.findtext(".//ReferenceCode") or "").strip()
    if response.findtext(".//Status") != "Success" or not ref.isdigit():
        raise ValueError
    for delay in (3, 5, 8, 12, 16):
        pause(delay)
        report = fetch("GetStatement", token, ref)
        if report and not report.startswith("<"):
            return report
        if xml(report).findtext(".//ErrorCode") != "1019":
            raise ValueError
    raise TimeoutError


def normalize(text, choose=None):
    reader = csv.reader(io.StringIO(text), strict=True)
    headers = [re.sub("[^a-z0-9]", "", x.lower()) for x in next(reader)]
    if len(set(headers)) != len(headers):
        raise ValueError

    def num(value):
        if not re.fullmatch(r"[0-9]+(?:[.][0-9]+)?", value):
            raise ValueError
        return Decimal(value)

    accounts, seen, rows, dates = {}, set(), [], set()
    for raw in reader:
        if not raw:
            continue
        values = dict(zip(headers, [v.strip() for v in raw], strict=True))

        def field(*keys):
            return next((values[k] for k in keys if values.get(k)), "")

        currency = field("currencyprimary", "currency").upper()
        group = field("clientaccountid", "accountid")
        sym = field("symbol").upper()
        exchange = field("listingexchange", "exchange").upper()
        market = {"TSE": "CA", "TSX": "CA", "TSXV": "CA", "VENTURE": "CA",
                  "NYSE": "US", "ARCA": "US", "AMEX": "US", "NASDAQ": "US", "BATS": "US"}.get(exchange, "")
        if exchange and not market:
            raise ValueError
        suffix = re.search(r"\.(TO|V|CN|NE)$", sym)
        if suffix and ((market and market != "CA")
                       or (exchange in {"TSXV", "VENTURE"} and suffix[1] != "V")
                       or (exchange in {"TSE", "TSX"} and suffix[1] != "TO")):
            raise ValueError
        if exchange in {"TSXV", "VENTURE"} and not sym.endswith(".V"):
            sym += ".V"
        day = field("reportdate")
        kind = field("assetcategory", "assetclass").upper()
        qty = num(field("quantity", "position"))
        price = num(field("markprice"))
        cost = field("costbasisprice")
        if cost:
            num(cost)
        if (not group or currency not in {"CAD", "USD"} or kind not in {"STK", "ETF", "STOCK", "STOCKS"}
                or field("levelofdetail").upper() != "SUMMARY" or num(field("multiplier")) != 1
                or field("side").upper() != "LONG" or qty <= 0 or price <= 0
                or not re.fullmatch(r"[A-Z0-9][A-Z0-9.:-]{0,24}", sym)
                or not re.fullmatch(r"[0-9]{8}", day) or (group, market, sym) in seen):
            raise ValueError
        dates.add(dt.datetime.strptime(day, "%Y%m%d").date())
        seen.add((group, market, sym))
        if group not in accounts:
            # An offline conversion has no Anatole owner context. Ask for a
            # stable, non-numeric label or mark it as file-relative for review.
            label = choose(reader.line_num) if choose else ""
            if label and not re.fullmatch("[A-Za-z]{1,16}", label):
                raise ValueError
            alias = "Flex-" + label.upper() if label else "Compte " + str(len(accounts)+1)
            if alias in accounts.values():
                raise ValueError
            accounts[group] = alias
        alias = accounts[group]
        rows.append([alias, sym, str(qty), str(price), currency, cost, kind, day, market])
    if not 0 < len(rows) <= 100 or len(dates) != 1:
        raise ValueError
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(["Compte", "Symbole", "Quantité", "Prix", "Devise", "Coût moyen", "Type", "Date", "Marché"])
    writer.writerows(rows)
    return output.getvalue(), next(iter(dates))


def main():
    if len(sys.argv) == 2 and sys.argv[1].lower().endswith(".csv"):
        src = Path(sys.argv[1])
        if src.stat().st_size > LIMIT:
            raise ValueError
        raw = src.read_text(encoding="utf-8-sig")
    elif len(sys.argv) == 1 and sys.stdin.isatty():
        print("Rapport Flex en lecture seule. Aucun ordre. Aucun enregistrement du jeton.")
        query = input("Identifiant numérique de la requête Flex (Query ID) > ").strip()
        with warnings.catch_warnings():
            warnings.simplefilter("error", getpass.GetPassWarning)
            token = getpass.getpass("Jeton Flex masqué > ").strip()
        raw = download(token, query)
        del token
    else:
        raise ValueError
    def choose(line):
        return input(f"Ligne {line} · alias stable (1–16 lettres, sans nom ni numéro, "
                     "Entrée pour une association manuelle) > ").strip()

    csv_text, day = normalize(raw, choose if sys.stdin.isatty() else None)
    if any(not row[-1] for row in list(csv.reader(io.StringIO(csv_text)))[1:]):
        print("Place absente. Complète la colonne Marché avant import. La devise seule ne suffit pas.")
    path = Path("Anatole-positions-" + day.isoformat() + "-" + dt.datetime.now().strftime("%H%M%S") + ".csv")
    with open(path, "x", encoding="utf-8-sig", newline="",
              opener=lambda name, flags: os.open(name, flags, 0o600)) as file:
        file.write(csv_text)
    print("Relevé local créé dans le dossier courant.", path.name)
    print("Sur /portefeuille, choisis Ajouter un compte puis IBKR. Vérifie la place, la date, le taux et le total.")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit("Annulé.")
    except Exception:
        sys.exit("Échec. Vérifie la configuration Flex, le format du relevé et les actifs acceptés dans le guide. Aucun détail de compte affiché.")
