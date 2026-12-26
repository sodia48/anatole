/** @jsxRuntime classic */
/** @jsx ui.node */
"use client";
import * as ui from "./elements";
import { Fragment, useMemo, useState, type ReactNode, type FormEvent } from "react";
import { useAccount } from "@/components/providers/AccountProvider";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import {
  ageing,
  brief,
  comparablePeriods,
  DAY,
  day,
  effects,
  upgrade,
  cash,
  fields,
  fulfil,
  money,
  options,
  ratios,
  report,
  roles,
  type Book,
  type Forms,
  type Row,
} from "./model";
import type reference from "./reference.json";

import { Execution, Entry, type Examples } from "./Execution";
import { type Plan, emptyPlan, restore, validate, exportLocal } from "./engine";
type Props = {
  examples: Examples;
  tabs: string[];
  groups: Forms;
  specific: Forms;
  copy: Record<string, string[]>;
  statements: string[];
  support: string[][];
  sample: { a: (number | null)[]; b: (number | null)[]; gap: number | null };
  data: Omit<typeof reference, "stats"> & { stats: Record<string, { current: number; gross: number }> };
  forms: Forms;
  labels: Record<string, string>;
  demo: Book;
  morning: Book;
  template: string;
  formulas: Record<string, string>;
};
// Small view primitives keep the native markup and variable child order.
function element(tag: string, className?: string) {
  return function renderElement(...content: ReactNode[]) {
    return ui.node(tag, { className }, ...content);
  };
}
const scrollTop = () => window.scrollTo(0, 0);
function reveal(id: string) {
  const trigger = document.activeElement;
  requestAnimationFrame(() => {
    const item = document.getElementById(id);
    // Rendering may remove the trigger. Never steal a subsequent keyboard focus.
    if (document.activeElement !== trigger && document.activeElement !== document.body) return;
    item?.focus({ preventScroll: true });
    item?.scrollIntoView({ block: "start" });
  });
}
const settlement = (r: Row) => r.settle || r.due || r.date;
const sep = " · ";
const caption = element("small"),
  heading = element("h3"),
  titleLine = element("h2"),
  paragraph = element("p"),
  bold = element("b"),
  valueText = element("strong"),
  toolbar = element("div", "tools"),
  header = element("header"),
  section = element("section"),
  inline = element("span"),
  block = element("div"),
  grid = element("div", "grid"),
  scale = element("div", "scale");
function group(...children: ReactNode[]) {
  return ui.node(Fragment, null, ...children);
}
const sourceLink = (href: string, title: string) => (
  <a href={href} target="_blank" rel="noreferrer">
    {title} ↗
  </a>
);
const dataset = (id: string, title: string) =>
  sourceLink("https://open.canada.ca/data/en/dataset/" + id, title);
const empty: Book = { version: 2, format: "anatole-pme", demo: false, rows: [] };

