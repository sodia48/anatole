/** @jsxRuntime classic */
/** @jsx ui.node */
/** @jsxFrag Part */
import * as ui from "./elements";
import {
  caption,
  paragraph,
  bold,
  summaryLine,
  inline,
  block,
  fieldLabel,
  heading,
  subtitle,
  moreInfo,
  tickBox,
  flexRow,
  grid,
  exMore,
  execHead,
  exNumbers,
  exPanel,
  urgentLine,
} from "./elements";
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
  certified,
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
import { calendar, agenda, nextStep } from "./direction";
import { Profile } from "./Profile";
import { goal, person, task, week } from "./defaults";

type Words = Record<string, string[]>;
export type Examples = {
  cv: import("./evidence").Draft;
  sales: { book: Book; plan: Plan };
  words: Words;
  study: Plan;
  conflict: Plan;
  book: Book;
};
function local(fr: boolean, words: Words) {
  const tr = (key: string) => (Object.hasOwn(words, key) ? words[key][+!fr] : key);
  const t = tr;
  const n = (v: number) => v.toLocaleString(fr ? "fr-CA" : "en-CA", { maximumFractionDigits: 2 });
  const na = t("~0" /* uiNA */);
  const fmt = (v: Amount, u = "") => (v == null ? na : n(v / 100) + (u ? " " + u : ""));
  // The label must never turn a rounded value into evidence that the goal was met.
  const percent = (g: Goal) => {
    const r = progress(g);
    if (r === null) return g.actual === null ? [na, t("unmeasured")] : [na];
    const digits = n(100 * r);
    const near = r < 1 && digits === "100";
    const value = (near ? "< " : "") + digits + (fr ? " %" : "%");
    if (r >= 1) return [value, t(certified(g) ? "metGoal" : "earlyGoal")];
    return near || g.measured === g.horizon
      ? [value, t("toGo") + " " + fmt(Math.abs(g.target! - g.actual!), g.unit)]
      : [value];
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
    g = plan.goals[0],
    [ratio, note] = g ? percent(g) : [];
  const count = plan.jobs.filter((j) => active(j) && issue(plan, j)).length;
  return (
    <button id="execution-entry" className="exec-entry" onClick={open}>
      {inline(
        bold(t("~1" /* uiGoalsExecution */)),
        g && ui.valueText(ratio),
        caption(g ? tr(g.title) + (note ? " · " + note : "") : t("~2" /* uiCreateAPlan */)),
      )}
      {inline(count > 0 && count + " " + t("~3" /* uiToReview */), " →")}
    </button>
  );
}

type Props = {
  screen?: string;
  examples: Examples;
  plan: Plan;
  book: Book;
  fr: boolean;
  save: (p: Plan) => void;
  resetDemo: (p: Plan) => void;
  back: () => void;
  switchTab: (i: number) => void;
  firstGoal?: string;
};
type Sheet = { type: "mission"; data: Job } | { type: "person"; data: Person } | { type: "goal"; data: Goal };
const split = (s: string) =>
  s
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
const jump = ui.reveal;
export function Execution({
  screen = "06",
  examples,
  plan: p,
  book: b,
  fr,
  save,
  resetDemo,
  back,
  switchTab,
  firstGoal = "",
}: Props) {
  const { words } = examples;
  const { tr, t, na, fmt, percent } = local(fr, words);
  const [selected, pick] = useState(firstGoal),
    [weekOverride, setWeek] = useState(""),
    [filter, setFilter] = useState(0);
  const slot = weekOverride || monday(p.date);
  const { due, exact, monthEnd } = calendar(p.date, fr);
  const [sheet, show] = useState<Sheet | null>(null),
    [warning, warn] = useState("");
  const [test, simulate] = useState<Plan | null>(null);
  const g = p.goals.find((x) => x.id === selected) ?? p.goals[0];
  const profile = b.rows.find((x) => x.type === "profile")!,
    ccy = profile.currency;
  const cash = (v: Amount) => fmt(v, ccy);
  const alias = (id: string) =>
    p.people.find((e) => e.id === id)?.alias || (id ? t("cardReview") : t("noOwner"));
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
      warn(Object.hasOwn(words, key) ? tr(key) : t("~4" /* uiCheckFieldsAndLinksNo */));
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
  const addGoal = () =>
    launch({
      type: "goal",
      data: { ...goal(nextId("G")), unit: ccy, from: monthEnd(0), horizon: monthEnd(1) },
    });
  const assign = (j: Job, a: Parameters<typeof decide>[3], id = "") => run(() => decide(p, b, j.id, a, id));
  const status = warning && (
    <p className="urgent" role="alert" tabIndex={-1} id="exec-error">
      {warning}
    </p>
  );
  const banner = execHead(
    caption(t("exDate"), " ", exact(p.date)),
    button(t("~5" /* uiBack */), back, "back"),
  );
  const controls = (
    <div className="ex-flex ex-samples">
      {button(t("~6" /* uiResetStudioArdoise */), () => resetDemo(examples.study), "studio")}
      {button(t("~7" /* uiTryTheCrmConflict */), () => resetDemo(examples.conflict), "permutation")}
    </div>
  );
  const tasks = g ? agenda(p, g.id) : [];
  const live = tasks.filter((x) => x.group <= 2);
  const review = (id: string) =>
    b.rows.some((r) => r.job === id && (r.stage === "won" || r.stage === "lost"));
  const next = live[0];
  const executing = screen === "07";
  const blocked = live.filter((x) => x.blocked);
  const members = p.people.filter((x) => x.consent);
  const addJob = () => {
    const start = slot > p.date ? slot : p.date <= add(monday(p.date), 4) ? p.date : add(monday(p.date), 7);
    launch({ type: "mission", data: task(nextId("M"), g.id, start, add(monday(start), 4)) });
  };
  function openJob(id: string) {
    setFilter(0);
    pick(p.jobs.find((j) => j.id === id)!.goal);
    show(null);
    warn("");
    requestAnimationFrame(() => {
      const row = document.getElementById("job-" + id) as HTMLDetailsElement | null;
      if (row) {
        row.open = true;
        row.querySelector("summary")?.focus({ preventScroll: true });
        row.scrollIntoView({ block: "start" });
      }
    });
  }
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
  function decision({ job: j, note, blocked }: (typeof tasks)[number]) {
    const owner = alias(j.person);
    const eligible = members.some((x) => !match(p, j, x).reason);
    return (
      <details
        key={j.id}
        id={"job-" + j.id}
        data-job={j.id}
        open={executing && next?.job === j}
        className={"ex-job " + (blocked ? "ex-watch" : "")}
      >
        {summaryLine(
          inline(
            bold(review(j.id) && active(j) ? t("reviewJob") : tr(j.title)),
            caption(hours(j.effort), active(j) && " · " + due(j.end)),
          ),
          inline(owner),
          inline(active(j) && t(nextStep(j, note))),
          <span className="ex-pill">{blocked ? t("blocked") : note ? tr(note) : tr(j.status)}</span>,
        )}
        <div className="ex-detail">
          {blocked &&
            urgentLine(tr(note), " · ", review(j.id) && active(j) ? t("reviewWhy") : t(nextStep(j, note)))}
          {caption(exact(j.start), " → ", exact(j.end), " · ", j.id)}
          {paragraph(
            tr(j.status),
            " · ",
            t("~8" /* uiDeliverable */),
            " ",
            bold(tr(j.result)),
            " ·",
            " ",
            j.documented ? t("~9" /* uiDocumentedContribution */) : t("~10" /* uiAssumption */),
            " —",
            " ",
            tr(j.contribution),
          )}
          {paragraph(
            t("~11" /* uiRequired */),
            " · ",
            skill(j.must.join(",")),
            " ",
            j.nice.length > 0 && " / " + t("~12" /* uiPreferred */) + " · " + skill(j.nice.join(",")),
            " ",
            j.needs.length > 0 && " / " + t("~13" /* uiAfter */) + " " + j.needs.join(", "),
          )}
          {j.status === "proposal" && (
            <div className="ex-fits">
              {subtitle(t("~14" /* uiTaskSpecificCompatibility */))}
              {!eligible && urgentLine(t("~15" /* uiNoConfirmedFitReviewDeclarations */))}
              {members.map((x) => {
                  const m = match(p, j, x);
                  const deltas = m.reason === "skills" ? m.missing.map(tr).join(", ") : "";
                  const allowed = !m.reason && j.end <= g.horizon;
                  return (
                    <div key={x.id} className="ex-line" data-fit={x.id}>
                      <span className="ex-avatar" aria-hidden="true">{x.alias[0]}</span>
                      {block(
                        bold(alias(x.id), " · ", hours(m.free), " / ", hours(j.effort)),
                        caption(
                          t("remaining"),
                          " / ",
                          t("~11" /* uiRequired */),
                          " ·",
                          " ",
                          x.cv?.some((r) => j.must.includes(r.skill))
                            ? t("~16" /* uiBothPartiesConfirmedTheCv */)
                            : t("~17" /* uiManualDeclaration */),
                        ),
                        caption(
                          m.reason
                            ? tr(m.reason) + (deltas ? " · " + deltas : "")
                            : t("~18" /* uiRequirementsConfirmed */) + " · " + j.must.map(tr).join(", "),
                          m.nice.length > 0 &&
                            " · " + t("~19" /* uiPreferredAlt */) + " " + m.nice.map(tr).join(", "),
                        ),
                      )}
                      {button(
                        t("~20" /* uiProfileAlt */) + x.id,
                        () => launch({ type: "person", data: x }),
                        "profile-" + x.id,
                      )}
                      {allowed &&
                        button(
                          t("~21" /* uiProposeTo */) + alias(x.id) + " · " + x.id,
                          () => assign(j, "offer", x.id),
                          "offer-" + x.id,
                        )}
                    </div>
                  );
                })}
              {caption(t("~22" /* uiOptInDeclarationsNoRanking */))}
            </div>
          )}
          {j.status === "offered" &&
            flexRow(
              button(owner + t("~23" /* uiAcceptSimulation */), () => assign(j, "accept"), "accept", true),
              button(t("~24" /* uiDeclineSimulation */), () => assign(j, "refuse"), "refuse"),
            )}
          {j.status === "accepted" &&
            (gate(p, j, true) || note
              ? urgentLine(tr(gate(p, j, true) || note), " · ", t("~25" /* uiReviewBeforeStarting */))
              : button(t("~26" /* uiStart */), () => assign(j, "start"), "start", true))}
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
              {fieldLabel(t("~27" /* uiFictionalEvidence */), <input required name="proof" maxLength={80} />)}
              {fieldLabel(
                t("~28" /* uiValidationDate */),
                <input type="date" name="date" required defaultValue={p.date} max={p.date} />,
              )}
              <button className="primary" data-do="finish">
                {t("~29" /* uiValidateMilestone */)}
              </button>
            </form>
          )}
          {j.status === "done" && paragraph(j.finished, " · ", j.proof)}
          {active(j) &&
            flexRow(
              j.status === "proposal" &&
                button(t("~30" /* uiEditTask */), () => launch({ type: "mission", data: j }), "edit-job"),
              held(j) &&
                button(
                  t("~31" /* uiReleaseHours */),
                  () => {
                    if (confirm(t("~32" /* uiConfirmRelease */))) assign(j, "release");
                  },
                  "release",
                ),
              button(
                t("~33" /* uiCancelTask */),
                () => {
                  if (confirm(t("~34" /* uiCancelAndReleaseHours */))) assign(j, "cancel");
                },
                "cancel",
              ),
            )}
        </div>
      </details>
    );
  }
  function editor(s: Sheet) {
    const data = s.data;
    function field(key: string, name: string, raw: string, kind = "text", required = true) {
      return fieldLabel(
        name,
        required ? " *" : "",
        <input
          type={kind}
          name={key}
          required={required}
          defaultValue={raw}
          maxLength={120}
          inputMode={
            kind === "text" &&
            ["amount", "effort", "target", "baseline", "actual", "ceiling", "total"].includes(key)
              ? "decimal"
              : undefined
          }
        />,
      );
    }
    function qty(key: string, name: string, v: Amount, required = false) {
      return field(key, name, v == null ? "" : String(v / 100), "text", required);
    }
    function toggle(key: string, name: string, v: boolean) {
      return tickBox(<input type="checkbox" defaultChecked={v} name={key} />, name);
    }
    function select(key: string, name: string, v: string, list: string[], label: (k: string) => string = tr) {
      return fieldLabel(
        name,
        <select name={key} defaultValue={v}>
          {list.map((k) => (
            <option key={k} value={k}>
              {label(k)}
            </option>
          ))}
        </select>,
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
          const total = number("total");
          if (total !== null) {
            check(
              updated.capacity.every((x) => x === null) && updated.busy.every((x) => x === 0),
              "weekConflict",
            );
            const common = Math.floor(total / 5);
            updated.capacity = updated.capacity.map((_, i) => common + Number(i < total % 5));
          }
          check(form.has("consent"), "consent");
          const manual = tags("skills");
          for (const k of manual.filter((k) => !who.skills.includes(k))) {
            const name = who.id + " · " + get("alias") + " · " + tr(k);
            check(
              confirm(t("~35" /* uiSimulatedEmployeeConfirmationForThis */) + name) &&
                confirm(t("~36" /* uiSimulatedManagerConfirmation */) + name),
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
      if (ok) {
        setFilter(0);
        if (s.type === "goal") pick(s.data.id);
      }
    };
    return (
      <form autoComplete="off" onSubmit={submit} id="edit-sheet" tabIndex={-1}>
        {heading(
          s.type === "goal"
            ? tr("goal")
            : s.type === "person"
              ? t("~37" /* uiDeclaredAvailability */)
              : t("~38" /* uiTaskAndMilestone */),
        )}
        {caption(t("~39" /* uiRequiredUseFictionalReferencesA */))}
        {s.type === "goal" && (
          <Part>
            {subtitle(t("goalStep1"))}
            {grid(
              field("title", t("~40" /* uiGoal */), tr(s.data.title)),
              field("indicator", t("~41" /* uiMonthlyMeasure */), tr(s.data.indicator)),
              select("unit", t("~42" /* uiUnit */), s.data.unit, [ccy, "%", "u"]),
              field("owner", t("~43" /* uiAccountableTeam */), s.data.owner),
              field("criteria", t("~44" /* uiSuccessCriteria */), tr(s.data.criteria)),
            )}
            {subtitle(t("goalStep2"))}
            {grid(
              qty("baseline", t("~45" /* uiBaseline */), s.data.baseline, !p.goals.includes(s.data)),
              qty("target", t("~46" /* uiTarget */), s.data.target, true),
            )}
            {subtitle(t("goalStep3"))}
            {flexRow(
              [1, 3, 6].map((n) => (
                <button
                  type="button"
                  key={n}
                  onClick={(e) => {
                    const input = e.currentTarget.form!.elements.namedItem("horizon") as HTMLInputElement;
                    input.value = monthEnd(n === 1 ? 1 : n + 1);
                    input.focus();
                  }}
                >
                  {t("period" + n)}
                </button>
              )),
            )}
            {caption(t("~47" /* uiMeasureCompleteCalendarMonthsUsing */))}
            {grid(
              field("from", t("~48" /* uiBaselineMonth */), s.data.from, "date"),
              field("horizon", t("~49" /* uiTargetDate */), s.data.horizon, "date"),
            )}
            <details open={s.data.actual !== null}>
              {summaryLine(t("actualMeasure"))}
              {grid(
                qty("actual", t("~50" /* uiReportedResult */), s.data.actual),
                field("measured", t("~51" /* uiReportedMonth */), s.data.measured, "date", false),
                field("source", t("~52" /* uiMeasurementSource */), s.data.source, "text", false),
              )}
            </details>
            {moreInfo(
              summaryLine(t("extraPlan")),
              grid(
                qty("forecast", t("~53" /* uiEnteredForecast */), s.data.forecast),
                qty("scenario", t("~54" /* uiScenario */), s.data.scenario),
                qty("ceiling", t("~55" /* uiLimitIn */) + ccy, s.data.ceiling),
                field(
                  "requires",
                  t("~56" /* uiRequiredGoalsId */),
                  s.data.requires.join(", "),
                  "text",
                  false,
                ),
              ),
            )}
          </Part>
        )}
        {s.type === "person" && w && (
          <Part>
            {paragraph(t("~57" /* uiDemoAliasesOnlyNoPersonal */))}
            {grid(
              field("alias", t("~58" /* uiFictionalAlias */), s.data.alias),
              field("role", t("~59" /* uiFictionalTeamOrRole */), s.data.role, "text", false),
              field(
                "skills",
                t("~60" /* uiManualSkillsExcludingCvEvidence */),
                skill(s.data.skills.join(",")),
                "text",
                false,
              ),
            )}
            {subtitle(t("profitWeeks"), " ", exact(slot))}
            {w.capacity.every((x) => x === null) && w.busy.every((x) => x === 0) && (
              <Part>
                {qty("total", t("weekTotal"), null)}
                {caption(t("weekInfo"))}
              </Part>
            )}
            <details open={w.capacity.some((x) => x !== null) || w.busy.some((x) => x !== 0)}>
              {summaryLine(t("moreDays"))}
              {paragraph(t("~61" /* uiHoursPerDayBeforeOutside */))}
              <div className="ex-days">
                {w.capacity.map((v, i) => (
                  <div key={i}>
                    {bold(exact(add(slot, i)))}
                    {qty("h" + i, t("~62" /* uiCapacityH */), v)}
                    {qty("b" + i, t("~63" /* uiExistingH */), w.busy[i])}
                  </div>
                ))}
              </div>
            </details>
            {toggle("consent", t("~64" /* uiSimulatedDeclarationAndConsentFor */), s.data.consent)}
            {s.data.consent &&
              button(
                t("~65" /* uiWithdrawConsentAndEraseProfile */),
                () => {
                  if (confirm(t("~66" /* uiDecisionsRetainTheFictionalId */)))
                    run(() => personUpdate(p, b, { ...s.data, consent: false }), true);
                },
                "withdraw",
              )}
          </Part>
        )}
        {s.type === "mission" && (
          <Part>
            {subtitle(t("defineTask"))}
            {grid(
              field("title", t("~67" /* uiTask */), tr(s.data.title)),
              qty("effort", t("~68" /* uiWorkH */), s.data.effort, true),
              field("end", t("~69" /* uiDeadline */), s.data.end, "date"),
              field("start", t("~70" /* uiStartAlt */), s.data.start, "date"),
            )}
            {caption(t("~71" /* uiMondayThroughFridaySplitMulti */))}
            {subtitle(t("taskOutcome"))}
            {grid(
              field("result", t("~8" /* uiDeliverable */), tr(s.data.result)),
              field("must", t("~72" /* uiRequiredSkills */), skill(s.data.must.join(","))),
              field("basis", t("~73" /* uiContributionOrSource */), tr(s.data.contribution)),
              toggle("documented", t("~9" /* uiDocumentedContribution */), s.data.documented),
            )}
            {caption(t("whoLater"))}
            <details open={s.data.mode !== "unknown" || s.data.hold || !!s.data.needs.length}>
              {summaryLine(t("missionExtra"))}
              {grid(
                field("nice", t("~74" /* uiPreferredSkills */), skill(s.data.nice.join(",")), "text", false),
                field("needs", t("~75" /* uiRequiredMilestonesId */), s.data.needs.join(", "), "text", false),
                toggle("hold", t("~76" /* uiDeclaredBlocker */), s.data.hold),
              )}
              {subtitle(t("~77" /* uiOneCostPerTask */), " · ", ccy)}
              {caption(t("~78" /* uiExternalCostsOnlyALinked */))}
              {grid(
                select(
                  "mode",
                  t("~79" /* uiBasis */),
                  s.data.mode,
                  ["unknown", "rate", "fixed", "linked"],
                  (v) => (v === "unknown" ? na : tr(v)),
                ),
                qty("amount", t("~80" /* uiFixedOrGenericHourlyRate */), s.data.amount),
                field("source", t("~81" /* uiUniqueReference */), s.data.source, "text", false),
                field("payment", t("~82" /* uiEstimatedPayment */), s.data.payment, "date", false),
                select(
                  "link",
                  t("~83" /* uiOrderAndInvoice */),
                  s.data.link,
                  [
                    "",
                    ...b.rows
                      .filter((r) => r.type === "order" && r.direction === "in" && r.invoice)
                      .map((r) => r.id),
                  ],
                  (x) => (x ? x + " · " + b.rows.find((r) => r.id === x)!.invoice : "—"),
                ),
              )}
            </details>
          </Part>
        )}
        {flexRow(
          <button className="primary" data-do="save">
            {t("~84" /* uiSave */)}
          </button>,
          button(
            t("~85" /* uiCloseWithoutSaving */),
            () => {
              show(null);
              warn("");
              jump("exec");
            },
            "close",
          ),
        )}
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
          cv={examples.cv}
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
          open={openJob}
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
            {paragraph(t("~86" /* uiFinancialImportRetainedEnterYour */))}
            {button(t("~87" /* uiCreateAGoal */), addGoal, "new-goal", true)}
            {controls}
          </Part>
        )}
      </div>
    );
  const stats = budget(p, b, g),
    scenario = test === p ? projection(p, b, g) : null;
  const [ratio, result] = percent(g);
  const noted = g.actual != null && g.target != null ? g.target - g.actual : null;
  const phase = !tasks.length
    ? t("~88" /* uiNoMilestone */)
    : blocked.length || (p.date > g.horizon && !certified(g))
      ? t("~89" /* uiAtRisk */)
      : live.some((x) => x.note)
        ? t("~90" /* uiReviewNeeded */)
        : t("~91" /* uiTracking */);
  const dollars = (v: Amount) => fmt(v, g.unit);
  const bar = (x: Goal) => {
    const value = progress(x);
    return value !== null && <progress aria-hidden="true" value={value} />;
  };
  return (
    <div id="exec" tabIndex={-1}>
      {banner}
      {status}
      <div className="ex-hero">
        {block(
          <small className="ex-kicker">{t("myGoal")}</small>,
          heading(tr(g.title)),
          caption(t("~43" /* uiAccountableTeam */), " · ", g.owner),
          exNumbers(
            block(caption(t("~45" /* uiBaseline */)), bold(dollars(g.baseline))),
            block(caption(t("currentValue")), bold(dollars(g.actual))),
            block(caption(t("~46" /* uiTarget */)), bold(dollars(g.target))),
          ),
          g.measured !== g.horizon && (
            <small className="ex-due">
              {t("exDeadline")} · {due(g.horizon)}
            </small>
          ),
        )}
        <div className="ex-kpi">
          <strong data-testid="progress">{ratio}</strong>
          {bar(g)}
          {inline(result || t(g.target != null && g.baseline != null && g.target > g.baseline ? "gain" : "uiOfTheTargetChange"))}
        </div>
      </div>
      <div className="ex-goals">
        {screen === "06" && p.goals.map((x) => {
          const task = x === g ? next : agenda(p, x.id).find((a) => a.group <= 2);
          return (
            <button key={x.id} type="button" onClick={() => {
              simulate(null);
              if (task) openJob(task.job.id);
              else {
                pick(x.id);
                setFilter(0);
                jump("exec");
              }
            }}>
              {bold(tr(x.title))}
              <strong>{percent(x)[0]}</strong>
              {inline(percent(x)[1] || (x === g ? phase : x.owner))}
              {caption(fmt(x.actual, x.unit), " / ", fmt(x.target, x.unit))}
              {bar(x)}
              {bold(task ? review(task.job.id) ? t("reviewJob") : tr(task.job.title) : t("targetDetail"), " →")}
            </button>
          );
        })}
        <div className="ex-next">
          <small className="ex-kicker">{t("nextMove")}</small>
          {next ? (
            <button type="button" data-do={"open-" + next.job.id} onClick={() => openJob(next.job.id)}>
              {caption(due(next.job.end), " · ", alias(next.job.person))}
              {bold(review(next.job.id) ? t("reviewJob") : tr(next.job.title))}
              {executing && bold(" · ", hours(next.job.effort))}
              {next.blocked && caption(t("blocked"), " · ", tr(next.note))}
              {inline(review(next.job.id) ? t("reviewWhy") : t(nextStep(next.job, next.note)), " →")}
            </button>
          ) : (
            <Part>
              {paragraph(t("noPending"))}
              {button(t("startNew"), addJob)}
            </Part>
          )}
        </div>
      </div>
      <div className="ex-actions">
        {moreInfo(
          summaryLine(t("targetDetail")),
          paragraph(g.owner, " · ", phase, " · ", tr(g.criteria)),
          exNumbers(
            block(caption(t("~45" /* uiBaseline */), " · ", exact(g.from)), bold(dollars(g.baseline))),
            block(
              caption(t("currentValue"), " · ", g.measured ? exact(g.measured) : na),
              bold(dollars(g.actual)),
            ),
            block(caption(t("~46" /* uiTarget */), " · ", exact(g.horizon)), bold(dollars(g.target))),
          ),
          paragraph(t("~92" /* uiTargetMinusActual */), " · ", dollars(noted)),
          <div className="ex-foot">
            {inline(tr(g.indicator), " · ", g.source || na)}
            {inline(t("~93" /* uiForecast */), " ", bold(dollars(g.forecast)))}
            {inline(t("~94" /* uiScenarioAlt */), " ", bold(dollars(g.scenario)))}
            {inline(t("~95" /* uiBudgetLeft */), " ", <b data-testid="left">{cash(stats.left)}</b>)}
          </div>,
          <p className="ex-note">
            {tr(g.criteria)} · {t("~96" /* uiProgressActualBaselineTargetBaseline */)}
          </p>,
        )}
        {flexRow(
          p.goals.length > 1 &&
            fieldLabel(
              tr("goal"),
              <select
                value={g.id}
                onChange={(e) => {
                  pick(e.target.value);
                  setFilter(0);
                  simulate(null);
                }}
              >
                {p.goals.map((x) => (
                  <option key={x.id} value={x.id}>
                    {tr(x.title)}
                  </option>
                ))}
              </select>,
            ),
          button(t("editObjective"), () => launch({ type: "goal", data: g }), "edit-goal"),
          button(t("~97" /* uiGoalAlt */), addGoal, "new-goal"),
        )}
      </div>
      <div className="ex-columns" id="office-jobs" tabIndex={-1}>
        {exPanel(
          execHead(heading(t("myTasks")), button(t("~98" /* uiTaskAlt */), addJob, "new-job")),
          <div className="ex-filters" role="group" aria-label={t("myTasks")}>
            {["allJobs", "toDo", "active", "completed", "cancelledJobs"].map((name, i) => {
              const count = i ? tasks.filter((x) => x.group === i).length : tasks.length;
              return i !== 4 || count ? (
                <button type="button" key={i} aria-pressed={filter === i} onClick={() => setFilter(i)}>
                  {t(name)} {bold(count)}
                </button>
              ) : null;
            })}
          </div>,
          <div className="ex-headings">
            {inline(t("step"))}{inline(t("assignedTo"))}{inline(t("nextMove"))}{inline(t("taskState"))}
          </div>,
          tasks.some((x) => !filter || filter === x.group)
            ? tasks.filter((x) => !filter || filter === x.group).map(decision)
            : paragraph(t("noJobs")),
          exMore(
            summaryLine(t("~99" /* uiWholePlanFeasibility */)),
            <div className="ex-batch" data-testid="batch">
              {subtitle(tr(choices.state))}
              {choices.state === "possible" && (
                <Part>
                  {paragraph(
                    choices.unique
                      ? t("~100" /* uiOnlyCompatibleCombination */)
                      : t("~101" /* uiOnePossibilityNoRanking */),
                  )}
                  {Object.entries(choices.witness).map(([key, id]) => (
                    <b key={key}>
                      {key} → {alias(id)} &nbsp;
                    </b>
                  ))}
                  {choices.unique && paragraph(t("~102" /* uiOtherAllocationsExceedCapacityOr */))}
                </Part>
              )}
              {choices.state === "conflict" && paragraph(t("~103" /* uiAReservationCanUseUp */))}
              {p.jobs
                .filter((j) => held(j) && active(j))
                .map((j) => (
                  <small key={j.id}>
                    {j.id} · {alias(j.person)} · {hours(j.effort)} · {t("~104" /* uiReserved */)}
                  </small>
                ))}
              {caption(t("~105" /* uiUpTo8OpenTasks */))}
            </div>,
          ),
        )}
        {exPanel(
          execHead(
            <h3 id="office-team" tabIndex={-1}>{t("myTeam")}</h3>,
            button(
              t("exProfile"),
              () => launch({ type: "person", data: { ...person(nextId("P")), weeks: [] } }),
              "new-person",
            ),
          ),
          caption(t("profitWeeks"), " ", exact(slot)),
          !members.length && paragraph(t("noTeam")),
          members.map((x) => {
            const { reserved, free, conflict } = capacity(x, slot, p.jobs);
            const total = free === null ? null : free + reserved;
            const review = p.jobs.some((j) => j.person === x.id && held(j) && active(j) && issue(p, j));
            return (
              <button
                key={x.id}
                className="ex-person"
                data-profile={x.id}
                data-person={x.id}
                onClick={() => launch({ type: "person", data: x })}
              >
                <span className="ex-avatar" aria-hidden="true">{x.alias[0]}</span>
                {inline(
                  bold(alias(x.id)),
                  " ",
                  x.role,
                  !!x.skills.length && caption(t("declaredSkills"), " · ", x.skills.map(tr).join(", ")),
                  !!x.cv?.length &&
                    caption(t("confirmedSkills"), " · ", x.cv.map((r) => tr(r.skill)).join(", ")),
                  !skillsOf(x).length && caption(tr("unconfirmed")),
                  review && <small className="ex-recheck">{t("cardReview")}</small>,
                )}
                {inline(
                  bold(
                    conflict ? tr("hours") : free == null ? t("freeNA") : hours(free) + " " + t("remaining"),
                  ),
                  !!reserved &&
                    caption(hours(reserved), " / ", hours(total), " · ", t("~104" /* uiReserved */)),
                )}
              </button>
            );
          }),
          exMore(
            summaryLine(t("moreTeam")),
            flexRow(
              fieldLabel(
                t("~106" /* uiWeekOf */),
                <select data-testid="week" value={slot} onChange={(e) => setWeek(e.target.value)}>
                  {weeks.map((v) => (
                    <option key={v} value={v}>
                      {exact(v)}
                    </option>
                  ))}
                </select>,
              ),
              button(t("~107" /* uiNext */), () => setWeek(add(slot, 7)), "next-week"),
            ),
            caption(t("~108" /* uiNetOfOutsideWorkReserved */)),
            caption(t("~109" /* uiMondayToFridayDivisibleHours */)),
          ),
        )}
      </div>
      {exMore(
        summaryLine(t("advanced")),
        exPanel(
          execHead(
            heading(t("~110" /* uiBudgetAndCashOutflows */)),
            button(t("~111" /* uiViewInvoices */), () => switchTab(4), "invoices"),
          ),
          exNumbers(
            block(
              caption(t("~112" /* uiPlanIncludingCommitments */)),
              <b data-testid="subtotal">
                {cash(stats.subtotal)} {stats.incomplete && t("~113" /* uiPartial */)}
              </b>,
            ),
            block(caption(t("~114" /* uiInvoicedCommitments */)), bold(cash(stats.committed))),
            block(caption(t("~115" /* uiPaidBeforeOpening */)), bold(cash(stats.paid))),
            block(caption(t("~116" /* uiLimit */)), bold(cash(g.ceiling))),
          ),
          stats.list.map((c) => (
            <div key={c.job.id} className="ex-line">
              {inline(
                c.job.id,
                " · ",
                c.job.mode === "unknown" ? na : tr(c.job.mode),
                c.job.mode === "rate" && " · " + hours(c.job.effort) + " × " + cash(c.job.amount) + "/h",
                caption(
                  c.source || na,
                  " · ",
                  c.value === 0 ? "—" : c.date || na,
                  " ",
                  c.linked && t("~117" /* uiAlreadyInLedger */),
                ),
              )}
              {bold(cash(c.value))}
            </div>
          )),
          paragraph(t("~118" /* ui13WeekScenarioAllDated */)),
          flexRow(
            button(t("~119" /* uiModelTheseOutflows */), () => simulate(p), "simulate", true),
            button(t("~120" /* uiBaselineTrajectory */), () => switchTab(3), "sim"),
          ),
          test === p && (
            <div data-testid="estimate" className="ex-batch" role="status">
              {scenario ? (
                <Part>
                  {subtitle(
                    t("~121" /* uiCashLow */),
                    " · ",
                    cash(scenario.base.min),
                    " → ",
                    cash(scenario.view.min),
                  )}
                  {paragraph(
                    scenario.view.lowPeriod,
                    " · ",
                    t("~122" /* uiFundingToProtectTheFloor */),
                    " ·",
                    " ",
                    cash(scenario.view.gap),
                  )}
                  {scenario.view.rows.map(
                    (row, i) =>
                      row.outgoing !== scenario.base.rows[i].outgoing && (
                        <small key={row.from}>
                          {row.from} → {row.to} · {t("~123" /* uiClosingCash */)}{" "}
                          {cash(scenario.base.rows[i].end)} → {cash(row.end)}
                        </small>
                      ),
                  )}
                </Part>
              ) : (
                t("~124" /* uiNACheckCostsDates */)
              )}
            </div>
          ),
        ),
      )}
      {exMore(
        summaryLine(t("~125" /* uiLocalHistoryAndStudyDate */), " · ", p.audit.length),
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const d = String(new FormData(e.currentTarget).get("date"));
            if (
              run(() =>
                change(p, b, "clock", "PLAN", "", (x) => {
                  check(d >= p.date, "date");
                  x.date = d;
                }),
              )
            ) {
              e.currentTarget.removeAttribute("data-draft");
              setWeek("");
            }
          }}
        >
          {fieldLabel(
            t("~126" /* uiAdvanceFictionalDate */),
            <input type="date" name="date" min={p.date} defaultValue={p.date} required />,
          )}
          <button>{t("~127" /* uiConfirm */)}</button>
        </form>,
        caption(t("~128" /* uiSimulatedDecisionsCodesAndDates */)),
        [...p.audit].reverse().map((a, i) => (
          <p key={i}>
            {a.date} · {a.subject} · {tr(a.action)} · {a.actor}
          </p>
        )),
      )}
      {exMore(summaryLine(t("moreExamples")), controls)}
    </div>
  );
}
