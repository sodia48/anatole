import "./RiskLab.css";
import { mountBootstrap } from "./risk-bootstrap.mjs";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { useAccount } from "@/components/providers/AccountProvider";
import { leaders, measure } from "./risk-math.mjs";
import type { PortfolioSnapshot } from "@/lib/types";
import { usePageCopy } from "./PageCopy";

export function RiskLab({ children, snapshot, language, excluded }: {
  children: ReactNode;
  snapshot: PortfolioSnapshot | null;
  language: "fr" | "en";
  excluded: boolean;
}) {
  const root = useRef<HTMLDetailsElement>(null);
  const { user, hydrated, syncState } = useAccount();
  const connecting = !hydrated || syncState === "connecting";
  // Clear the previous CSV before paint without resetting the rest of the lab.
  useLayoutEffect(() => {
    const panel = root.current!.querySelector<HTMLDetailsElement>(".rl-boot")!;
    panel.inert = connecting;
    if (!connecting) return mountBootstrap(panel, language);
  }, [language, user?.id, connecting]);
  const copy = usePageCopy("RiskLabels", language);
  const sectors: Record<string,string> = usePageCopy("PortfolioSectors", language);
  useEffect(() => {
    const el = root.current!;
    const find = <T extends Element = HTMLElement>(selector: string) => el.querySelector<T>(selector)!;
    const input = (key: string) => find<HTMLInputElement>("[data-key="+key+"]");
    const read = (key: string) => input(key).validity.valid ? +input(key).value : NaN;
    const radio = (key: string) => find<HTMLInputElement>("[name="+key+"]:checked").value;
    const put = (key: string, value?: string | null) => {
      find("[data-out="+key+"]").textContent = value ?? copy.na;
    };
    const show = (key: string, yes: boolean) => { find("[data-show="+key+"]").hidden = !yes; };
    const num = (v: number, digits=2) => v.toLocaleString(language+"-CA", {
      minimumFractionDigits:digits, maximumFractionDigits:digits,
    });
    const pct = (v?: number|null) => v == null || !Number.isFinite(v) ? copy.na : num(v*100)+" %";
    const miss = (v?: number,vol?: number) => v==null ? copy.na :
      vol && v<.00005 ? "< "+pct(.0001) : vol && v>.99995 ? "> "+pct(.9999) : pct(v);
    const sample = snapshot?.risk_sample;
    const n = sample?.observations;
    const cause = excluded ? "scope" : sample?.reason ||
      (sample?.end && !(Math.abs(Date.now()-Date.parse(sample.end)) <= 8*86400000) ? "dates" : null);
    const ready = !!snapshot?.base_currency && !cause && !!sample?.capital && sample.daily_mean != null && sample.daily_sigma != null &&
      sample.covered === sample.expected && sample.observations >= 60;
    show("ready", ready);
    show("noData", !ready);
    put("why", copy[cause || "waiting"]);
    put("coverage", sample && !excluded ? sample.covered+"/"+sample.expected : null);
    put("n", !excluded && n ? String(n) : null);

    const scope = find<HTMLSelectElement>("[data-key=sector]");
    const old = scope.value;
    scope.length = 1;
    if (ready && snapshot && sample) {
      const cash = (v: number) => num(v)+" "+snapshot.base_currency;
      put("bookUnit",snapshot.base_currency);
      put("bookValue", cash(sample.capital!));
      put("dates", sample.start+" → "+sample.end);
      put("fx", sample.fx ? "CAD=X" : snapshot.base_currency);
      const bySector = new Map<string,number>();
      put("weights",sample.exposures.map(e => {
        const sector = snapshot.positions.find(p=>p.ticker===e.ticker)?.sector;
        if (sector && !["Non classé","Autres","FNB non ventilé"].includes(sector)) bySector.set(sector, (bySector.get(sector) ?? 0)+e.weight);
        return [e.ticker,e.currency,pct(e.weight),pct(e.variance_share)].join(" · ");
      }).join("\n"));
      for (const [label,w] of bySector) {
        const option = new Option((sectors[label] ?? label)+" · "+pct(w),label);
        option.dataset.weight=String(w);
        scope.add(option);
        if (label === old) option.selected=true;
      }
      put("factors",snapshot.stress_tests?.map(item => {
        const c = item.coverage;
        const v = item.estimated_portfolio_change_percent;
        return [copy[item.key], v == null ? copy.na : pct(v/100)+" / "+cash(v/100*snapshot.total_market_value),
          num(c.coverage_percent,1)+" % ("+c.symbols_available+"/"+c.symbols_expected+")"].join(" · ");
      }).join("\n") || null);
    }

    const unit = input("currency");
    let previous = unit.value;
    function reset() {
      // Restore this simulation only. Book settings and holdings are independent.
      for (const control of el.querySelectorAll<HTMLInputElement>(".rl-manual input"))
        if (control.type === "radio") control.checked = control.defaultChecked;
        else control.value = control.defaultValue;
      for (const select of el.querySelectorAll<HTMLSelectElement>(".rl-manual select")) select.selectedIndex = 0;
      previous = unit.value = "CAD";
      update();
    }
    function update(event?: Event) {
      if (event?.target instanceof Element && event.target.closest(".rl-boot")) return;
      const manual = radio("mode")==="manual";
      el.dataset.mode = manual ? "manual" : "book";
      el.dataset.available = String(ready);
      if (!manual && !ready) return;
      const selected = manual ? +radio("allocation") : 0;
      const capital = manual ? read("capital") : sample!.capital!;
      if (manual) {
        if (unit.value !== previous) {
          if (!confirm(previous+" → "+unit.value+"\n"+copy.switchUnit)) {
            unit.value = previous;
            return;
          }
          previous = unit.value;
        }
        put("scenario", copy.scenario+" · "+unit.value);
        put("manualUnit",unit.value);
        put("capitalUnit",unit.value);
      }
      const currency = manual ? unit.value : snapshot!.base_currency;
      const cash = (v: number) => Number.isFinite(v) ? num(v)+" "+currency : copy.na;
      const days = read(manual ? "days" : "bookDays"), confidence = read(manual ? "confidence" : "bookConfidence");
      const draw = read(manual ? "manualDraw" : "bookDraw");
      const goal = read(manual ? "manualGoal" : "bookGoal")/100;
      const target = goal + draw/capital;
      put("basis",cash(capital)+" · "+days+" "+copy.days);
      put("draw",cash(draw)+" · "+pct(goal));
      const letters = "ABCD";
      const rows = (manual ? [0,1,2,3] : [0]).map(i => measure(capital,
        manual ? read("mu"+i)/100 : sample!.daily_mean!*252,
        manual ? read("sd"+i)/100 : sample!.daily_sigma!*Math.sqrt(252),
        target, days, confidence, manual ? undefined : n));
      function roy(id: string, v?: number | null) {
        if (v == null || !Number.isFinite(v)) {
          put(id);
          put(id+"Exact");
          return;
        }
        put(id, v && Math.abs(v) < .005 ? (v < 0 ? "−" : "")+"<"+num(.01) : num(v || 0));
        put(id+"Exact", String(v).replace(".",language==="fr"?",":"."));
      }
      if (manual) {
        rows.forEach((r,i)=>{
          roy("roy"+i,r?.roy);
          put("risk"+i,miss(r?.miss,r?.vol));
        });
        put("letter",letters[selected]);
        put("best",leaders(rows.map(r=>r?.roy)) || null);
      }
      const r = rows[selected];
      const short = !manual && Number.isFinite(target) && r?.loss == null;
      show("short", short);
      show("invalid", !r && !short);
      put("chance",miss(r?.miss,r?.vol));
      put("target",pct(target));
      put("mean",pct(r?.mu));
      put("vol",pct(r?.vol));
      roy("roy",r?.roy);
      put("confidence",confidence+" %");
      put("loss",pct(r?.loss));
      put("cashLoss",r?.loss == null ? null : cash(r.loss*capital));
      put("net",r && cash(capital*(1+r.mu)-draw));
      show("curve",r?.roy != null);
      if (r?.roy != null) {
        const x = String(Math.max(0,Math.min(480,240-60*r.roy)));
        find("rect").setAttribute("width",x);
        const line = find("[data-marker]");
        line.setAttribute("x1",x);
        line.setAttribute("x2",x);
      }
      const shock = read(manual ? "shock" : "bookShock")/100 * (manual ? 1 : +(scope.selectedOptions[0].dataset.weight ?? 1));
      put("impact",cash(capital*shock));
      put("balance",cash(capital*(1+shock)));
    }
    el.addEventListener("input",update);
    const button = find("[data-reset]");
    button.addEventListener("click",reset);
    update();
    return ()=>{
      el.removeEventListener("input",update);
      button.removeEventListener("click",reset);
    };
  },[snapshot,excluded,language,copy,sectors]);
  return <details id="risk-lab" className="panel" ref={root} lang={language}>{children}</details>;
}
