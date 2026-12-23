"""RateWatch. No vote, price or probability is inferred from a missing observation."""
from __future__ import annotations

import json
import math
import re
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

from app.services.boc_calendar import TORONTO
from app.services.ratewatch_calendar import utc

DATA = Path(__file__).parents[1] / "data"
DIRECTIONS = ("cut", "hold", "hike")
LAGS = (1, 7, 30)
# Distinct observation series and conservatively defined editorial limits.
METHODS = {"institution", "corra_ois", "coa"}
RIGHTS = "store-derive-redistribute"


def instant(value):
    if not isinstance(value, str) or not re.fullmatch(
        r"\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)", value
    ):
        raise ValueError("timezone")
    return datetime.fromisoformat(value).astimezone(UTC)


def finite(x, low=-1000, high=1000):
    return type(x) in (float, int) and low <= x <= high and math.isfinite(x)


def vector(v):
    return isinstance(v, list) and len(v) == 3 and all(finite(x, 0, 100) for x in v) and abs(sum(v)-100) < 1e-7


def direction(bp):
    return "hike" if bp > 0 else "cut" if bp < 0 else "hold"


def binary(expected, lower, upper):
    """The third outcome is excluded by assumption, not a measured zero."""
    if not all(finite(x) for x in (expected, lower, upper)) or not lower <= expected <= upper or lower >= upper:
        raise ValueError("bounds")
    if lower != 0 and upper != 0:
        raise ValueError("adjacency requires a hold")
    high = 100 * (expected - lower) / (upper - lower)
    return [100-high, high, None] if lower < 0 else [None, 100-high, high]


def coa_move(price, periods, effective, target, basis_bp):
    """Solve the ACT/365 compounded index. Supply actual business-day spans,
    including weekend carries, and known fixings. Only one change per contract.
    Future pre-change CORRA = target + independently documented basis.
    """
    if not finite(price, 75, 110) or not finite(target, -10, 25) or not finite(basis_bp, -200, 200):
        raise ValueError("COA inputs")
    if not isinstance(periods, list) or not 2 <= len(periods) <= 31:
        raise ValueError("COA calendar")
    effective = date.fromisoformat(effective)
    start = cursor = effective.replace(day=1)
    factors = []
    for part in periods:
        span = part["days"]
        if type(span) is not int or not 1 <= span <= 7 or cursor.isoformat() != part["date"]:
            raise ValueError("COA spans")
        known = part.get("realized")
        if known is not None and (not finite(known, -10, 25) or cursor >= effective):
            raise ValueError("CORRA fixing")
        if cursor < effective < cursor + timedelta(days=span):
            raise ValueError("non-business effective date")
        factors.append((span, known, cursor >= effective))
        cursor += timedelta(days=span)
    if cursor.day != 1 or not 28 <= (cursor-start).days <= 31 or effective == start:
        raise ValueError("incomplete month")
    def implied(move):
        return math.prod(1 + span * (r if r is not None else target + (basis_bp + post * move)/100) / 36500
                         for span, r, post in factors)
    goal = 1 + (100-price) * (cursor-start).days / 36500
    lo, hi = -1000, 1000
    if not implied(lo) <= goal <= implied(hi):
        raise ValueError("unidentified")
    for _ in range(55):
        mid = (lo+hi)/2
        if implied(mid) < goal:
            lo = mid
        else:
            hi = mid
    return round((lo+hi)/2, 6)


