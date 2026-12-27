/** @jsxRuntime classic */
/** @jsx ui.node */
/** @jsxFrag Part */
import * as ui from "./elements";
const Part = ui.Fragment;
import { useState, type FormEvent } from "react";
import { type Book, money } from "./model";
import {
  type Plan,
  type Goal,
  type Person,
  type Job,
  type Amount,
  check,
  progress,
  issue,
  held,
  budget,
  match,
  skillsOf,
  solve,
  gate,
  decide,
  change,
  capacity,
  amend,
  personUpdate,
  projection,
  monday,
  add,
} from "./engine";
import { Profile } from "./Profile";
import { goal, person, task, week } from "./example";

type Words = Record<string, string[]>;
export type Examples = { words: Words; study: Plan; conflict: Plan; book: Book };
function local(fr: boolean, words: Words) {
  const tr = (key: string) => (Object.hasOwn(words, key) ? words[key][+!fr] : key);
  const t = tr;
  const n = (v: number) => v.toLocaleString(fr ? "fr-CA" : "en-CA", { maximumFractionDigits: 2 });
  const na = t("uiNA");
  const fmt = (v: Amount, u = "") => (v == null ? na : n(v / 100) + (u ? " " + u : ""));
  const percent = (g?: Goal) => {
    const r = g ? progress(g) : null;
    return r === null ? na : n(100 * r) + " %";
  };
  return { tr, t, na, n, fmt, percent };
}
const active = (j: Job) => j.status !== "cancelled" && j.status !== "done";
export function Entry({
  plan,
  fr,
  open,
  words,
}: {
  words: Words;
  plan: Plan;
  fr: boolean;
  open: () => void;
}) {
  const { tr, t, percent } = local(fr, words),
    g = plan.goals[0];
  const count = plan.jobs.filter((j) => active(j) && issue(plan, j)).length;
  return (
    <button id="execution-entry" className="exec-entry" onClick={open}>
      <span>
        <b>{t("uiGoalsExecution")}</b>
        <small>{g ? tr(g.title) + " · " + percent(g) : t("uiCreateAPlan")}</small>
      </span>
      <span>
        {count} {t("uiToReview")} &nbsp; →
      </span>
    </button>
  );
}
type Props = {
  examples: Examples;
  plan: Plan;
  book: Book;
  fr: boolean;
  save: (p: Plan) => void;
  resetDemo: (p: Plan) => void;
  back: () => void;
  switchTab: (i: number) => void;
};
type Sheet = { type: "mission"; data: Job } | { type: "person"; data: Person } | { type: "goal"; data: Goal };
const split = (s: string) =>
  s
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
function jump(id: string) {
  requestAnimationFrame(() => {
    const target = document.getElementById(id);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "start" });
  });
}
export function Execution({ examples, plan: p, book: b, fr, save, resetDemo, back, switchTab }: Props) {
  const { words } = examples;
  const { tr, t, na, fmt, percent } = local(fr, words);
  const [selected, pick] = useState(""),
    [slot, setWeek] = useState(monday(p.date));
  const [sheet, show] = useState<Sheet | null>(null),
    [warning, warn] = useState("");
  const [test, simulate] = useState<Plan | null>(null);
  const g = p.goals.find((x) => x.id === selected) ?? p.goals[0];
  const profile = b.rows.find((x) => x.type === "profile")!,
    ccy = profile.currency;
  const cash = (v: Amount) => fmt(v, ccy);
  const alias = (id: string) => p.people.find((e) => e.id === id)?.alias || id;
  const lab = t("uiGoalsExecution");
  const hours = (a: Amount) => fmt(a, "h");
  function run(fn: () => Plan, close = false) {
    try {
      const next = fn();
      save(next);
      warn("");
      simulate(null);
      if (close) {
        show(null);
        jump("exec");
      }
      return true;
    } catch (e) {
      const key = e instanceof Error ? e.message : "";
      warn(Object.hasOwn(words, key) ? tr(key) : t("uiCheckFieldsAndLinksNo"));
      jump("exec-error");
      return false;
    }
  }
  function launch(next: Sheet) {
    warn("");
    show(next);
    jump(next.type === "person" && next.data.consent ? "cv-profile" : "edit-sheet");
  }
  function button(text: string, fn: () => void, id = "", primary = false) {
    return (
      <button type="button" className={primary ? "primary" : ""} data-do={id || undefined} onClick={fn}>
        {text}
      </button>
    );
  }
  const nextId = (prefix: string) => {
    let i = 1;
    while ([...p.goals, ...p.people, ...p.jobs].some((r) => r.id === prefix + i)) i++;
    return prefix + i;
  };
  const addGoal = () => launch({ type: "goal", data: { ...goal(nextId("G")), unit: ccy } });
  const assign = (j: Job, a: Parameters<typeof decide>[3], id = "") => run(() => decide(p, b, j.id, a, id));
  const status = warning && (
    <p className="urgent" role="alert" tabIndex={-1} id="exec-error">
      {warning}
    </p>
  );
  const banner = (
    <div className="exec-head">
      <div>
        <small>
          {p.date} · {t("uiThisWeekSDecisions")}
        </small>
        <h2>{lab}</h2>
      </div>
      {button(t("uiBack"), back, "back")}
    </div>
  );
  const controls = (
    <div className="ex-flex ex-samples">
      {button(t("uiResetStudioArdoise"), () => resetDemo(examples.study), "studio")}
      {button(t("uiTryTheCrmConflict"), () => resetDemo(examples.conflict), "permutation")}
    </div>
  );
  const tasks = p.jobs.filter((j) => j.goal === g?.id);
  const live = tasks.filter(active);
  const issues = live.filter((j) => issue(p, j));
  const blocked = issues.filter((j) => !["choose", "reply"].includes(issue(p, j)));
  const current = issues.filter((j) => j.start <= add(monday(p.date), 6));
  const weeks = [
    ...new Set([
      slot,
      monday(p.date),
      ...p.jobs.map((j) => monday(j.start)),
      ...p.people.flatMap((x) => x.weeks.map((w) => w.monday)),
    ]),
  ].sort();
  const choices = solve(p);
  const skill = (s: string) => s.split(",").map(tr).join(", ");
  function decision(j: Job) {
    const note = issue(p, j),
      owner = alias(j.person);
    const eligible = p.people.filter((x) => !match(p, j, x).reason);
    return (
      <details
        key={j.id}
        id={"job-" + j.id}
        data-job={j.id}
        className={"ex-job " + (note && note !== "choose" ? "ex-watch" : "")}
      >
        <summary>
          <span className="ex-id">{j.id}</span>
          <span>
            <b>{tr(j.title)}</b>
            <small>
              {j.start} → {j.end} · {hours(j.effort)} · {owner || tr(j.status)}
            </small>
          </span>
          <span className="ex-pill">{note ? tr(note) : tr(j.status)}</span>
        </summary>
        <div className="ex-detail">
          <p>
            {tr(j.status)} · {t("uiDeliverable")} <b>{tr(j.result)}</b> ·{" "}
            {j.documented ? t("uiDocumentedContribution") : t("uiAssumption")} — {tr(j.contribution)}
          </p>
          <p>
            {t("uiRequired")} · {skill(j.must.join(","))}{" "}
            {j.nice.length > 0 && " / " + t("uiPreferred") + " · " + skill(j.nice.join(","))}{" "}
            {j.needs.length > 0 && " / " + t("uiAfter") + " " + j.needs.join(", ")}
          </p>
          {j.status === "proposal" && (
            <Part>
              <h4>{t("uiTaskSpecificCompatibility")}</h4>
              {!eligible.length && <p className="urgent">{t("uiNoConfirmedFitReviewDeclarations")}</p>}
              {p.people
                .filter((x) => x.consent)
                .map((x) => {
                  const m = match(p, j, x);
                  const deltas = m.reason === "skills" ? m.missing.map(tr).join(", ") : "";
                  const allowed = !m.reason && j.end <= g.horizon;
                  return (
                    <div key={x.id} className="ex-line" data-fit={x.id}>
                      <div>
                        <b>
                          {alias(x.id)} · {hours(m.free)} / {hours(j.effort)}
                        </b>
                        <small>
                          {t("uiProfile")} {x.id} ·{" "}
                          {x.cv?.some((r) => j.must.includes(r.skill))
                            ? t("uiBothPartiesConfirmedTheCv")
                            : t("uiManualDeclaration")}
                        </small>
                        <small>
                          {m.reason
                            ? tr(m.reason) + (deltas ? " · " + deltas : "")
                            : t("uiRequirementsConfirmed") + " · " + j.must.map(tr).join(", ")}
                          {m.nice.length > 0 && " · " + t("uiPreferredAlt") + " " + m.nice.map(tr).join(", ")}
                        </small>
                      </div>
                      {button(
                        t("uiProfileAlt") + x.id,
                        () => launch({ type: "person", data: x }),
                        "profile-" + x.id,
                      )}
                      {allowed &&
                        button(
                          t("uiProposeTo") + alias(x.id) + " · " + x.id,
                          () => assign(j, "offer", x.id),
                          "offer-" + x.id,
                        )}
                    </div>
                  );
                })}
              <small>{t("uiOptInDeclarationsNoRanking")}</small>
            </Part>
          )}
          {j.status === "offered" && (
            <div className="ex-flex">
              {button(owner + t("uiAcceptSimulation"), () => assign(j, "accept"), "accept", true)}
              {button(t("uiDeclineSimulation"), () => assign(j, "refuse"), "refuse")}
            </div>
          )}
          {j.status === "accepted" &&
            (gate(p, j, true) || note ? (
              <p className="urgent">
                {tr(gate(p, j, true) || note)} · {t("uiReviewBeforeStarting")}
              </p>
            ) : (
              button(t("uiStart"), () => assign(j, "start"), "start", true)
            ))}
          {j.status === "active" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                run(() =>
                  decide(p, b, j.id, "finish", "", String(f.get("proof")).trim(), String(f.get("date"))),
                );
              }}
            >
              <label>
                {t("uiFictionalEvidence")}
                <input required name="proof" maxLength={80} />
              </label>
              <label>
                {t("uiValidationDate")}
                <input type="date" name="date" required defaultValue={p.date} max={p.date} />
              </label>
              <button className="primary" data-do="finish">
                {t("uiValidateMilestone")}
              </button>
            </form>
          )}
          {j.status === "done" && (
            <p>
              {j.finished} · {j.proof}
            </p>
          )}
          {active(j) && (
            <div className="ex-flex">
              {j.status === "proposal" &&
                button(t("uiEditTask"), () => launch({ type: "mission", data: j }), "edit-job")}
              {held(j) &&
                button(
                  t("uiReleaseHours"),
                  () => {
                    if (confirm(t("uiConfirmRelease"))) assign(j, "release");
                  },
                  "release",
                )}
              {button(
                t("uiCancelTask"),
                () => {
                  if (confirm(t("uiCancelAndReleaseHours"))) assign(j, "cancel");
                },
                "cancel",
              )}
            </div>
          )}
        </div>
      </details>
    );
  }
  function editor(s: Sheet) {
    const data = s.data;
    function field(key: string, name: string, raw: string, kind = "text", required = true) {
      return (
        <label>
          {name}
          {required ? " *" : ""}
          <input
            type={kind}
            name={key}
            required={required}
            defaultValue={raw}
            maxLength={120}
            inputMode={
              kind === "text" && ["amount", "effort", "target", "baseline", "actual", "ceiling"].includes(key)
                ? "decimal"
                : undefined
            }
          />
        </label>
      );
    }
    function qty(key: string, name: string, v: Amount, required = false) {
      return field(key, name, v == null ? "" : String(v / 100), "text", required);
    }
    function toggle(key: string, name: string, v: boolean) {
      return (
        <label className="tick">
          <input type="checkbox" defaultChecked={v} name={key} />
          {name}
        </label>
      );
    }
    function select(key: string, name: string, v: string, list: string[], label: (k: string) => string = tr) {
      return (
        <label>
          {name}
          <select name={key} defaultValue={v}>
            {list.map((k) => (
              <option key={k} value={k}>
                {label(k)}
              </option>
            ))}
          </select>
        </label>
      );
    }
    const w = s.type === "person" ? (s.data.weeks.find((x) => x.monday === slot) ?? week(slot)) : null;
    const submit = (ev: FormEvent<HTMLFormElement>) => {
      ev.preventDefault();
      const form = new FormData(ev.currentTarget);
      const get = (k: string) => String(form.get(k) ?? "").trim();
      const number = (k: string) => money(get(k));
      const tags = (k: string) =>
        split(get(k)).map(
          (key) =>
            ["CRM", "data", "validation", "prospecting", "qualityControl"].find(
              (x) => tr(x).toLowerCase() === key.toLowerCase(),
            ) ?? key,
        );
      const ok = run(() => {
        if (s.type === "person") {
          const who = s.data;
          const updated = {
            monday: slot,
            capacity: [0, 1, 2, 3, 4].map((i) => number("h" + i)),
            busy: [0, 1, 2, 3, 4].map((i) => number("b" + i)),
          };
          check(form.has("consent"), "consent");
          const manual = tags("skills");
          for (const k of manual.filter((k) => !who.skills.includes(k))) {
            const name = who.id + " · " + get("alias") + " · " + tr(k);
            check(
              confirm(t("uiSimulatedEmployeeConfirmationForThis") + name) &&
                confirm(t("uiSimulatedManagerConfirmation") + name),
              "consent",
            );
          }
          return personUpdate(p, b, {
            ...who,
            id: who.id,
            alias: get("alias"),
            skills: manual,
            consent: true,
            role: get("role"),
            weeks: [...who.weeks.filter((x) => x.monday !== slot), updated],
          });
        }
        if (s.type === "goal") {
          return change(p, b, "goal", data.id, "", (d) => {
            const prior = d.goals.find((x) => x.id === data.id);
            const item: Goal = {
              id: data.id,
              title: get("title"),
              indicator: get("indicator"),
              unit: get("unit"),
              owner: get("owner"),
              criteria: get("criteria"),
              source: get("source"),
              from: get("from"),
              measured: get("measured"),
              horizon: get("horizon"),
              baseline: number("baseline"),
              target: number("target"),
              actual: number("actual"),
              ceiling: number("ceiling"),
              forecast: number("forecast"),
              scenario: number("scenario"),
              requires: split(get("requires")),
            };
            if (prior) {
              if (item.title === tr(prior.title)) item.title = prior.title;
              if (item.criteria === tr(prior.criteria)) item.criteria = prior.criteria;
              check(item.indicator === tr(prior.indicator) && item.unit === prior.unit, "mismatch");
              item.indicator = prior.indicator;
              Object.assign(prior, item);
            } else d.goals.push(item);
          });
        }
        const mode = get("mode") as Job["mode"],
          direct = ["fixed", "rate"].includes(mode);
        const item: Job = {
          ...s.data,
          title: get("title"),
          start: get("start"),
          end: get("end"),
          effort: number("effort")!,
          must: tags("must"),
          nice: tags("nice"),
          result: get("result"),
          contribution: get("basis"),
          documented: form.has("documented"),
          needs: split(get("needs")),
          mode,
          link: mode === "linked" ? get("link") : "",
          amount: direct ? number("amount") : null,
          payment: direct ? get("payment") : "",
          source: direct ? get("source") : "",
          hold: form.has("hold"),
        };
        for (const key of ["title", "result", "contribution"] as const)
          if (item[key] === tr(s.data[key])) item[key] = s.data[key];
        return amend(p, b, item);
      }, true);
      if (ok && s.type === "goal") pick(s.data.id);
    };
    return (
      <form autoComplete="off" onSubmit={submit} id="edit-sheet" tabIndex={-1}>
        <h3>
          {data.id} ·{" "}
          {s.type === "goal"
            ? tr("goal")
            : s.type === "person"
              ? t("uiDeclaredAvailability")
              : t("uiTaskAndMilestone")}
        </h3>
        <small>{t("uiRequiredUseFictionalReferencesA")}</small>
        {s.type === "goal" && (
          <Part>
            <p>{t("uiMeasureCompleteCalendarMonthsUsing")}</p>
            <div className="grid">
              {field("title", t("uiGoal"), tr(s.data.title))}
              {field("indicator", t("uiMonthlyMeasure"), tr(s.data.indicator))}
              {select("unit", t("uiUnit"), s.data.unit, [ccy, "%", "u"])}
              {field("owner", t("uiAccountableTeam"), s.data.owner)}
              {field("criteria", t("uiSuccessCriteria"), tr(s.data.criteria))}
              {field("from", t("uiBaselineMonth"), s.data.from, "date")}
              {qty("baseline", t("uiBaseline"), s.data.baseline)}
              {qty("target", t("uiTarget"), s.data.target, true)}
              {field("horizon", t("uiTargetDate"), s.data.horizon, "date")}
              {qty("actual", t("uiReportedResult"), s.data.actual)}
              {field("measured", t("uiReportedMonth"), s.data.measured, "date", false)}
              {field("source", t("uiMeasurementSource"), s.data.source, "text", false)}
              {qty("forecast", t("uiEnteredForecast"), s.data.forecast)}
              {qty("scenario", t("uiScenario"), s.data.scenario)}
              {qty("ceiling", t("uiLimitIn") + ccy, s.data.ceiling)}
              {field("requires", t("uiRequiredGoalsId"), s.data.requires.join(", "), "text", false)}
            </div>
          </Part>
        )}
        {s.type === "person" && w && (
          <Part>
            <p>{t("uiDemoAliasesOnlyNoPersonal")}</p>
            <div className="grid">
              {field("alias", t("uiFictionalAlias"), s.data.alias)}
              {field("role", t("uiFictionalTeamOrRole"), s.data.role, "text", false)}
              {field(
                "skills",
                t("uiManualSkillsExcludingCvEvidence"),
                skill(s.data.skills.join(",")),
                "text",
                false,
              )}
            </div>
            <p>{t("uiHoursPerDayBeforeOutside")}</p>
            <div className="ex-days">
              {w.capacity.map((v, i) => (
                <div key={i}>
                  <b>{add(slot, i)}</b>
                  {qty("h" + i, t("uiCapacityH"), v)}
                  {qty("b" + i, t("uiExistingH"), w.busy[i])}
                </div>
              ))}
            </div>
            {toggle("consent", t("uiSimulatedDeclarationAndConsentFor"), s.data.consent)}
            {s.data.consent &&
              button(
                t("uiWithdrawConsentAndEraseProfile"),
                () => {
                  if (confirm(t("uiDecisionsRetainTheFictionalId")))
                    run(() => personUpdate(p, b, { ...s.data, consent: false }), true);
                },
                "withdraw",
              )}
          </Part>
        )}
        {s.type === "mission" && (
          <Part>
            <p>{t("uiMondayThroughFridaySplitMulti")}</p>
            <div className="grid">
              {field("title", t("uiTask"), tr(s.data.title))}
              {field("result", t("uiDeliverable"), tr(s.data.result))}
              {field("basis", t("uiContributionOrSource"), tr(s.data.contribution))}
              {toggle("documented", t("uiDocumentedContribution"), s.data.documented)}
              {field("must", t("uiRequiredSkills"), skill(s.data.must.join(",")))}
              {field("nice", t("uiPreferredSkills"), skill(s.data.nice.join(",")), "text", false)}
              {qty("effort", t("uiWorkH"), s.data.effort, true)}
              {field("start", t("uiStartAlt"), s.data.start, "date")}
              {field("end", t("uiDeadline"), s.data.end, "date")}
              {field("needs", t("uiRequiredMilestonesId"), s.data.needs.join(", "), "text", false)}
              {toggle("hold", t("uiDeclaredBlocker"), s.data.hold)}
            </div>
            <h4>
              {t("uiOneCostPerTask")} · {ccy}
            </h4>
            <small>{t("uiExternalCostsOnlyALinked")}</small>
            <div className="grid">
              {select("mode", t("uiBasis"), s.data.mode, ["unknown", "rate", "fixed", "linked"], (v) =>
                v === "unknown" ? na : tr(v),
              )}
              {qty("amount", t("uiFixedOrGenericHourlyRate"), s.data.amount)}
              {field("source", t("uiUniqueReference"), s.data.source, "text", false)}
              {field("payment", t("uiEstimatedPayment"), s.data.payment, "date", false)}
              {select(
                "link",
                t("uiOrderAndInvoice"),
                s.data.link,
                [
                  "",
                  ...b.rows
                    .filter((r) => r.type === "order" && r.direction === "in" && r.invoice)
                    .map((r) => r.id),
                ],
                (x) => (x ? x + " · " + b.rows.find((r) => r.id === x)!.invoice : "—"),
              )}
            </div>
          </Part>
        )}
        <div className="ex-flex">
          <button className="primary" data-do="save">
            {t("uiSave")}
          </button>
          {button(
            t("uiCloseWithoutSaving"),
            () => {
              show(null);
              warn("");
              jump("exec");
            },
            "close",
          )}
        </div>
      </form>
    );
  }
  if (sheet?.type === "person" && sheet.data.consent) {
    const owner = sheet.data;
    return (
      <div id="exec" tabIndex={-1}>
        {banner}
        {status}
        <Profile
          key={owner.id + "-" + p.audit.length}
          p={p}
          b={b}
          owner={owner}
          fr={fr}
          tr={tr}
          slot={slot}
          edit={editor(sheet)}
          back={() => {
            show(null);
            warn("");
            jump("exec");
          }}
          open={(id) => {
            pick(p.jobs.find((j) => j.id === id)!.goal);
            show(null);
            warn("");
            requestAnimationFrame(() => {
              const row = document.getElementById("job-" + id) as HTMLDetailsElement | null;
              if (row) {
                row.open = true;
                row.querySelector("summary")?.focus();
                row.scrollIntoView({ block: "start" });
              }
            });
          }}
          save={(next) => {
            save(next);
            simulate(null);
            warn("");
            show({ type: "person", data: next.people.find((x) => x.id === owner.id)! });
            jump("cv-profile");
          }}
        />
      </div>
    );
  }
  if (sheet || !g)
    return (
      <div id="exec" tabIndex={-1}>
        {banner}
        {status}
        {sheet ? (
          editor(sheet)
        ) : (
          <Part>
            <p>{t("uiFinancialImportRetainedEnterYour")}</p>
            {button(t("uiCreateAGoal"), addGoal, "new-goal", true)}
            {controls}
          </Part>
        )}
      </div>
    );
  const stats = budget(p, b, g),
    scenario = test === p ? projection(p, b, g) : null;
  const r = progress(g);
  const noted = g.actual != null && g.target != null ? g.target - g.actual : null;
  const phase = !tasks.length
    ? t("uiNoMilestone")
    : blocked.length || (p.date > g.horizon && !(g.measured === g.horizon && (r ?? 0) >= 1))
      ? t("uiAtRisk")
      : issues.length
        ? t("uiReviewNeeded")
        : t("uiTracking");
  const dollars = (v: Amount) => fmt(v, g.unit);
  return (
    <div id="exec" tabIndex={-1}>
      {banner}
      {status}
      <div className="ex-flex">
        {p.goals.length > 1 && (
          <label>
            {tr("goal")}
            <select
              value={g.id}
              onChange={(e) => {
                pick(e.target.value);
                simulate(null);
              }}
            >
              {p.goals.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.id} · {tr(x.title)}
                </option>
              ))}
            </select>
          </label>
        )}
        {button(t("uiEditActualAndTarget"), () => launch({ type: "goal", data: g }), "edit-goal")}
        {button(t("uiGoalAlt"), addGoal, "new-goal")}
      </div>
      <div className="ex-hero">
        <div>
          <small>
            {g.id} · {g.owner} &nbsp; / &nbsp; {g.horizon} · {t("uiMonthlyTarget")}
          </small>
          <h3>{tr(g.title)}</h3>
          <div className="ex-kpi">
            <strong data-testid="progress">{percent(g)}</strong>
            <span>
              {t("uiOfTheTargetChange")}
              <small>
                {t("uiTargetMinusActual")} · {dollars(noted)}
              </small>
            </span>
          </div>
          {r !== null && (
            <div className="ex-meter" aria-hidden="true">
              <i style={{ width: Math.min(100, Math.max(0, r * 100)) + "%" }} />
            </div>
          )}
          <div className="ex-numbers">
            <div>
              <small>
                {t("uiBaseline")} · {g.from}
              </small>
              <b>{dollars(g.baseline)}</b>
            </div>
            <div>
              <small>
                {t("uiReported")} · {g.measured || na}
              </small>
              <b>{dollars(g.actual)}</b>
            </div>
            <div>
              <small>
                {t("uiTarget")} · {g.horizon}
              </small>
              <b>{dollars(g.target)}</b>
            </div>
          </div>
        </div>
        <div className="ex-next">
          <small>
            {phase} · {t("uiBasedOnThePlanNo")}
          </small>
          <h4>
            {current.length} {t("uiDecisionsThisWeek")}
          </h4>
          {current.slice(0, 3).map((j) => (
            <button
              key={j.id}
              data-do={"open-" + j.id}
              onClick={() => {
                const item = document.getElementById("job-" + j.id) as HTMLDetailsElement;
                item.open = true;
                item.querySelector("summary")?.focus();
                item.scrollIntoView({ block: "start" });
              }}
            >
              <b>
                {j.id} · {tr(j.title)} ↘
              </b>
              <small>{tr(issue(p, j))}</small>
            </button>
          ))}
          {!current.length && <p>{t("uiReviewUpcomingMilestones")}</p>}
        </div>
      </div>
      <div className="ex-flex cv-quick">
        <strong>{t("uiProfilesAndSampleCvs")}</strong>
        {p.people
          .filter((x) => x.consent)
          .map((x) => (
            <button key={x.id} data-profile={x.id} onClick={() => launch({ type: "person", data: x })}>
              {x.alias} · {x.id}
            </button>
          ))}
      </div>
      <div className="ex-foot">
        <span>
          {tr(g.indicator)} · {g.source || na}
        </span>
        <span>
          {t("uiForecast")} <b>{dollars(g.forecast)}</b>
        </span>
        <span>
          {t("uiScenarioAlt")} <b>{dollars(g.scenario)}</b>
        </span>
        <span>
          {t("uiBudgetLeft")} <b data-testid="left">{cash(stats.left)}</b>
        </span>
      </div>
      <p className="ex-note">
        {tr(g.criteria)} · {t("uiProgressActualBaselineTargetBaseline")}
      </p>
      <div className="ex-columns">
        <div className="ex-panel">
          <div className="exec-head">
            <h3>{t("uiMilestonePlan")}</h3>
            {button(
              t("uiTaskAlt"),
              () => launch({ type: "mission", data: task(nextId("M"), g.id, slot, add(slot, 4)) }),
              "new-job",
            )}
          </div>
          <small>{t("uiOpenARowToDecide")}</small>
          {tasks.map(decision)}
          <div className="ex-batch" data-testid="batch">
            <small>{t("uiWholePlanFeasibility")}</small>
            <h4>{tr(choices.state)}</h4>
            {choices.state === "possible" && (
              <Part>
                <p>{choices.unique ? t("uiOnlyCompatibleCombination") : t("uiOnePossibilityNoRanking")}</p>
                {Object.entries(choices.witness).map(([key, id]) => (
                  <b key={key}>
                    {key} → {alias(id)} &nbsp;
                  </b>
                ))}
                {choices.unique && <p>{t("uiOtherAllocationsExceedCapacityOr")}</p>}
              </Part>
            )}
            {choices.state === "conflict" && <p>{t("uiAReservationCanUseUp")}</p>}
            {p.jobs
              .filter((j) => held(j) && active(j))
              .map((j) => (
                <small key={j.id}>
                  {j.id} · {alias(j.person)} · {hours(j.effort)} · {t("uiReserved")}
                </small>
              ))}
            <small>{t("uiUpTo8OpenTasks")}</small>
          </div>
        </div>
        <div className="ex-panel">
          <div className="exec-head">
            <h3>{t("uiTeamCapacity")}</h3>
            {button(
              t("uiAlias"),
              () => launch({ type: "person", data: { ...person(nextId("P")), weeks: [] } }),
              "new-person",
            )}
          </div>
          <div className="ex-flex">
            <label>
              {t("uiWeekOf")}
              <select data-testid="week" value={slot} onChange={(e) => setWeek(e.target.value)}>
                {weeks.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            {button(t("uiNext"), () => setWeek(add(slot, 7)), "next-week")}
          </div>
          <small>{t("uiNetOfOutsideWorkReserved")}</small>
          {p.people
            .filter((x) => x.consent)
            .map((x) => {
              const { reserved, free, conflict } = capacity(x, slot, p.jobs);
              const total = free === null ? null : free + reserved;
              return (
                <button
                  key={x.id}
                  className="ex-person"
                  data-person={x.id}
                  onClick={() => launch({ type: "person", data: x })}
                >
                  <span>
                    <b>
                      {alias(x.id)} · {x.id}
                    </b>{" "}
                    {x.role} · {total === null ? na : hours(total)} − {hours(reserved)}
                    <small>
                      {x.cv ? t("uiCvConfirmed") : t("uiProfileAndCv")} ·{" "}
                      {skillsOf(x).length ? skillsOf(x).map(tr).join(" · ") : tr("unconfirmed")}
                    </small>
                  </span>
                  <b>{conflict ? tr("hours") : hours(free)} ›</b>
                </button>
              );
            })}
          <small>{t("uiMondayToFridayDivisibleHours")}</small>
        </div>
      </div>
      <div className="ex-panel">
        <div className="exec-head">
          <h3>{t("uiBudgetAndCashOutflows")}</h3>
          {button(t("uiViewInvoices"), () => switchTab(4), "invoices")}
        </div>
        <div className="ex-numbers">
          <div>
            <small>{t("uiPlanIncludingCommitments")}</small>
            <b data-testid="subtotal">
              {cash(stats.subtotal)} {stats.incomplete && t("uiPartial")}
            </b>
          </div>
          <div>
            <small>{t("uiInvoicedCommitments")}</small>
            <b>{cash(stats.committed)}</b>
          </div>
          <div>
            <small>{t("uiPaidBeforeOpening")}</small>
            <b>{cash(stats.paid)}</b>
          </div>
          <div>
            <small>{t("uiLimit")}</small>
            <b>{cash(g.ceiling)}</b>
          </div>
        </div>
        {stats.list.map((c) => (
          <div key={c.job.id} className="ex-line">
            <span>
              {c.job.id} · {c.job.mode === "unknown" ? na : tr(c.job.mode)}
              {c.job.mode === "rate" && " · " + hours(c.job.effort) + " × " + cash(c.job.amount) + "/h"}
              <small>
                {c.source || na} · {c.value === 0 ? "—" : c.date || na} {c.linked && t("uiAlreadyInLedger")}
              </small>
            </span>
            <b>{cash(c.value)}</b>
          </div>
        ))}
        <p>{t("ui13WeekScenarioAllDated")}</p>
        <div className="ex-flex">
          {button(t("uiModelTheseOutflows"), () => simulate(p), "simulate", true)}
          {button(t("uiBaselineTrajectory"), () => switchTab(3), "sim")}
        </div>
        {test === p && (
          <div data-testid="estimate" className="ex-batch" role="status">
            {scenario ? (
              <Part>
                <h4>
                  {t("uiCashLow")} · {cash(scenario.base.min)} → {cash(scenario.view.min)}
                </h4>
                <p>
                  {scenario.view.lowPeriod} · {t("uiFundingToProtectTheFloor")} · {cash(scenario.view.gap)}
                </p>
                {scenario.view.rows.map(
                  (row, i) =>
                    row.outgoing !== scenario.base.rows[i].outgoing && (
                      <small key={row.from}>
                        {row.from} → {row.to} · {t("uiClosingCash")} {cash(scenario.base.rows[i].end)} →{" "}
                        {cash(row.end)}
                      </small>
                    ),
                )}
              </Part>
            ) : (
              t("uiNACheckCostsDates")
            )}
          </div>
        )}
      </div>
      <details>
        <summary>
          {t("uiLocalHistoryAndStudyDate")} · {p.audit.length}
        </summary>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const d = String(new FormData(e.currentTarget).get("date"));
            run(() =>
              change(p, b, "clock", "PLAN", "", (x) => {
                check(d >= p.date, "date");
                x.date = d;
              }),
            );
          }}
        >
          <label>
            {t("uiAdvanceFictionalDate")}
            <input type="date" name="date" min={p.date} defaultValue={p.date} required />
          </label>
          <button>{t("uiConfirm")}</button>
        </form>
        <small>{t("uiSimulatedDecisionsCodesAndDates")}</small>
        {[...p.audit].reverse().map((a, i) => (
          <p key={i}>
            {a.date} · {a.subject} · {tr(a.action)} · {a.actor}
          </p>
        ))}
      </details>
      {controls}
    </div>
  );
}