function action(caption: string, run: () => void, primary = false) {
  return (
    <button type="button" className={primary ? "primary" : undefined} onClick={run}>
      {caption}
    </button>
  );
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(
    new Blob([text], { type: name.endsWith(".json") ? "application/json" : "text/csv;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.download = "Anatole-confidentiel-" + name;
  a.href = url;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}
export default function PrivateWorkspace(props: Props) {
  const { user } = useAccount();
  return <Workspace key={user?.id ?? "guest"} {...props} />;
}
function Workspace({
  examples,
  statements,
  support,
  sample,
  copy,
  data,
  forms,
  labels,
  demo,
  morning,
  template,
  formulas,
  tabs,
  groups,
  specific,
}: Props) {
  const fr = usePreferences().preferences.language === "fr",
    l = fr ? 0 : 1;
  const t = (a: string, b: string) => (fr ? a : b);
  const text = useMemo(() => Object.fromEntries(Object.entries(copy).map(([k, v]) => [k, v[l]])), [copy, l]);

  const tr = (s: string) => s.split("|")[l] ?? s;
  const label = (key: string) => tr(labels[key] ?? key);
  const [execution, setExecution] = useState<Plan | null>(null);
  const [pendingPlan, stagePlan] = useState<Plan | null>(null);
  const [expanded, expand] = useState(false);
  const [selected, pick] = useState("");
  const [tab, select] = useState(0),
    [book, set] = useState(empty),
    [editing, edit] = useState<Row | null>(null);
  const [preview, stage] = useState<Book | null>(null),
    [issue, warn] = useState("");
  const [plan, choose] = useState("low"),
    [month, months] = useState(false),
    [national, widen] = useState(false);
  const [need, filter] = useState(""),
    [category, categorySet] = useState("");
  const [kind, pickKind] = useState("move"),
    [focus, pin] = useState("");
  // An older async import must never stage after a new import, cancel or edit.
  const [begin] = useState(() => {
    let current = 0;
    return () => {
      const request = ++current;
      return () => request === current;
    };
  });
  // Only exact synthetic labels have translations. Never split or rewrite private notes.
  const isDemo = book.demo;
  const sampleLabel = (value: string, demo = isDemo) => (demo && text["fixture:" + value]) || value;
  const rows = (type: string) => book.rows.filter((r) => r.type === type);
  const p = rows("profile")[0],
    currency = p?.currency || "CAD",
    na = fr ? "N/D" : "N/A";
  const locale = t("fr-CA", "en-CA");
  const numbers = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }), [locale]);
  const format = (v: number | null, suffix = "") => (v == null ? na : numbers.format(v) + suffix);
  const dollars = (v: number | null) => (v == null ? na : format(v / 100, " " + currency));
  const amount = (raw: string) => dollars(money(raw));
  const repayment = (r: Row) => (r.repay ? r.repay + " + " + amount(r.interest) : text.noInterest);
  const periods = rows("period").sort((a, b) => b.to.localeCompare(a.to)),
    last = periods[0],
    results = last ? ratios(last, periods[1]) : null;
  const base = p ? cash(book, "", month) : null,
    view = tab === 3 && p ? cash(book, plan, month) : base;
  const reset = () => {
    warn("");
    stage(null);
    stagePlan(null);
    edit(null);
    return begin();
  };
  const move = (i: number) => {
    reset();
    select(i);
    expand(false);
    pin("");
    scrollTop();
    widen(false);
    filter("");
    categorySet("");
  };
  function invalid(e: unknown) {
    scrollTop();
    warn(
      text.check_input +
        sep +
        (e instanceof SyntaxError ? "JSON" : e instanceof Error ? text[e.message] || e.message : "?"),
    );
  }
  function commit(b: Book) {
    try {
      const next = upgrade(b, forms);
      if (preview) pick("");
      if (editing?.tracking) reveal("pme-steps");
      const profile = next.rows.find((r) => r.type === "profile")!;
      const prior = preview ? pendingPlan : execution;
      const nextPlan = prior ?? emptyPlan(profile.openingDate);
      if (!preview && prior?.goals.length && currency !== profile.currency) throw Error("currency");
      // Validate both halves before changing either one, including linked invoices.
      validate(nextPlan, next);
      setExecution(nextPlan);
      set(next);
      reset();
      widen(false);
    } catch (e) {
      invalid(e);
    }
  }
  function startExample(plan: Plan) {
    if (p && !confirm(text.replacePrompt)) return;
    const next = upgrade(examples.book, forms);
    validate(plan, next);
    move(tab);
    pick("");
    set(next);
    setExecution(plan);
    expand(true);
    reveal("exec");
  }
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editing) return;
    const form = new FormData(e.currentTarget);
    const r: Row = { type: editing.type, id: editing.id || String(form.get("id") ?? "").trim() };
    for (const [key] of fields(forms, r.type)) {
      if (editing.tracking && !form.has(key)) {
        if (editing[key]) r[key] = editing[key];
        continue;
      }
      const v = form.getAll(key).join(",").trim();
      if (v) r[key] = v === sampleLabel(editing[key]) ? editing[key] : v;
    }
    if (!editing.id && book.rows.some((x) => x.id === r.id)) {
      invalid(Error("duplicate"));
      return;
    }
    if (r.type === "profile" && p && book.rows.length > 1 && r.currency !== p.currency) {
      invalid(Error("currencyLock"));
      return;
    }
    commit({ ...book, rows: [...book.rows.filter((x) => x.id !== editing.id), r] });
  }
  const list = (type: string) => rows(type).map((r) => r.id);
  function field([key, a, b, control = "text", req]: string[]) {
    const v = sampleLabel(editing?.[key] || "");
    const choices =
      control === "partner"
        ? list("partner")
        : control === "target"
          ? [...list("flow"), ...list("order")]
          : null;
    const needed =
      !!req || (!!editing?.tracking && ["todo", "follow", "state", "gate", "owner"].includes(key));
    const title =
      (key === "amount" && editing?.type === "scenario" && kind === "sale" ? text.sale : t(a, b)) +
      (control === "money" || control === "positive" ? sep + currency : "") +
      (needed ? " *" : "");
    if (control === "roles")
      return (
        <fieldset key={key}>
          <legend>{title}</legend>
          {roles.map((role) => (
            <label key={role}>
              <input type="checkbox" name={key} value={role} defaultChecked={v.split(",").includes(role)} />
              {label(role)}
            </label>
          ))}
        </fieldset>
      );
    return (
      <label key={key}>
        {title}
        {choices || control.includes(" ") ? (
          <select
            name={key}
            onChange={key === "kind" ? (e) => pickKind(e.target.value) : undefined}
            defaultValue={v}
            required={needed}
          >
            <option value="">—</option>
            {choices
              ? choices.map((x) => <option key={x}>{x}</option>)
              : options(control).map((x) => (
                  <option key={x[0]} value={x[0]}>
                    {(x[l + 1] || x[0]).replaceAll("_", " ")}
                  </option>
                ))}
          </select>
        ) : (
          <input
            name={key}
            defaultValue={v}
            type={control === "date" ? "date" : "text"}
            inputMode={["money", "positive", "int"].includes(control) ? "decimal" : "text"}
            required={needed}
            maxLength={160}
          />
        )}
      </label>
    );
  }
  const open = (r: Row) => {
    reset();
    pickKind(r.kind || "move");
    edit(r);
    scrollTop();
  };
  const add = (type: string) =>
    action("＋ " + label(type), () =>
      open({
        type,
        id: "",
        ...(type === "scenario" ? { plan, kind: "move" } : type === "order" ? { partner: focus } : {}),
      }),
    );
  const modify = (r: Row) => action(text.edit + sep + r.id, () => open(r));
  const go = (i: number) => action((i === 2 ? text.funding : tr(tabs[i])) + " →", () => move(i));
  function metric(title: string, v: string, sub?: string) {
    return (
      <article key={title}>
        {caption(title)}
        {valueText(v)}
        {sub && caption(sub)}
      </article>
    );
  }
  const scenarioFields = fields(forms, "scenario");
  const plans = options(scenarioFields[0][3]);
  const planName = plans.find((x) => x[0] === plan)?.[l + 1];
  const goal = need || p?.goal || "all";
  const zone = national ? "CA" : p?.province;
  const benchmarks = data.stats[p?.naics + "-" + zone];
  const names: Record<string, string[]> = data.names;
  const rev = last ? money(last.revenue) : null;
  const comparable =
    p?.legal === "T2" &&
    currency === "CAD" &&
    rev != null &&
    rev >= 3000000 &&
    rev <= 500000000 &&
    last?.from === "2024-01-01" &&
    last.to === "2024-12-31";
  const editProfile = () =>
    open(p ?? { id: "profile", type: "profile", currency: "CAD", resolution: "week" });
  const showDemo = () => {
    reset();
    stage(demo);
  };
  const ctl = toolbar(
    action(text.profile, editProfile),
    action(text.exampleBook, showDemo),
    <details key={Number(!!preview)}>
      <summary>{text.files}</summary>
      <p>{text.jsonNotice}</p>
      {action(text.template, () => download("modele.csv", template))}
      {p &&
        group(
          action(text.backup, () => {
            // Financial-only workspaces keep their original v2 export.
            const full =
              execution &&
              (execution.audit.length ||
                execution.goals.length ||
                execution.people.length ||
                execution.date !== p.openingDate);
            if (execution && full) download("PME-v4.json", exportLocal(book, execution));
            else download("PME-v2.json", JSON.stringify(book));
          }),
          action(text.exportCsv, () => download("flux.csv", report(book, tab === 3 ? plan : ""))),
          action(text.print, () => window.print()),
          action(text.clear, () => {
            if (confirm(text.clearPrompt)) {
              move(0);
              set(empty);
              setExecution(null);
            }
          }),
        )}
      <label>
        {text.importFile}
        <input
          type="file"
          accept=".json,.csv"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            const active = reset();
            if (!file) return;

            try {
              if (file.size > 1000000) throw Error("size");
              const raw = await file.arrayBuffer();
              if (active()) {
                const replacement = restore(new TextDecoder("utf-8", { fatal: true }).decode(raw), forms);
                stagePlan(replacement.plan);
                stage(replacement.book);
              }
            } catch (error) {
              if (active()) invalid(error);
            }
          }}
        />
      </label>
    </details>,
  );
  const spec = (r: Row, key: string) => fields(forms, r.type).find((s) => s[0] === key)!;
  const at = (r: Row, key: string) => spec(r, key)?.[l + 1] || key;
  const choice = (kind: string, k: string) =>
    options(kind)
      .find((x) => x[0] === k)
      ?.[1 + l]?.replaceAll("_", " ");

  const inputs = editing
    ? fields(forms, editing.type).filter(([key]) =>
        editing.tracking
          ? specific.move.includes(key)
          : editing.type !== "scenario" ||
            [
              "plan",
              "kind",
              "date",
              "memo",
              ...(kind === "move" ? ["target"] : ["amount"]),
              ...(specific[kind] ?? []),
            ].includes(key),
      )
    : [];
  const entry = (r: Row, key: string | number, ...parts: ReactNode[]) => (
    <div key={key} className="entry">
      {ui.node("span", null, ...parts)}
      {modify(r)}
    </div>
  );
  const selector = (
    key: string,
    value: string,
    setValue: (value: string) => void,
    all: string,
    items: string[][],
  ) => (
    <label>
      {text[key]}
      <select value={value} onChange={(e) => setValue(e.target.value)}>
        <option value={all}>{text.all_label}</option>
        {items.map(([id, a, b]) => (
          <option key={id} value={id}>
            {t(a, b)}
          </option>
        ))}
      </select>
    </label>
  );
  const orders = rows("order"),
    contacts = rows("partner"),
    books = p ? ageing(book) : [];
  const byId = useMemo(() => new Map(book.rows.map((r) => [r.id, r])), [book.rows]);
  const ref = (id: string) => byId.get(id)!;
  const ageDate = p?.openingDate;
  const weekly = month && p ? cash(book) : base;
  const dip = weekly?.rows.find((r) => weekly.stress && r.from <= weekly.stress && weekly.stress <= r.to);
  const covered = weekly?.rows.filter((r) => r.end != null).length || 0;
  const negative = weekly?.negative;
  const runway = negative ? (day(negative) - day(ageDate)) / DAY : null;
  const scenario = tab === 3;
  function cell(k: string, v: number | null) {
    return ["working", "bfr", "even", "free"].includes(k)
      ? dollars(v)
      : format(
          v,
          ["growth", "gross", "net", "op"].includes(k)
            ? " %"
            : ["dso", "dpo", "dio", "cycle"].includes(k)
              ? text.days
              : " ×",
        );
  }
  const pending = orders
    .filter((r) => r.due && fulfil(r).balance !== 0)
    .sort((x, y) => x.due.localeCompare(y.due))[0];
  const incomplete = orders.find((r) => !r.due && fulfil(r).balance !== 0);
  const stock = orders.find((r) => r.direction === "in" && Number(fulfil(r).reorder) > 0);
  const follow = contacts
    .filter((r) => r.action && r.state !== "done")
    .sort((a, b) => a.follow.localeCompare(b.follow))[0];
  const link = (r: Row | null, title: string, info: string) => (
    <button
      key={title + r?.id}
      className={r ? "task" : "task risk"}
      onClick={() => {
        if (r) open(r);
        else {
          move(3);
          choose("mid");
        }
      }}
    >
      {inline(bold(title), caption(info))}
      {r ? "↗" : "→"}
    </button>
  );

  const tracked = rows("scenario")
    .filter((r) => r.state && r.state !== "done")
    .sort((a, b) => a.follow.localeCompare(b.follow));
  const prior = periods[1],
    matching = last && comparablePeriods(last, prior);
  const priorMetrics = matching ? ratios(prior) : null;
  const stats = (r: Row) => statements.map((k) => [at(r, k), amount(r[k]), matching ? amount(prior[k]) : na]);
  const infoTab = titleLine(tr(tabs[tab]));
  const asTable = (header: string[], body: ReactNode[][], deficits?: boolean[]) => (
    <div className="scroll" tabIndex={0}>
      <table data-mobile-scroll="">
        <thead>
          <tr>
            {header.map((k, i) => (
              <th key={i}>{k}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map(([k, ...v], i) => (
            <tr key={i} data-deficit={deficits?.[i]}>
              <th scope="row">{k}</th>
              {v.map((x, j) => (
                <td key={j}>{x}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  const d = tab === 0 && weekly ? brief(book, weekly) : undefined;
  function today() {
    if (!p || tab !== 0 || !weekly) return;
    if (!d)
      return caption(
        text.today,
        sep,
        weekly.skipped ||
          weekly.min == null ||
          p.resolution !== "day" ||
          !weekly.flows.length ||
          weekly.negative
          ? text.missingDay
          : text.noBreach,
      );
    const { baseline, choices, first, end, late, bucket, relief } = d;
    const need = dollars(-baseline.min);
    const ids = (x: typeof baseline) => x.legs.map((r) => r.id).join(" + ");
    const best = choices[0];
    const missed = best?.legs.some((r) => r.posted && (r.posted > first || money(r.actual)! < relief(r)));
    const chosen = choices.find((x) => ids(x) === selected) || best;
    const fix = (x: number) => format(x / 100);
    const stamp = (date: string) => (fr ? "J" : "D") + (day(date) - day(ageDate)) / DAY;
    const source = (r: Row) => action((r.invoice || r.name || r.id) + " ↗", () => open(r));
    const lever = (r: Row) =>
      r === bucket.collect ? text.collectNow : r === bucket.defer ? text.defer : text.draw;
    // Use the same dated closes as the simulator. Only the display scale changes.
    const opening = money(p.opening)!;
    const compare = chosen && cash(book, "", false, chosen.legs);
    const series = compare ? [weekly, compare] : [weekly];
    const values = [opening, 0, ...series.flatMap((c) => c.closes.map((r) => r.balance))];
    const lo = Math.min(...values),
      hi = Math.max(...values);
    const px = (date: string) => (100 * (day(date) - day(ageDate))) / (day(end) - day(ageDate) || DAY);
    const py = (n: number) => (100 * (hi - n)) / (hi - lo || 1);
    const dateLabel = (date: string, full = false) =>
      new Date(day(date)).toLocaleDateString(locale, {
        day: "numeric",
        month: full ? "long" : "short",
        timeZone: "UTC",
      });
    const timeline = (
      <div className="tape">
        <div
          className="plot"
          style={{ "--zero": py(0) + "%" } as React.CSSProperties}
          role="img"
          aria-label={text.levels + sep + currency}
        >
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <path d={"M0 " + py(0) + "H100"} />
            <path d={"M" + px(first) + " 0V100"} />
            {series.map((c, i) => (
              <path
                key={i}
                d={
                  "M0 " +
                  py(opening) +
                  c.closes.map((r) => "H" + px(r.date) + "V" + py(r.balance)).join("") +
                  "H100"
                }
              />
            ))}
          </svg>
          <span style={{ top: py(0) + "%" }}>0</span>
          {py(0) > 16 && <small className="max">{fix(hi)}</small>}
          {py(0) < 84 && caption(fix(lo))}
          {chosen && px(first) > 40 && py(chosen.first) > 12 && py(chosen.first) < 86 && (
            <em style={{ left: px(first) + "%", top: py(chosen.first) + "%" }}>
              {chosen.first > 0 && "+"}
              {fix(chosen.first)}
            </em>
          )}
          {series.map((c, i) => (
            <i key={i} style={{ left: px(c.lowPeriod) + "%", top: py(c.min!) + "%" }} />
          ))}
          <div>
            {dateLabel(ageDate)}
            {px(first) > 43 && px(first) < 76 && (
              <b className={px(first) > 56 ? "edge" : ""} style={{ left: px(first) + "%" }}>
                {dateLabel(first)}
              </b>
            )}
            {inline(dateLabel(end))}
          </div>
        </div>
      </div>
    );
    const track = (r: Row) => {
      const doc = ref(r.target);
      return (
        <div key={r.id} className="lever">
          {heading(inline(r.id), lever(r), bold(dollars(relief(r))))}
          {paragraph(sampleLabel(r.memo), sep, doc ? settlement(doc) + " → " : "", r.date)}
          {caption(text.checkProof, sep, sampleLabel(r.gate))}
          {!doc && caption(text.debt, " +", amount(r.amount), sep, repayment(r))}
          {r.state &&
            paragraph(
              bold(choice(spec(r, "state")[3], r.state)),
              sep,
              r.todo,
              sep,
              r.owner,
              sep,
              r.follow,
              r.follow > first && sep + text.atRisk,
              sep,
              r.proof,
            )}
          {r.posted &&
            caption(
              text.released,
              sep,
              dollars(relief(r)),
              " / ",
              amount(r.actual),
              sep,
              r.posted,
              r.posted > first && sep + text.atRisk,
            )}
          {toolbar(
            action(text.nextAct + sep + r.id, () => open({ ...r, tracking: "1" }), true),
            doc && source(doc),
            doc?.partner && source(ref(doc.partner)),
          )}
        </div>
      );
    };
    return (
      <section className="today">
        <div className="brief" tabIndex={-1} id="pme-risk">
          {header(caption(text.desk), caption(isDemo && text.demo + sep, currency))}
          {titleLine(dateLabel(weekly.lowPeriod, true), "  —  ", valueText(need), " ", text.secure)}
          {caption(text.openingCash, sep, ageDate, sep, dollars(opening))}
          {timeline}
          <div className="quotes">
            {caption(currency)}
            {caption(stamp(first), " ", inline(first))}
            {caption(stamp(end), " ", inline(end))}
            {[baseline, ...(chosen ? [chosen] : [])].map((x) => (
              <div key={ids(x)}>
                {bold(ids(x) || text.base)}
                {inline(fix(x.first))}
                {inline(fix(x.end))}
              </div>
            ))}
          </div>
          {chosen &&
            block(
              bold(
                ids(chosen),
                sep,
                chosen.min < 0 ? text.under : text.trough,
                " ",
                dollars(Math.abs(chosen.min)),
                " ",
                text.onDay,
                " ",
                dateLabel(chosen.low),
              ),
            )}
          {best && action(text.review + " ↓", () => reveal("pme-options"), true)}
          {missed && paragraph(bold(text.unmet))}
          {toolbar(
            caption(text.captionDue),
            ...weekly.flows
              .filter((x) => x.date === first || x.date === end)
              .map((x) => (
                <button key={x.id} onClick={() => open(ref(x.id))}>
                  {stamp(x.date)} · {x.id} {x.amount > 0 ? "+" : ""}
                  {fix(x.amount)} ↗
                </button>
              )),
          )}
          {caption(text.explain)}
        </div>
        {chosen && (
          <div className="steps" id="pme-steps" tabIndex={-1} aria-live="polite">
            {header(titleLine(text.journal), bold(ids(chosen)))}
            {caption(text.dayTask, " ", dateLabel(first, true))}
            {grid(chosen.legs.map(track))}
            {bold(text.planB, " ", need, " ", text.onDay, " ", dateLabel(weekly.lowPeriod))}
            {caption(text.cashOnly, " ", text.off)}
          </div>
        )}
        <div className="decide" id="pme-options" tabIndex={-1}>
          {header(heading(text.review), go(3))}
          {best
            ? group(
                caption(currency, sep, first, " → ", end, sep, text.pickRow),
                asTable(
                  [text.scenario, stamp(first), stamp(end), text.minClose],
                  [baseline, ...choices].map((x) => [
                    x === baseline ? (
                      text.base
                    ) : (
                      <button
                        aria-pressed={chosen === x}
                        onClick={() => {
                          pick(ids(x));
                          reveal("pme-risk");
                        }}
                      >
                        {ids(x)}
                        {x.legs.length === 1 &&
                          caption(
                            x.legs[0] === bucket.collect
                              ? text.Aleg
                              : x.legs[0] === bucket.defer
                                ? text.Bleg
                                : text.Cleg,
                          )}
                      </button>
                    ),
                    fix(x.first),
                    fix(x.end),
                    fix(x.min),
                  ]),
                ),
                bold(
                  missed ? text.frozen : text.win,
                  sep,
                  ids(best),
                  sep,
                  fix(best.first),
                  " ",
                  currency,
                  " (",
                  stamp(first),
                  ")",
                ),
                caption(text.rule),
                late &&
                  paragraph(
                    late.legs[0].id,
                    sep,
                    text.lag,
                    " (",
                    late.legs[0].date,
                    ") · ",
                    stamp(first),
                    " → ",
                    dollars(late.first),
                    sep,
                    stamp(end),
                    " → ",
                    dollars(late.end),
                  ),
              )
            : paragraph(text.noLever)}
        </div>
      </section>
    );
  }
  return (
    <div className="pme" data-testid="pme">
      {issue && <p role="alert">{issue}</p>}
      {header(block(caption("ANATOLE PME 2.0 · ", text.local), <h1>{p?.name || text.executive}</h1>), ctl)}
      <p className="privacy">
        {book.demo && bold(text.demo, sep)}
        {text.privacy}
      </p>
      {preview ? (
        section(
          titleLine(text.preview),
          paragraph(
            text.planPreview,
            sep,
            [pendingPlan?.goals.length ?? 0, pendingPlan?.jobs.length ?? 0, pendingPlan?.people.length ?? 0].join(" / "),
          ),
          paragraph(
            preview.demo ? text.sample : text.validFile,
            sep,
            preview.version === 1 && <b>{text.migration} · </b>,
            preview.rows.length,
            " ",
            text.records,
            sep,
            preview.rows.find((x) => x.type === "profile")?.currency,
          ),
          <div className="review" tabIndex={0} role="region" aria-label={text.preview}>
            {preview.rows.map((r) => (
              <p key={r.id}>
                {bold(label(r.type), sep, r.id)}{" "}
                {Object.entries(r)
                  .filter(([k]) => k !== "id" && k !== "type")
                  .map(
                    ([k, v]) =>
                      at(r, k) +
                      " = " +
                      (k === "roles"
                        ? v.split(",").map(label).join(sep)
                        : choice(spec(r, k)?.[3] || "", v) || sampleLabel(v, preview.demo)),
                  )
                  .join(sep)}
              </p>
            ))}
          </div>,
          action(text.cancel, reset),
          action(
            text.confirm,
            () => {
              if (!p || confirm(text.replacePrompt)) {
                move(0);
                commit(preview);
              }
            },
            true,
          ),
        )
      ) : editing ? (
        <form onSubmit={save} autoComplete="off" key={editing.id + editing.type}>
          {titleLine(editing.tracking ? text.tracking + sep + editing.id : label(editing.type))}
          {editing.tracking && paragraph(sampleLabel(editing.memo), sep, editing.date, sep, text.docNeed)}
          {paragraph(
            editing.tracking
              ? text.inert
              : editing.type === "scenario"
                ? text[kind + "Hint"]
                : text[editing.type + "Hint"],
            " ",
            !editing.tracking && text.required,
            editing.type === "scenario" &&
              specific[kind]?.includes("gate") &&
              caption(text.track, " ", text.evidence),
          )}
          {grid(
            !editing.tracking && editing.type !== "profile" && (
              <label>
                ID *
                <input required name="id" readOnly={!!editing.id} defaultValue={editing.id} maxLength={48} />
              </label>
            ),
            inputs.map((s) => {
              const i = groups[editing.type]?.indexOf(s[0]) ?? -1;
              return i < 0 ? (
                field(s)
              ) : (
                <div key={s[0]} className="fieldHead">
                  {heading(i + 1, sep, text[editing.type + i])}
                  {field(s)}
                </div>
              );
            }),
          )}
          {toolbar(
            <button className="primary">{text.save}</button>,
            action(text.cancel, reset),
            editing.id &&
              !editing.tracking &&
              editing.type !== "profile" &&
              action(text.remove, () => {
                if (confirm(text.removePrompt))
                  commit({ ...book, rows: book.rows.filter((x) => x.id !== editing.id) });
              }),
          )}
        </form>
      ) : (
        group(
          <nav aria-label={fr ? "PME" : "SME"}>
            {tabs.map((s, i) => (
              <button key={i} aria-label={tr(s)} aria-pressed={tab === i} onClick={() => move(i)}>
                <small aria-hidden="true">0{i + 1}</small>
                {inline(tr(s))}
                {bold(text["tab" + i])}
              </button>
            ))}
          </nav>,
          (tab === 0 || tab === 3) && !expanded && execution && (
            <Entry
              words={examples.words}
              plan={execution}
              fr={fr}
              open={() => {
                begin();
                expand(true);
                reveal("exec");
              }}
            />
          ),
          expanded && p && execution && (tab === 0 || tab === 3) ? (
            <Execution
              examples={examples}
              plan={execution}
              book={book}
              fr={fr}
              save={(next) => {
                begin();
                setExecution(next);
                warn("");
              }}
              resetDemo={startExample}
              back={() => {
                expand(false);
                reveal("execution-entry");
              }}
              switchTab={move}
            />
          ) : (
            group(
              today(),
              !p || !view || !base || !weekly ? (
                <section className="start">
                  {block(
                    caption(text.today, sep, text.welcome),
                    titleLine(text["intro" + tab]),
                    tab === 0 &&
                      group(
                        paragraph(text.guide),
                        action(
                          text.tryDay,
                          () => {
                            pick("");
                            commit(morning);
                            if (window.innerWidth < 900 || window.innerHeight < 740) reveal("pme-risk");
                            else scrollTop();
                          },
                          true,
                        ),
                      ),
                    (tab === 0 || tab === 3) && action(text.tryStudio, () => startExample(examples.study)),
                    paragraph(text.build_a_week),
                    toolbar(action(text.tryDemo, showDemo), action(text.newProfile, editProfile)),
                  )}
                  <article>
                    {caption(text.sample, " · CAD")}
                    {heading(text.shortfall, sep, dollars(sample.gap))}
                    <Curve axis={dollars} a={sample.a} b={sample.b} floor={0} title={text.example} />
                  </article>
                </section>
              ) : (
                group(
                  <div className="context">
                    {[
                      p.province,
                      p.naics,
                      p.legal,
                      p.staff && p.staff + text.staff,
                      currency,
                      ageDate + " → " + (p.through || na),
                    ]
                      .filter(Boolean)
                      .join("   ·   ")}
                  </div>,
                  (tab === 0 || scenario) &&
                    group(
                      header(
                        scenario ? infoTab : titleLine(text.executive),
                        toolbar(scenario && add("scenario")),
                      ),
                      view.skipped > 0 && (
                        <p className="info" role="status">
                          {text.skipped} · {view.skipped}
                        </p>
                      ),
                      view.checkpoints.length > 0 && (
                        <div className="closes">
                          {view.checkpoints.map((x) => {
                            const r = x.id !== "+" && ref(x.id);
                            const title = new Date(day(x.date)).toLocaleDateString(locale, {
                              weekday: "long",
                              day: "numeric",
                              month: "short",
                              timeZone: "UTC",
                            });
                            return (
                              <button
                                key={x.date}
                                className={x.balance < 0 ? "risk" : ""}
                                disabled={!r}
                                onClick={() => r && open(r)}
                              >
                                {caption(title, sep, text.daily)}
                                {valueText(dollars(x.balance))}
                                {inline(r ? (r.invoice || r.id) + " ↗" : text.several)}
                              </button>
                            );
                          })}
                        </div>
                      ),
                      scenario
                        ? group(
                            paragraph(text.model),
                            <div className="variants">
                              {plans.map((x) => {
                                const c = x[0] === plan ? view : cash(book, x[0], month),
                                  i = c.rows.findLastIndex((r) => r.debt != null),
                                  end = c.rows[i];
                                return (
                                  <button
                                    key={x[0]}
                                    aria-pressed={x[0] === plan}
                                    onClick={() => choose(x[0])}
                                  >
                                    {bold(x[1 + l])}
                                    {caption(text.gap)}
                                    {valueText(dollars(c.gap))}
                                    {caption(text.trough, sep, c.lowPeriod || na)}
                                    {caption(
                                      "Δ ",
                                      text.cash,
                                      sep,
                                      dollars(end?.end == null ? null : end.end - base.rows[i].end!),
                                    )}
                                    {caption(
                                      "Δ ",
                                      text.profit,
                                      sep,
                                      dollars(end ? effects(book, x[0], end.to) : null),
                                    )}
                                    {caption("Δ ", text.debt, sep, dollars(end?.debt ?? null))}
                                    {caption("→ ", end?.to || na)}
                                  </button>
                                );
                              })}
                            </div>,
                            section(
                              heading(text.assumptions, sep, planName),
                              rows("scenario")
                                .filter((r) => r.plan === plan)
                                .map((r) =>
                                  entry(
                                    r,
                                    r.id,
                                    bold(choice(scenarioFields[1][3], r.kind)),
                                    sep,
                                    r.date,
                                    sep,
                                    sampleLabel(r.memo),
                                    caption(
                                      r.target
                                        ? r.target + sep + settlement(ref(r.target)) + " → " + r.date
                                        : amount(r.amount),
                                      sep,
                                      text[r.kind + "Hint"],
                                    ),
                                    r.kind === "sale" && caption(amount(r.costDelta), sep, r.collect),
                                    r.kind === "credit" &&
                                      caption(
                                        text.creditTerms,
                                        sep,
                                        amount(r.asked),
                                        " / ",
                                        amount(r.approved),
                                        " / ",
                                        dollars(money(r.approved)! - money(r.amount)!),
                                        sep,
                                        repayment(r),
                                      ),
                                  ),
                                ),
                              add("scenario"),
                            ),
                          )
                        : group(
                            <div className="kpis">
                              {metric(
                                text.gap,
                                dollars(weekly.gap),
                                weekly.skipped ? text.partial : text.floor + sep + dollars(weekly.threshold),
                              )}
                              {metric(
                                text.runway,
                                runway == null
                                  ? covered
                                    ? p.resolution === "week"
                                      ? "≥ " + covered + text.weeks
                                      : "≥ " + covered * 7 + text.days
                                    : na
                                  : format(
                                      p.resolution === "week" ? runway / 7 : runway,
                                      p.resolution === "week" ? text.weeks : text.days,
                                    ),
                                negative || text.horizon,
                              )}
                              {metric(
                                label("op"),
                                cell("op", results?.op ?? null),
                                last?.to || text.addPeriod,
                              )}
                              {metric(
                                label("bfr"),
                                dollars(results?.bfr ?? null),
                                last ? last.to + sep + sampleLabel(last.source) : text.addPeriod,
                              )}
                            </div>,
                          ),
                      <div className={scenario ? "" : "board"}>
                        <section className="graph">
                          {header(
                            block(
                              caption(text.projection, sep, currency),
                              heading(text.trough, sep, dollars(view.min)),
                            ),
                            toolbar(
                              [false, true].map((enabled) => (
                                <button
                                  key={String(enabled)}
                                  aria-pressed={month === enabled}
                                  onClick={() => {
                                    months(enabled);
                                    pin("");
                                  }}
                                >
                                  {text[enabled ? "12_months" : "13_weeks"]}
                                </button>
                              )),
                            ),
                          )}
                          {caption(
                            view.lowPeriod || na,
                            sep,
                            text.deficit,
                            sep,
                            view.negative || (view.min == null ? na : text.none),
                          )}
                          <Curve
                            axis={dollars}
                            a={scenario ? base.rows.map((r) => r.end) : []}
                            b={view.rows.map((r) => r.end)}
                            floor={view.threshold}
                            title={text[scenario ? "legend" : "baseline"]}
                          />
                          <div className="coverage">
                            {bold(covered, " / 13 ", text.weeks)}
                            <progress value={covered} max={13} aria-label={text.coverage} />
                          </div>
                          {caption(
                            p.resolution === "week" ? text.weekly : text.dailyLimit,
                            " ",
                            text.horizonNote,
                          )}
                        </section>
                        {!scenario && (
                          <section className="queue">
                            {caption(text.asof, " ", ageDate)}
                            {heading(text.priorities)}
                            {weekly.gap == null
                              ? link(p, text.missing, text.checkPlan)
                              : weekly.gap > 0 && !d?.choices.length
                                ? link(
                                    null,
                                    text.stress + sep + weekly.stress,
                                    text.try + sep + dollars(weekly.gap),
                                  )
                                : null}
                            {dip && dip.end != null && p.resolution === "week" && (
                              <small className="bridge">
                                {text.cash} · {dollars(dip.before)} + {dollars(dip.incoming)} −{" "}
                                {dollars(dip.outgoing)} = {bold(dollars(dip.end))} ·{" "}
                                {dip.tx.map((x) => x.id).join(" / ")}
                              </small>
                            )}
                            {tracked.map((r) => link(r, r.id + sep + r.todo, r.follow + sep + r.owner))}
                            {pending &&
                              link(
                                pending,
                                (pending.due < ageDate ? text.overdue + sep : "") +
                                  (pending.direction === "in" ? text.pay : text.collect) +
                                  sep +
                                  (pending.invoice || pending.id),
                                pending.due + sep + dollars(fulfil(pending).balance),
                              )}
                            {incomplete &&
                              link(
                                incomplete,
                                text.noDue + sep + (incomplete.invoice || incomplete.id),
                                incomplete.paid ? text.enterDue : text.enterPaid,
                              )}
                            {stock &&
                              link(
                                stock,
                                text.stock + sep + stock.sku,
                                format(fulfil(stock).reorder, " " + stock.unit) + sep + text.gross,
                              )}
                            {follow &&
                              link(
                                follow,
                                follow.action + sep + follow.name,
                                follow.owner + sep + follow.follow,
                              )}
                            {!last && add("period")}
                            {covered < 13 && link(p, text.coverage, text.checkPlan)}
                            {go(4)}
                          </section>
                        )}
                      </div>,
                      section(
                        header(heading(text.ledger, sep, currency), toolbar(!scenario && add("flow"), go(2))),
                        caption(text.trace, sep, text.bridge, sep, amount(p.opening)),
                        asTable(
                          [
                            text.start,
                            text.receipts,
                            text.payments,
                            text.base,
                            ...(scenario ? [text.scenario, "Δ " + text.cash, "Δ " + text.debt] : []),
                          ],
                          view.rows.map((r, i) => [
                            r.tx.length ? (
                              <button
                                aria-pressed={focus === r.from}
                                onClick={() => {
                                  pin(focus === r.from ? "" : r.from);
                                  requestAnimationFrame(() =>
                                    document
                                      .getElementById("pme-source")
                                      ?.scrollIntoView({ block: "center" }),
                                  );
                                }}
                              >
                                {r.from} ›
                              </button>
                            ) : (
                              r.from
                            ),
                            ...[
                              r.incoming,
                              r.outgoing,
                              base.rows[i].end,
                              ...(scenario
                                ? [
                                    r.end,
                                    r.end == null || base.rows[i].end == null
                                      ? null
                                      : r.end - base.rows[i].end!,
                                    r.debt,
                                  ]
                                : []),
                            ].map((v) => format(v == null ? null : v / 100)),
                          ]),
                          view.rows.map((r) => r.end != null && r.end < 0),
                        ),
                        <details
                          id="pme-source"
                          open={!!focus}
                          onToggle={(e) => {
                            if (!e.currentTarget.open) pin("");
                          }}
                        >
                          <summary>
                            {text.schedule} · {focus || text.all}
                          </summary>
                          {(view.rows.find((r) => r.from === focus)?.tx ?? view.flows).map((x, i) => {
                            const row = ref(x.id);
                            return entry(
                              row,
                              i,
                              x.date,
                              sep,
                              x.id,
                              sep,
                              dollars(x.amount),
                              caption(
                                sampleLabel(row.memo) || row.invoice,
                                sep,
                                row.status === "confirmed"
                                  ? text.confirmed
                                  : row.type === "flow" && !row.status
                                    ? na
                                    : text.forecast,
                              ),
                            );
                          })}
                        </details>,
                      ),
                      !scenario &&
                        section(
                          header(heading(text.statements), toolbar(add("period"), go(1))),
                          periods.map((r) =>
                            entry(
                              r,
                              r.id,
                              r.from,
                              " → ",
                              r.to,
                              sep,
                              sampleLabel(r.source),
                              sep,
                              r.status ? text[r.status] : na,
                              caption(
                                r.assets && r.liabilities && r.equity ? text.balanced : text.unverifiedBS,
                              ),
                            ),
                          ),
                          results
                            ? group(
                                paragraph(text.prior, sep, text.noRatio),
                                asTable([currency, last.id, matching ? prior.id : na], stats(last)),
                                asTable(
                                  [text.ratio, last.id, matching ? prior.id : na, text.formula],
                                  Object.entries(results).map(([k, v]) => [
                                    label(k),
                                    cell(k, v),
                                    cell(k, priorMetrics?.[k as keyof typeof results] ?? null),
                                    tr(formulas[k]),
                                  ]),
                                ),
                              )
                            : paragraph(text.addPeriod),
                        ),
                    ),
                  tab === 1 &&
                    section(
                      infoTab,
                      heading(p.naics, sep, names[p.naics]?.[l] || na),
                      paragraph(text.ised_fiscal_incorporated),
                      <div className="context">
                        {last?.from || na} → {last?.to || na} · {dollars(rev)} · {p.legal || na} ·{" "}
                        {national ? "CA" : p.province || na}
                      </div>,
                      paragraph(text.vintage),
                      comparable && results && benchmarks
                        ? group(
                            heading(zone, sep, last.id),
                            (["current", "gross"] as const).map((k) => {
                              const value = results[k],
                                peer = benchmarks[k],
                                unit = k === "current" ? " ×" : " %";
                              const bar = (label: string, n: number) => (
                                <progress aria-label={label} value={n} max={Math.max(value ?? 0, peer, 1)} />
                              );
                              return (
                                <article key={k}>
                                  {bold(label(k))}
                                  {valueText(format(value, unit), " / ", format(peer, unit))}
                                  {value != null && value >= 0 && peer >= 0 && (
                                    <div className="compare">
                                      {bar(text.company, value)}
                                      {bar(text.cohort, peer)}
                                    </div>
                                  )}
                                  {caption(
                                    text.spread,
                                    sep,
                                    format(
                                      value == null ? null : value - peer,
                                      k === "current" ? unit : text.pp,
                                    ),
                                  )}
                                </article>
                              );
                            }),
                          )
                        : paragraph(text.noPeer),
                      comparable &&
                        names[p.naics] &&
                        action(national ? p.province : text.canada, () => widen(!national)),
                      go(3),
                      paragraph(dataset("3f9e1080-4a08-4c0f-ace7-1b94a1afd61d", text.ised)),
                    ),
                  tab === 2 &&
                    section(
                      infoTab,
                      paragraph(
                        text.baseGap,
                        sep,
                        dollars(base.gap),
                        " / ",
                        dollars(cash(book, plan, month).gap),
                        sep,
                        planName,
                      ),
                      paragraph(text.directory),
                      caption(text.record, " · 2026-12-25"),
                      toolbar(
                        selector("need", goal, filter, "all", options(fields(forms, "profile")[5][3])),
                        selector("support", category, categorySet, "", support),
                      ),
                      data.programs
                        .filter(
                          (x) =>
                            (!category || x.kind === category) &&
                            (goal === "all" || x.purpose.includes(goal)),
                        )
                        .map((x) => (
                          <article key={x.id}>
                            {caption(
                              x.owner[l],
                              sep,
                              x.region,
                              sep,
                              x.region !== "CA" && p.province && p.province !== x.region
                                ? text.outside
                                : text.unverified,
                            )}
                            {heading(x.name[l])}
                            {paragraph(x.summary[l])}
                            {caption(text.checks)}
                            {sourceLink(x.url[l], text.official + (x.url[0] === x.url[1] ? " (FR)" : ""))}
                          </article>
                        )),
                      paragraph(text.noMatch),
                      dataset("4e75337e-70d0-4ed7-92d1-3b85192ec6b1", text.fundingSource),
                      go(3),
                    ),
                  tab === 4 &&
                    group(
                      section(
                        header(infoTab, toolbar(add("partner"), add("order"))),
                        paragraph(text.identities),
                        heading(text.ageing, sep, ageDate, sep, currency),
                        asTable(
                          [currency, text.collect, text.pay],
                          [text.current, "1–30", "31–60", "61+", text.missingCount].map((k, i) => [
                            k,
                            ...books.map((b) =>
                              i === 4 ? String(b.unknown) : format(b.sums == null ? null : b.sums[i] / 100),
                            ),
                          ]),
                        ),
                        caption(text.ageNote),
                        !contacts.length && paragraph(text.partnerHelp),
                        grid(
                          contacts.map((x) => (
                            <article key={x.id}>
                              {caption(x.roles.split(",").map(label).join(sep))}
                              {heading(x.name)}
                              {paragraph(x.need, " ", x.dated, " ", x.source)}
                              {paragraph(
                                x.action,
                                " ",
                                x.owner,
                                " ",
                                x.follow,
                                " ",
                                x.state && choice(spec(x, "state")[3], x.state),
                              )}
                              {toolbar(
                                modify(x),
                                action(
                                  text.orders + sep + orders.filter((r) => r.partner === x.id).length,
                                  () => pin(x.id),
                                ),
                              )}
                            </article>
                          )),
                        ),
                      ),
                      focus && action(text.all, () => pin("")),
                      orders
                        .filter((r) => !focus || r.partner === focus)
                        .map((r) => {
                          const q = fulfil(r),
                            late = r.expected && r.expected < ageDate && q.left != null && q.left > 0;
                          return (
                            <section key={r.id}>
                              {header(
                                heading(ref(r.partner).name, sep, r.sku, sep, r.invoice || r.id),
                                modify(r),
                              )}
                              {caption(
                                r.date,
                                " → ",
                                r.expected || na,
                                sep,
                                late ? text.overdue : q.left === 0 ? text.complete : text.delivery,
                              )}
                              {grid(
                                metric(
                                  text.accepted,
                                  format(q.accepted) + " / " + r.quantity + " " + r.unit,
                                  text.remaining + " " + format(q.left),
                                ),
                                metric(
                                  text.to_ship,
                                  format(q.later),
                                  text.losses + " " + format(q.short) + " / " + (r.rejected || na),
                                ),
                                metric(
                                  r.direction === "in" ? text.payable : text.receivable,
                                  dollars(q.balance),
                                  amount(r.amount) +
                                    " − " +
                                    amount(r.paid) +
                                    sep +
                                    (r.due || (q.balance === 0 ? na : text.noDue)) +
                                    (r.settle ? " → " + r.settle : ""),
                                ),
                                r.direction === "in" &&
                                  metric(
                                    text.reorder,
                                    format(q.reorder, " " + r.unit),
                                    text[q.reorder == null ? "stockNeeded" : "reorderRule"],
                                  ),
                              )}
                              {go(3)}
                            </section>
                          );
                        }),
                      go(0),
                    ),
                )
              ),
            )
          ),
        )
      )}
      <footer>{text.disclaimer}</footer>
    </div>
  );
}

function Curve({
  a,
  b,
  floor,
  title,
  axis,
}: {
  axis: (n: number) => string;
  a: (number | null)[];
  b: (number | null)[];
  floor: number | null;
  title: string;
}) {
  const vals = [...a, ...b, floor, 0].filter((x): x is number => x != null);
  const low = Math.min(...vals),
    top = Math.max(...vals);
  const x = (i: number) => 14 + (572 * i) / (b.length - 1),
    y = (n: number) => 145 - (124 * (n - low)) / (top - low || 1);
  const path = (values: typeof a) =>
    values
      .map((v, i) => (v == null ? "" : (values[i - 1] == null ? "M" : "L") + x(i) + " " + y(v)))
      .join(" ");
  if (!b.some((v) => v != null)) return null;
  return (
    <figure>
      {scale(axis(top))}
      <svg
        preserveAspectRatio="none"
        viewBox="0 0 600 160"
        role="img"
        aria-label={title}
        fill="none"
        strokeWidth="3"
      >
        <path stroke="currentColor" opacity=".45" d={"M14 " + y(0) + " H586"} />
        {floor != null && <path stroke="#d98925" d={"M14 " + y(floor) + " H586"} />}
        <path stroke="var(--accent)" d={path(b)} />
        {b.map((v, i) => v != null && <circle cx={x(i)} cy={y(v)} r={4} fill="var(--accent)" key={i} />)}
        <path stroke="currentColor" strokeDasharray="6 6" strokeWidth="1.5" d={path(a)} />
      </svg>
      {scale(axis(low))}
      <div className="ticks">
        {[1, Math.ceil(b.length / 2), b.length].map((n) => (
          <span key={n}>{n}</span>
        ))}
      </div>
      <figcaption>{title}</figcaption>
    </figure>
  );
}