def normalize(item, sources, now):
    """Trusted allowlist is maintained in reviewed code, never in the upload."""
    x = dict(item)
    allowed = {"meeting","provider","url","method","unit","published","observed","expires",
               "version","verified","rights","withdrawn","direction","p","rate","move","bounds",
               "prior","assumptions","coa","explicit","period"}
    if set(x)-allowed or not isinstance(x.get("provider"), str):
        raise ValueError("schema")
    source = sources.get(x["provider"])
    if not source or not source.get("approved") or source.get("rights") != RIGHTS or x.get("rights") != RIGHTS:
        raise ValueError("rights")
    u = urlsplit(x["url"])
    if u.scheme != "https" or u.netloc not in source["hosts"] or x["url"] not in source["verified_urls"]:
        raise ValueError("unverified URL")
    meeting = date.fromisoformat(x["meeting"]).isoformat()
    if meeting != x["meeting"] or x["period"] != meeting or x["verified"] is not True or x.get("explicit") is not True:
        raise ValueError("explicit meeting required")
    pub, seen, expiry = (instant(x[k]) for k in ("published","observed","expires"))
    if not pub <= seen <= now or expiry <= seen or seen.astimezone(TORONTO).date().isoformat() > meeting:
        raise ValueError("dates")
    if type(x["version"]) is not int or x["version"] < 1 or type(x.get("withdrawn", False)) is not bool:
        raise ValueError("version")
    method = x["method"]
    if method not in METHODS or method != source["method"] or x["unit"] != "percent/bp":
        raise ValueError("method or units")
    x.update(provider=source["id"], published=pub.isoformat(), observed=seen.isoformat(), expires=expiry.isoformat())
    if x.get("withdrawn"):
        if any(k in x for k in ("direction","p","rate","move","bounds","coa","prior")):
            raise ValueError("withdrawal must not carry a forecast")
        return x
    for k in ("rate","prior","move"):
        if k in x and not finite(x[k], *(-10, 25) if k!="move" else (-1000, 1000)):
            raise ValueError("number")
    if "p" in x and not vector(x["p"]):
        raise ValueError("probabilities")
    if "direction" in x and x["direction"] not in DIRECTIONS:
        raise ValueError("direction")
    if "move" in x and "direction" in x and direction(x["move"]) != x["direction"]:
        raise ValueError("inconsistent direction")
    if "prior" in x and "rate" in x:
        bp = round((x["rate"]-x["prior"])*100, 6)
        if ("move" in x and abs(x["move"] - bp) > .000051) or ("direction" in x and direction(bp)!=x["direction"]):
            raise ValueError("inconsistent rate")
    if method == "institution":
        if not any(k in x for k in ("direction","p","rate")) or "bounds" in x or "coa" in x:
            raise ValueError("institution")
    else:
        if "p" in x or "direction" in x or not isinstance(x.get("assumptions"), str) or not x["assumptions"].strip():
            raise ValueError("market convention")
        if method == "coa":
            raw = x["coa"]
            if not 0 <= (date.fromisoformat(raw["effective"])-date.fromisoformat(meeting)).days <= 7:
                raise ValueError("effective")
            if any(a.get("realized") is not None and date.fromisoformat(a["date"]) >= pub.astimezone(TORONTO).date()
                   for a in raw["periods"]):
                raise ValueError("future fixing")
            x["move"] = coa_move(**raw)
            x["prior"] = raw["target"]
            x["rate"] = round(x["prior"] + x["move"]/100, 6)
        if "bounds" in x:
            if not isinstance(x["bounds"], list) or len(x["bounds"]) != 2:
                raise ValueError("bounds")
            binary(x["move"], *x["bounds"])
        if "rate" not in x and "move" not in x:
            raise ValueError("missing estimate")
    return x


def leaders(values):
    vals = [x for x in values or [] if x is not None]
    return [DIRECTIONS[i] for i,v in enumerate(values or []) if v is not None and abs(v-max(vals)) < 1e-7]


def panel(entries, meeting, cutoff, as_of, minimum=3, previous=None, first=True):
    if type(minimum) is not int or minimum < 1:
        raise ValueError("threshold")
    by_id = defaultdict(list)
    at = min(cutoff, as_of)
    for x in entries:
        if x["meeting"] != meeting:
            continue
        pub, observed = instant(x["published"]), instant(x["observed"])
        if pub <= observed <= at and observed < cutoff and (previous is None or pub > previous):
            by_id[x["provider"]].append(x)
    rows, missing, markets, history = [], [], [], []
    for provider, values in sorted(by_id.items()):
        values.sort(key=lambda x:(x["published"],x["version"]))
        last = values[-1]
        versions = [x for x in values if x["published"] == last["published"]]
        conflict = len({json.dumps([x.get(k) for k in ("direction","p","rate","move","bounds","withdrawn")])
                        for x in versions}) != 1
        if not conflict:
            history.extend(values)
        status = ("conflict" if conflict else "withdrawn" if last.get("withdrawn") else
                  "expired" if instant(last["expires"]) <= at else "")
        if status:
            missing.append({"provider":provider,"status":status})
            continue
        x = {**last, "previous": next((o.get("direction") for o in reversed(values)
                                      if o["published"] < last["published"]), None)}
        if x["method"] == "institution":
            rows.append(x)
        else:
            if first and "bounds" in x:
                x["p"] = binary(x["move"], *x["bounds"])
            markets.append(x)
    market = min(markets, key=lambda x:(x["method"]!="corra_ois", x["provider"]), default=None)
    votes = [x for x in rows if x.get("direction")]
    dist = [x for x in rows if vector(x.get("p"))]
    counts = [sum(x["direction"]==k for x in votes) for k in DIRECTIONS]
    shares = [100*n/len(votes) for n in counts] if len(votes)>=minimum else None
    mean = [sum(x["p"][i] for x in dist)/len(dist) for i in range(3)] if len(dist)>=minimum else None
    return {"n":len(votes), "counts":counts, "shares":shares, "mean":mean, "probability_count":len(dist),
            "rows":rows, "missing":missing, "market":market, "history":history, "as_of":utc(at),
            "leaders":leaders(shares), "market_leaders":leaders(market.get("p") if market else None)}


def changes(current, old):
    result = {}
    for k in ("shares","mean","market"):
        def sample(x):
            if k == "market":
                row = x.get("market")
                return [row] if row else []
            return [r for r in x["rows"] if r.get("direction" if k=="shares" else "p")]
        def dist(x):
            return (x["market"] or {}).get("p") if k=="market" else x[k]
        x,y = dist(current),dist(old)
        earlier = sample(old)
        delta = [a-b if a is not None and b is not None else None for a,b in zip(x,y)] if x and y else None
        result[k] = {"delta":delta, "observed":max((r["observed"] for r in earlier), default=None),
                     "changed":{r["provider"] for r in sample(current)}!={r["provider"] for r in earlier}}
    return result


