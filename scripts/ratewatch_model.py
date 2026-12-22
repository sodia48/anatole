"""Offline walk-forward benchmark. Never served by the forecast endpoint."""
import json
import sys
from collections import Counter
from datetime import datetime, timedelta
from pathlib import Path
from statistics import mean

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/"apps/api"))
from app.services.ratewatch import DATA, DIRECTIONS, direction, finite, instant
from app.services.boc_calendar import TORONTO

# Pre-specified publication gates, independent of the observed backtest scores.
MIN_TEST, MIN_PER_CLASS, MAX_ECE, SKILL = 80, 15, .08, .05
FEATURES = ("cpi","core","unemployment","gdp","wages","cad","fed")


def vintage(rows, key, at):
    # One first release per period. Signed changes must be those published then.
    usable = [r for r in rows if r["key"]==key and r.get("first_release") is True
              and r.get("source","").startswith("https://") and finite(r["change"])
              and instant(r["published"]) <= instant(r["seen"]) < at
              and at - instant(r["published"]) < timedelta(days=125)]
    if not usable:
        return None
    return direction(max(usable,key=lambda r:instant(r["published"]))["change"])


def estimate(history, x):
    # Categorical naive Bayes with Laplace smoothing, trained on past meetings only.
    weights=[]
    for y in DIRECTIONS:
        group=[v for v,k in history if k==y]
        w=1+len(group)
        for key, val in x.items():
            if val is not None:
                w*=(1+sum(v.get(key)==val for v in group))/(3+sum(v.get(key) is not None for v in group))
        weights.append(w)
    return [w/sum(weights) for w in weights]


def evaluate(rows, vintages):
    past, scores = [], []
    coverage = Counter({k:0 for k in FEATURES})
    ordered=sorted(rows,key=lambda r:r["date"])
    for previous, release in zip(ordered,ordered[1:]):
        at=datetime.fromisoformat(release["date"]).replace(tzinfo=TORONTO)-timedelta(days=1)
        if previous["date"] >= at.date().isoformat():
            continue
        x={k:vintage(vintages,k,at) for k in FEATURES}
        coverage.update(k for k in x if x[k] is not None)
        x["last"]=direction(previous["change_bps"])
        actual=direction(release["change_bps"])
        if len(past)>=18:
            pred=estimate(past,x)
            base=estimate(past,{})
            def loss(prob):
                return sum((p-int(actual==k))**2 for p,k in zip(prob,DIRECTIONS))
            scores.append((actual,loss(pred),loss(base),max(pred),int(DIRECTIONS[pred.index(max(pred))]==actual)))
        past.append((x,actual))
    if not scores:
        return {"eligible":False,"n":0}
    n=len(scores)
    calibration=[]
    for start in range(0,100,20):
        block=[s for s in scores if start<=100*s[3]<start+20]
        if block:
            calibration.append([start,len(block),mean(s[3] for s in block),mean(s[4] for s in block)])
    ece=sum(m*abs(p-f) for _,m,p,f in calibration)/n
    classes=Counter(s[0] for s in scores)
    bs,naive=(mean(s[i] for s in scores) for i in (1,2))
    halves=[mean(s[1]-s[2] for s in part) for part in (scores[:n//2],scores[n//2:]) if part]
    eligible=(n>=MIN_TEST and all(classes[k]>=MIN_PER_CLASS for k in DIRECTIONS)
              and all(coverage[k]>=MIN_TEST for k in FEATURES) and ece<=MAX_ECE
              and bs<=(1-SKILL)*naive and max(halves)<0)
    return {"n":n,"classes":classes,"vintages":coverage,"brier":bs,"baseline":naive,
            "accuracy":mean(s[4] for s in scores),"ece":ece,"bins":calibration,
            "excess_brier_by_half":halves,"eligible":eligible}


if __name__=="__main__":
    inputs=json.loads(Path(sys.argv[1]).read_bytes()) if len(sys.argv)>1 else []
    print(json.dumps(evaluate(json.loads((DATA/"boc_decision_archive.json").read_bytes()),inputs),indent=2))
