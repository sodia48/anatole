"""Offline, append-only editorial intake. No URL from an import is fetched."""
import argparse
import json
import sys
from datetime import UTC, date, datetime
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"apps/api"))
from app.services.ratewatch import DATA, instant, normalize
from app.services.ratewatch_survey import INDEX, links, parse


def validate(book, items, now):
    if not isinstance(items, list) or len(items)>1000:
        raise ValueError("expected at most 1000 observations")
    accepted, rejected, repeats = [], [], 0
    def key(x):
        return x["provider"],x["meeting"],x["version"]
    known = {key(x):x for x in book["observations"]}
    for i,item in enumerate(items,1):
        try:
            normalized = normalize(item,book["sources"],now)
            identity = key(normalized)
            previous = known.get(identity)
            if previous:
                if previous != normalized:
                    raise ValueError("immutable version")
                repeats += 1
                continue
            prior = [x for k,x in known.items() if k[:2]==identity[:2]]
            if prior and any(r["version"]>=identity[2] or instant(r["observed"])>instant(normalized["observed"])
                             for r in prior):
                raise ValueError("out of sequence")
            if normalized["meeting"] in book["releases"] and instant(normalized["observed"]) >= instant(
                    book["releases"][normalized["meeting"]]["cutoff"]):
                raise ValueError("after release")
            accepted.append(normalized)
            known[identity] = normalized
        except (KeyError,ValueError,TypeError,OverflowError,AttributeError) as exc:
            rejected.append({"row":i,"reason":str(exc)[:110]})
    return accepted, rejected, repeats


def release(book, item, now):
    """Manually checked release clock, append only. Match the Bank statement by date."""
    day = date.fromisoformat(item["meeting"]).isoformat()
    scheduled, published = instant(item["scheduled"]), instant(item["published"])
    from app.services.boc_calendar import TORONTO
    source = f"https://www.bankofcanada.ca/{day[:4]}/{day[5:7]}/fad-press-release-{day}/"
    if (item.get("verified") is not True or item["url"] != source or published > now
            or published.astimezone(TORONTO).date().isoformat() != day
            or scheduled.astimezone(TORONTO).date().isoformat() != day):
        raise ValueError("verify publication time and URL against the Bank release")
    row = {"cutoff": min(scheduled,published).isoformat(), "scheduled":scheduled.isoformat(),
           "published":published.isoformat(), "statement":source}
    previous = book["releases"].get(day)
    if previous and previous != row:
        raise ValueError("immutable release")
    book["releases"][day] = row
    return previous is None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("file",nargs="?",type=Path)
    parser.add_argument("--apply",action="store_true")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--survey",action="store_true")
    mode.add_argument("--release",action="store_true")
    args=parser.parse_args()
    path=DATA/"ratewatch.json"
    source=path.read_bytes()
    book=json.loads(source)
    if args.survey:
        import httpx
        with httpx.Client(timeout=10,follow_redirects=False) as client:
            def load(url):
                res=client.get(url)
                res.raise_for_status()
                if len(res.content)>1_000_000:
                    raise ValueError("unexpected page")
                return res.text
            url=links(load(INDEX))[0]
            entry=parse(load(url),url,date.today())
            if entry["published"]<book["survey"]["published"]:
                raise ValueError("rollback")
            print(url,entry["published"],len(entry["values"]))
            if entry==book["survey"]:
                print("unchanged")
                return
            book["survey"]=entry
    else:
        if not args.file or args.file.stat().st_size>2_000_000:
            parser.error("supply a bounded JSON file")
        items=json.loads(args.file.read_bytes())
        if args.release:
            if not release(book, items, datetime.now(UTC)):
                print("unchanged")
                return
            print("reviewed",items["meeting"])
            items=[]
        accepted,rejected,repeats=validate(book,items,datetime.now(UTC))
        print(json.dumps({"accepted":len(accepted),"replays":repeats,"rejections":rejected},ensure_ascii=False))
        if rejected:
            raise SystemExit(1)
        if not accepted and not args.release:
            return
        book["observations"].extend(accepted)
    if args.apply:
        if path.read_bytes()!=source:
            raise RuntimeError("concurrent change")
        temp=path.with_suffix(".tmp")
        with temp.open("x",encoding="utf8") as out:
            out.write(json.dumps(book,ensure_ascii=False,indent=2)+"\n")
        temp.replace(path)


if __name__=="__main__":
    main()
