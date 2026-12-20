"""Bilingual, deterministic answers from the read-only Private Markets index."""

from __future__ import annotations

import asyncio
import re
import sqlite3
from contextlib import closing
from datetime import UTC, date, datetime, timedelta
from urllib.parse import urlencode

from app.schemas.workspace import AssistantLink, AssistantResponse, AssistantSource
from app.services import pm_index
from app.services.pm_queries import Filters, Markets, start_on


_REGIONS = {
    "AB": "alberta", "BC": "british columbia|colombie britannique", "MB": "manitoba",
    "NB": "new brunswick|nouveau brunswick", "NL": "newfoundland(?: and labrador)?|terre neuve(?: et labrador)?",
    "NS": "nova scotia|nouvelle ecosse", "NT": "northwest territories|territoires du nord ouest",
    "NU": "nunavut", "ON": "ontario", "PE": "prince edward island|ile du prince edouard",
    "QC": "quebec", "SK": "saskatchewan", "YT": "yukon",
}
_CITIES = ("montreal", "toronto", "vancouver", "ottawa", "calgary", "edmonton", "halifax", "winnipeg",
           "laval", "sherbrooke", "victoria", "saskatoon", "waterloo", "hamilton", "gatineau")
_CATALOG = "https://www.sec.gov/data-research/sec-markets-data/form-d-data-sets"
_FX = "https://www.bankofcanada.ca/rates/exchange/daily-exchange-rates/"
_BASE = "/marches-prives"
_TOP = 5


def _norm(message: str) -> str:
    return pm_index.norm(re.sub("[’‘‒–—‑]", " ", message[:1200]))


def _topic(text: str) -> str | None:
    """Keep broad public-market, government-benefit and personal advice prompts in their own routes."""
    if re.search(r"\b(?:que fait|what does|ecosysteme|ecosystem|projets de|projects of|partenaires de|partners of|relation entre|relationship between|fiche entreprise|company profile|modele economique de|business model of|investisseurs de|investors in)\b", text):
        from app.services.pm_intelligence import named
        if named(text):
            return "profile"
    if re.search(r"\b(?:pre ipo|preipo|radar ipo)\b", text) or (
        re.search(r"\b(?:ipo|ipos|introduction en bourse|entree en bourse|going public|go public)\b", text)
        and re.search(r"\b(?:prepar\w*|plan\w*|candidate\w*|signaux|signals|private|prive\w*|filing\w*)\b", text)
    ):
        return "radar"
    if re.search(r"\b(?:government (?:support|aid|investments?|funding|grants?)|"
                 r"(?:funding|investments?) (?:from|by) (?:the )?government|"
                 r"(?:investissements?|financements?|aides?|subventions?) (?:public\w*|gouvernement\w*|du gouvernement)|"
                 r"(?:aides?|subventions?) publiques?)\b", text) and re.search(
                     r"\b(?:entreprises?|beneficiaires?|societes?|projets?|businesses|companies|firms?|"
                     r"recipients?|startups?|private markets|marches prives|projects?|who|qui)\b", text):
        return "support"
    if re.search(r"\b(?:acquisitions?|fusions?|mergers?|takeovers?)\b", text) and re.search(
            r"\b(?:quelles?|what|which|announc\w*|annonc\w*|private|prive\w*|trimestre|quarter|recent\w*)\b", text):
        return "deals"
    if re.search(r"\b(?:qui (?:a )?investi\w*|who (?:has |is )?invest\w*|(?:investisseurs?|investors?) "
                 r"(?:les plus |most )?acti\w*|most active investors?|investisseurs? (?:de|dans|en)|investors? in)\b", text):
        return "investors"
    if re.search(r"\b(?:marches? prives?|private markets?|entreprises? privees?|societes? privees?|"
                 r"private (?:companies|firms|placements?|investments?|equity|debt|funding|financing)|"
                 r"(?:placements?|investissements?|financements?|dette) prive\w*|levees? de fonds|"
                 r"(?:rondes? de )?financement des entreprises|funding rounds?|"
                 r"(?:best|top|most|well) funded (?:companies|startups|firms)|mieux financees?|"
                 r"venture capital|capital risque)\b", text):
        return "funding"
    return None


def match_private(message: str) -> bool:
    text = _norm(message)
    if re.search(r"\b(?:my portfolio|mon portefeuille|mes positions|my positions|etfs?|fnb|options?)\b", text):
        return False
    return bool(_topic(text))