def evaluate(events, records, minimum):
    """Only use archived clock times. Never invent a publication hour for older decisions."""
    comparisons, ranks = [], defaultdict(list)
    for event in events:
        if not event.get("cutoff"):
            continue
        end = instant(event["cutoff"])
        outcome = direction(event["change_bps"])
        for lag in (0, *LAGS):
            point = panel(records, event["date"], end, end-timedelta(days=lag), minimum)
            for row in point["rows"] + ([point["market"]] if point["market"] else []):
                v = row.get("p")
                estimate = row.get("rate")
                hit = int(row["direction"]==outcome) if row.get("direction") else None
                brier = sum(((x or 0)/100 - int(d==outcome))**2 for x,d in zip(v,DIRECTIONS)) if vector(v) else None
                error = (estimate-event["rate"])*100 if estimate is not None else None
                score = {"provider":row["provider"],"meeting":event["date"],"lag":lag,
                         "observed":row["observed"],"url":row["url"],"hit":hit,"brier":brier,
                         "expected":estimate,"actual":event["rate"],"outcome":outcome,
                         "vote":row.get("direction"),"surprise":-error if error is not None else None,
                         "mae":abs(error) if error is not None else None}
                comparisons.append(score)
                ranks[(lag,row["provider"])].append(score)
    metrics = []
    for (lag,provider), rows in ranks.items():
        for k in ("hit","mae","brier"):
            vals = [r[k] for r in rows if r[k] is not None]
            if vals:
                metrics.append({"metric":k, "lag":lag,"provider":provider,"value":sum(vals)/len(vals),
                                "n":len(vals), "total":sum(bool(e.get("cutoff")) for e in events)})
    for m in metrics:
        peers = [x for x in metrics if x["lag"]==m["lag"] and x["metric"]==m["metric"] and x["n"]>=8]
        if m["n"]>=8 and len(peers)>=2:
            m["rank"] = 1+sum((x["value"]-m["value"])*(1 if m["metric"]=="hit" else -1)>0 for x in peers)
    return {"records":comparisons,"metrics":metrics}


@lru_cache(maxsize=1)
def dataset():
    book = json.loads((DATA/"ratewatch.json").read_text("utf8"))
    # A source can be suspended independently, without disabling the calendar.
    rows = [normalize(x, book["sources"], datetime.now(UTC)) for x in book["observations"]
            if book["sources"].get(x["provider"], {}).get("approved")]
    return book, rows


def build(policy, now, selected=None, details=False):
    book, records = dataset()
    minimum = book["minimum"]
    actual = [{**x, **book["releases"].get(x["date"],{})} for x in policy["decisions"]]
    last = actual[0] if actual else None
    target = None
    if last:
        old = round(last["rate"]-last["change_bps"]/100,6)
        # Bank's current convention: changes take effect the day after announcement.
        day = date.fromisoformat(last["date"])
        effect = day+timedelta(days=1) if last["change_bps"] else day
        target = old if now.astimezone(TORONTO).date() < effect else last["rate"]
        last = {**last,"old":old,"effective":effect.isoformat(),"direction":direction(last["change_bps"])}
    events = policy["upcoming"]
    meeting = next((x for x in events if selected==x["date"]),events[0] if events else None)
    watch = {"last":last, "target":target, "upcoming":events,"meeting":meeting,"minimum":minimum,
             "checked":policy.get("checked"),"url":policy["url"],"freshness":policy["freshness"],
             "refresh":policy["next_refresh"],"start":book["started"], "now":utc(now)}
    if not meeting:
        return watch
    previous = instant(last["published"]) if last and last.get("published") else None
    watch["sources"] = {k:v["name"] for k,v in book["sources"].items()}
    watch["surprises"] = [x for x in evaluate(actual[:1], records, minimum)["records"]
                          if not x["lag"] and x["surprise"] is not None]
    def at(event, stamp):
        # An assumption on a prior target belongs to its provider, never the current spot.
        return panel(records, event["date"], instant(event["at"]), stamp, minimum, previous,
                     first=event is events[0])
    current = at(meeting, now)
    watch["panel"] = current
    if not details:
        current.pop("history")
    if details:
        stamp = min(now,instant(meeting["at"]))
        watch["changes"] = {str(d):changes(current,at(meeting,stamp-timedelta(days=d))) for d in LAGS}
        watch["track"] = evaluate(actual, records, minimum)
    watch["survey"] = book["survey"]
    watch["trajectory"] = []
    for event in events:
        market = at(event, now)["market"]
        watch["trajectory"].append({"date":event["date"], "rate":market.get("rate") if market else None,
                                    "method":market["method"] if market else None})
    return watch