def _period(text: str, today: date) -> tuple[date | None, date]:
    if re.search(r"\b(?:ce trimestre|this quarter|current quarter|dernier trimestre|last quarter|previous quarter)\b", text):
        start = today.replace(month=((today.month - 1) // 3) * 3 + 1, day=1)
        if re.search(r"\b(?:dernier trimestre|last quarter|previous quarter)\b", text):
            end = start - timedelta(days=1)
            return end.replace(month=end.month - 2, day=1), end
        return start, today
    if re.search(r"\b(?:ce mois|this month)\b", text):
        return today.replace(day=1), today
    if re.search(r"\b(?:cette annee|this year|ytd|year to date)\b", text):
        return today.replace(month=1, day=1), today
    if re.search(r"\b(?:last year|annee derniere)\b", text):
        return date(today.year - 1, 1, 1), date(today.year - 1, 12, 31)
    months = re.search(r"\b([1-9]\d?) (?:derniers? )?(mois|months?|jours?|days?|ans?|years?)\b", text)
    if months:
        n, unit = int(months[1]), months[2]
        if unit.startswith(("d", "j")):
            return today - timedelta(days=n - 1), today
        return start_on(f"{n}M" if unit.startswith("m") else f"{n}Y", today), today
    year = re.search(r"\b(20\d{2})\b", text)
    if year:
        y = int(year[1])
        return date(y, 1, 1), today if re.search(r"\b(?:since|depuis)\b", text) else min(today, date(y, 12, 31))
    return None, today


def _scope(raw: str, text: str) -> tuple[list[str], list[str]]:
    regions = [code for code, label in _REGIONS.items()
               if re.search(rf"\b(?:{label})\b", text) or re.search(rf"\b{code}\b", raw)]
    cities = [name for name in _CITIES if re.search(rf"\b{name}\b", text)]
    if re.search(r"\b(?:a quebec|quebec city|ville de quebec)\b", text):
        cities.append("quebec")
    return regions, cities


class _Answer:
    def __init__(self, db, raw: str, lang: str):
        self.en = lang == "en"
        self.lang = "en" if self.en else "fr"
        self.text = _norm(raw)
        self.topic = _topic(self.text)
        self.view = "deals" if self.topic == "funding" else self.topic or "overview"
        self.title = self.t("Marchés privés", "Private markets")
        self.sources: dict[str, str] = {}
        self.regions, self.cities = _scope(raw, self.text)
        self.compare = len(self.regions) > 1
        self.private = bool(re.search(r"\b(?:entreprises? privees?|societes? privees?|private (?:companies|firms))\b", self.text))
        self.ai = bool(re.search(r"\b(?:ia|intelligence artificielle|artificial intelligence)\b", self.text)
                       or re.search(r"\bAI\b", raw) or self.en and re.search(r"\bai\b", self.text))
        self.start, end = _period(self.text, pm_index.today())
        self.filters = Filters(
            lang=self.lang, province=self.regions[0] if len(self.regions) == 1 else "",
            city=self.cities[0] if len(self.cities) == 1 else "", since=self.start,
            sector=self.t("Intelligence artificielle", "Artificial intelligence") if self.ai else "",
        )
        self.market = Markets(db, self.filters)
        self.market.end = end.isoformat()
        db.create_function("fold", 1, pm_index.norm, deterministic=True)

    def t(self, fr: str, en: str) -> str:
        return en if self.en else fr

    def result(self, reply: str, *, dated: bool = True) -> dict:
        params = {"view": self.view, "lang": self.lang}
        if dated:
            for key in ("province", "city", "since", "sector", "kind", "status"):
                if value := getattr(self.filters, key):
                    params[key] = str(value)
            period = f"{self.market.start} – {self.market.end}"
            if self.topic == "support" and not self.start:
                period = self.t("Jusqu’au ", "Through ") + self.market.end
            reply += "\n" + period + self.t(" · Couverture partielle.", " · Partial coverage.")
        return {"title": self.title, "answer": reply,
                "sources": [{"name": name, "url": url} for url, name in self.sources.items()],
                "href": _BASE + "?" + urlencode(params)}

    def cite(self, row: dict) -> None:
        source = self.market.read(row)
        url = source.get("source_url", "")
        if url.startswith("https://"):
            self.sources[url] = source.get("source_name") or self.title

    def cash(self, value: float) -> str:
        number = f"{value:,.2f}".removesuffix(".00")
        if not self.en:
            number = number.replace(",", "\u00a0").replace(".", ",")
        return number + " CAD"

    def base(self, *, support=False) -> tuple[str, list]:
        where, args = self.market.corporate(events=True, support=support)
        if self.private:
            where += " AND c.kind='private'"
        table = "support" if support else "events"
        return f" FROM {table} e JOIN c ON c.id=e.company_id WHERE {where}", args

    def none(self) -> dict:
        if self.topic == "support":
            for source in self.market.sources.values():
                if any(x in source.get("source_name", "").lower() for x in ("grant", "contribution", "sodec", "subvention")):
                    self.cite(source)
        elif self.topic == "funding":
            self.sources[_CATALOG] = "SEC EDGAR · Form D"
        detail = self.t(" avec statut privé confirmé", " with confirmed private status") if self.private else ""
        return self.result(self.t(
            f"Aucun résultat documenté{detail} pour ces critères. Cela ne prouve pas l’absence d’activité.",
            f"No documented matches{detail} for these filters. Activity may exist outside our coverage."))

    def funding(self) -> dict:
        self.title = self.t("Financements recensés", "Recorded financing")
        base, args = self.base()
        base += " AND e.funding=1"
        if self.compare:
            base += " AND "+ self.market.at_event("province") +" IN (" + ",".join("?" * len(self.regions)) + ")"
            args.extend(self.regions)
        key = self.market.at_event("province") if self.compare else "c.id"
        label = self.market.at_event("province") if self.compare else "c.name"
        rows = self.market.all(
            f"SELECT {key} id,{label} name, SUM(e.cad) total,COUNT(e.cad) priced,COUNT(*) n" + base
            + f" GROUP BY {key} ORDER BY total DESC,name,id LIMIT ?", [*args, len(self.regions) if self.compare else _TOP])
        lines = []
        if not rows and self.private and not self.compare:
            # Preserve the requested boundary. Separate examples are explicitly unclassified.
            examples = self.market.all(
                "SELECT c.name,e.info,e.date,e.cad" + base.replace("c.kind='private'", "c.kind='unknown'")
                + " AND e.cad IS NOT NULL AND json_extract(c.info,'$.exchange') IS NULL"
                " ORDER BY e.cad DESC,e.id LIMIT 3", args)
            if examples:
                lines.append(self.t(
                    "Aucun classement fiable des sociétés privées confirmées. Placements distincts dont le statut boursier reste à confirmer",
                    "No reliable ranking of confirmed private companies. Separate placements with unconfirmed listing status"))
                for r in examples:
                    self.cite(r)
                    lines.append(f"{r['name']} · {self.cash(r['cad'])} · {r['date']}")
                self.sources[_FX] = self.t("Banque du Canada · change", "Bank of Canada · exchange rates")
                return self.result("\n".join(lines))
        if not rows:
            return self.none()
        for row in rows:
            if row["priced"]:
                lines.append(f"{row['name']} · {self.cash(row['total'])} · {row['priced']}/{row['n']} "
                             + self.t("opérations chiffrées", "deals with amounts"))
            else:
                lines.append(f"{row['name']} · " + self.t("montant non publié", "amount unavailable"))
            for src in self.market.all("SELECT e.info" + base + f" AND {key}=? ORDER BY e.cad DESC,e.id LIMIT 1",
                                       [*args, row["id"]]):
                self.cite(src)
        if self.compare:
            for code in self.regions:
                if not any(r["id"] == code for r in rows):
                    lines.append(code + self.t(" · aucun résultat documenté", " · no documented match"))
        if self.market.all("SELECT 1" + base + " AND e.currency='USD' AND e.cad IS NOT NULL LIMIT 1", args):
            self.sources[_FX] = self.t("Banque du Canada · change", "Bank of Canada · exchange rates")
        note = self.t("Montants documentés, y compris les ventes de titres déclarées. Les conversions sont indicatives.",
                      "Documented amounts include reported securities sales. Currency conversions are indicative.")
        if not self.private:
            note += self.t(" Les émetteurs peuvent être cotés ou de statut inconnu.",
                           " Issuers may be listed or have unknown listing status.")
        return self.result("\n".join([*lines, note]))

    def investors(self) -> dict:
        self.title = self.t("Investisseurs identifiés", "Named investors")
        base, args = self.base()
        base = base.replace(" WHERE ", " JOIN participants p ON p.event_id=e.id JOIN investors i ON i.id=p.investor_id WHERE ", 1)
        base += " AND e.funding=1"
        if not self.ai and not self.cities and not self.regions:
            target = re.search(r"\b(?:invest\w* (?:in|dans)|investisseurs? de) (.+)$", self.text)
            if target and target[1] not in {"canada", "le canada", "private markets", "les marches prives"}:
                name = re.split(r"\b(?:since|depuis|in|en) 20\d\d\b", target[1])[0].strip()
                candidates = self.market.all(
                    "SELECT c.id FROM c WHERE c.id IN (SELECT DISTINCT company_id FROM participants)"
                    " AND (fold(c.name)=? OR EXISTS(SELECT 1 FROM json_each(c.info,'$.aliases')"
                    " WHERE fold(value)=?)) LIMIT 2", [name, name])
                if len(candidates) != 1:
                    return self.result(self.t("Précisez le nom légal de l’entreprise ou le secteur recherché.",
                                              "Specify the company’s legal name or the sector of interest."), dated=False)
                base += " AND c.id=?"
                args.append(candidates[0]["id"])
        rows = self.market.all("SELECT i.id,i.name,COUNT(DISTINCT e.id) n" + base
                               + " GROUP BY i.id ORDER BY n DESC,i.name,i.id LIMIT ?", [*args, _TOP])
        if not rows:
            return self.none()
        lines = []
        for r in rows:
            sample = self.market.all("SELECT e.info,c.name company,e.date" + base
                                     + " AND i.id=? ORDER BY e.date DESC,e.id LIMIT 1", [*args, r["id"]])[0]
            self.cite(sample)
            lines.append(f"{r['name']} · {r['n']} · {sample['company']} ({sample['date']})")
        lead = self.t("Nombre de financements documentés et dernier exemple par investisseur.",
                      "Number of documented financings and latest example for each investor.")
        if self.cities:
            lead += self.t(" La ville est celle de l’entreprise financée.", " The city refers to the funded company.")
        return self.result("\n".join([lead, *lines]))

    def support(self) -> dict:
        self.title = self.t("Aides publiques", "Government support")
        if re.search(r"\b(?:versees?|paid|disbursed)\b", self.text):
            self.filters.status = "paid"
        base, args = self.base(support=True)
        rows = self.market.all("SELECT e.*,c.name company" + base + " ORDER BY e.cad DESC,e.date DESC,e.id LIMIT ?",
                               [*args, _TOP])
        if not rows:
            return self.none()
        lines = []
        labels = {"announced": self.t("annoncé", "announced"), "committed": self.t("engagé", "committed"),
                  "paid": self.t("versé", "paid")}
        for row in rows:
            self.cite(row)
            r = self.market.read(row)
            lines.append(" · ".join(x for x in (r["company"], r.get("agency"), self.cash(r["cad"]),
                                                 labels[r["status"]], r["date"]) if x))
        return self.result("\n".join([self.t("Principales aides recensées. Un engagement ne confirme pas un versement.",
                                             "Largest recorded awards. A commitment does not confirm payment."), *lines]))

    def acquisitions(self) -> dict:
        self.title = self.t("Opérations stratégiques", "Strategic transactions")
        self.filters.kind = "merger" if re.search(r"\b(?:fusions?|mergers?)\b", self.text) else "acquisition"
        if re.search(r"\b(?:annonce\w*|announced)\b", self.text):
            self.filters.status = "announced"
        base, args = self.base()
        rows = self.market.all("SELECT e.*, c.name company" + base +
                               " AND e.deal=1 ORDER BY e.date DESC,e.id LIMIT ?", [*args, _TOP])
        if not rows:
            return self.none()
        lines = []
        for row in rows:
            self.cite(row)
            r = self.market.read(row)
            lines.append(" · ".join(x for x in (r["company"], r.get("title"), r["date"]) if x))
        return self.result("\n".join(lines))

    def radar(self) -> dict:
        self.title = self.t("Radar pré-IPO", "Pre-IPO Radar")
        base, args = self.base()
        rows = self.market.all(
            "SELECT e.*,c.name company" + base +
            " AND c.radar IN ('filed','preparation','confirmed') AND e.kind IN ('ipo_filing','ipo_confirmed','ipo_statement')"
            " AND e.status NOT IN ('cancelled','unconfirmed') ORDER BY e.date DESC,e.id LIMIT ?", [*args, _TOP])
        if not rows:
            return self.none()
        lines = []
        for row in rows:
            self.cite(row)
            r = self.market.read(row)
            lines.append(f"{r['company']} · {r['title']} · {r['date']}")
        return self.result("\n".join([*lines, self.t(
            "Ces signaux ne garantissent aucune cotation. Aucune probabilité n’est calculée.",
            "These signals do not guarantee a listing. No probability is calculated.")]))

    def profile(self):
        from app.services.pm_intelligence import named
        self.view = "overview"
        keys = named(self.text)
        result = self.market.company(keys[0])
        if not result:
            return self.none()
        x = result["company"]
        parts = [x["name"], x.get("description"), x.get("sector")]
        if x.get("activities"):
            parts.append(self.t(*x["activities"]))
        for url in (x.get("source_url"), x.get("evidence"), x.get("website")):
            if url:
                self.sources[url] = x["name"]
        for name, location, fr, en, url in x.get("projects", []):
            parts.append(f"{name} · {location} · {self.t(fr, en)}")
            self.sources[url] = name
        for key, name, fr, en, url, day in x.get("links", []):
            if len(keys) == 1 or key in keys:
                parts.append(f"{name} · {self.t(fr, en)}" + (f" · {day}" if day else ""))
                self.sources[url] = x["name"]
        if len(keys) > 1 and not any(r[0] in keys for r in x.get("links", [])):
            parts.append(self.t("Aucun lien direct vérifié.", "No verified direct relationship."))
        for event in result["events"][:3]:
            if event.get("participants"):
                parts.append(event["date"] + " · " + ", ".join(p["name"] for p in event["participants"]))
                self.sources[event["source_url"]] = event["source_name"]
        parts.append(self.t("Couverture partielle. Aucun lien déduit.", "Partial coverage. No inferred ties."))
        return self.result("\n".join(filter(None, parts)), dated=False)

    def answer(self) -> dict:
        if self.topic == "profile":
            return self.profile()
        if (not self.topic or len(self.cities) > 1 or self.compare and self.topic != "funding"
                or self.start and self.start.isoformat() > self.market.end
                or len(re.findall(r"\b20\d{2}\b", self.text)) > 1
                or re.search(r"\b(?:comparer?|comparison|comparaison)\b", self.text) and not self.compare):
            return self.result(self.t("Précisez une opération, une période ou deux provinces à comparer.",
                                      "Specify a transaction type, a period or two provinces to compare."), dated=False)
        return {"funding": self.funding, "investors": self.investors, "deals": self.acquisitions,
                "support": self.support, "radar": self.radar}[self.topic]()


def report_private(message: str, lang: str) -> dict:
    try:
        with closing(pm_index.connect()) as db:
            return _Answer(db, message[:1200], lang).answer()
    except (FileNotFoundError, sqlite3.Error):
        return {"title": "Private markets" if lang == "en" else "Marchés privés", "href": _BASE, "sources": [],
                "answer": ("The private markets index is temporarily unavailable. No figures can be verified."
                           if lang == "en" else "L’index des marchés privés est momentanément indisponible. Aucun chiffre ne peut être vérifié.")}


async def private_response(message: str, lang: str | None = None) -> AssistantResponse:
    if lang is None:
        lang = "en" if re.search(r"\b(?:who|which|what|private|companies|investors|government)\b", _norm(message)) else "fr"
    report = await asyncio.to_thread(report_private, message, lang)
    return AssistantResponse(
        intent="private_markets", title=report["title"], answer=report["answer"], confidence="limitée",
        links=[AssistantLink(label="Explore private markets" if lang == "en" else "Explorer les marchés privés",
                             href=report["href"])],
        sources=[AssistantSource(label=r["name"], detail=r["url"], status="delayed") for r in report["sources"]],
        disclaimer=("Public information only. Historical amounts can be revised. No investment advice."
                    if lang == "en" else "Données publiques partielles et révisables. Aucun conseil en placement."),
        generated_at=datetime.now(UTC),
    )
