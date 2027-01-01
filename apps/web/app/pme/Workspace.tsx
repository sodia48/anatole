/** @jsxRuntime classic */
/** @jsx ui.node */
"use client";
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
  titleLine,
  valueText,
  header,
  section,
  moreInfo,
  grid,
  scale,
  toolbar,
  contextRow,
} from "./elements";
import { Fragment, useMemo, useState, type ReactNode, type FormEvent } from "react";
import { useAccount } from "@/components/providers/AccountProvider";
import { Executive } from "./ExecutiveDashboard";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import {
  folded,
  hasCrm,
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
import {
  type Plan,
  emptyPlan,
  restore,
  validate,
  edition,
  exportLocal,
  match,
  capacity,
  skillsOf,
  amend,
  add as plus,
  monday,
} from "./engine";
import { calendar, nextStep } from "./direction";
import {
  customerMargin,
  closing,
  margin,
  pipeline,
  priorities,
  followups,
  proposal,
  activeDeal,
} from "./crm";
type Props = {
  desk: Record<string, string[]>;
  executive: { book: Book; plan: Plan };
  views: Record<string, string[]>;
  icons: ReactNode[];
  sources: string[];
  menu: ReactNode;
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
const scrollTop = () => window.scrollTo(0, 0);
const reveal = ui.reveal;
const settlement = (r: Row) => r.settle || r.due || r.date;
const noDraft = { id: "", goal: "", skill: "", effort: 0, cost: "", basis: "" };
const sep = " · ";
function group(...children: ReactNode[]) {
  return ui.node(Fragment, null, ...children);
}
const sourceLink = (href: string, title: string) => (
  <a href={href} target="_blank" rel="noreferrer">
    {title} ↗
  </a>
);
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
  // Do not expose a guest editor while the initial session is still unresolved.
  const { user, hydrated } = useAccount();
  const fr = usePreferences().preferences.language === "fr";
  if (!hydrated) return <p role="status">{props.desk.waiting[fr ? 0 : 1]}</p>;
  return <Workspace key={user?.id ?? "guest"} {...props} />;
}
function Workspace({
  desk,
  executive,
  menu,
  views,
  sources,
  icons,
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

  const dashboard = useMemo(() => ({
    ...text, ...Object.fromEntries(Object.entries(desk).map(([k, v]) => [k, v[l]])),
  }), [desk, l, text]);
  const tr = (s: string) => s.split("|")[l] ?? s;
  const label = (key: string) => tr(labels[key] ?? key);
  const [execution, setExecution] = useState<Plan | null>(null);
  const [pendingPlan, stagePlan] = useState<Plan | null>(null);
  const [expanded, expand] = useState<boolean | string>(false);
  const [panel, showPanel] = useState("");
  const [solutions, disclose] = useState(false);
  const [expandedReport, showReport] = useState(false);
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
  const [pane, switchPane] = useState(0),
    [query, search] = useState(""),
    [role, pickRole] = useState("");
  const [draft, suggest] = useState(noDraft);
  function crmView(i: number, id = "", scroll = true) {
    pin(id);
    switchPane(i);
    search("");
    pickRole("");
    suggest(noDraft);
    if (scroll) reveal("relations");
  }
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
  const repayment = (r: Row) => (r.repay ? r.repay + " + " + amount(r.interest) : text.aa /* noInterest */);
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
  const move = (i: number, scroll = true) => {
    reset();
    showPanel("");
    select(i);
    expand(false);
    scrollTop();
    crmView(0, "", i === 4 && scroll);
    widen(false);
    filter("");
    categorySet("");
  };
  function invalid(e: unknown) {
    scrollTop();
    warn(
      text.ab /* check_input */ +
        sep +
        (e instanceof SyntaxError ? "JSON" : e instanceof Error ? text[e.message] || e.message : "?"),
    );
  }
  function commit(b: Book, updated?: Plan) {
    try {
      const next = upgrade(b, forms);
      if (editing?.tracking) reveal("pme-steps");
      const profile = next.rows.find((r) => r.type === "profile")!;
      const prior = preview ? pendingPlan : execution;
      const nextPlan = updated ?? prior ?? emptyPlan(profile.openingDate);
      if (!preview && prior?.goals.length && currency !== profile.currency) throw Error("currency");
      // Validate both halves before changing either one, including linked invoices.
      validate(nextPlan, next);
      if (preview) {
        crmView(0, "", false);
        pick("");
        expand(false);
        showPanel("");
        disclose(false);
        showReport(false);
      }
      setExecution(nextPlan);
      set(next);
      reset();
      widen(false);
      return true;
    } catch (e) {
      invalid(e);
    }
  }
  function startExample(plan: Plan, office = false) {
    const sales = plan === examples.sales.plan;
    if (p && !confirm(text.ac /* replacePrompt */)) return;
    const next = upgrade(sales ? examples.sales.book : examples.book, forms);
    validate(plan, next);
    move(office ? 0 : sales ? 4 : tab === 3 ? 3 : 0);
    pick("");
    set(next);
    setExecution(plan);
    disclose(false);
    showReport(false);
    expand(!sales);
    if (office) reveal("office");
    else if (!sales) reveal("exec");
  }
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editing) return;
    const form = new FormData(e.currentTarget);
    const r: Row = {
      type: editing.type,
      id: editing.id || (autoId ? crypto.randomUUID() : String(form.get("id") ?? "").trim()),
    };
    if (editing.job) r.job = editing.job;
    for (const [key] of fields(forms, r.type)) {
      if (editing.tracking && !form.has(key)) {
        if (editing[key]) r[key] = editing[key];
        continue;
      }
      const v = form.getAll(key).join(",").trim();
      if (v) r[key] = v === sampleLabel(editing[key]) ? editing[key] : v;
    }
    if ((editing.offer && r.offer !== editing.offer) || (editing.job && editing.partner !== r.partner))
      return invalid(Error("crmLinked"));
    if (
      r.type === "partner" &&
      r.name &&
      folded(r.name) !== folded(editing.name || "") &&
      contacts.some((c) => folded(c.name) === folded(r.name))
    )
      return invalid(Error("ownContact"));
    if (!editing.id && book.rows.some((x) => x.id === r.id)) {
      invalid(Error("duplicate"));
      return;
    }
    if (r.type === "profile" && p && book.rows.length > 1 && r.currency !== p.currency) {
      invalid(Error("currencyLock"));
      return;
    }
    if (commit({ ...book, rows: [...book.rows.filter((x) => x.id !== editing.id), r] })) {
      if (!tab) reveal("office");
      else if (tab === 4) crmView(r.type === "deal" ? 1 : 0, r.partner || r.id);
    }
  }
  const list = (type: string) => rows(type).map((r) => r.id);
  function field([key, a, b, control = "text", req]: string[]) {
    const v = sampleLabel(editing?.[key] || "");
    const choices =
      control === "partner"
        ? list("partner")
        : control === "offer"
          ? rows("deal")
              .filter((x) => x.stage === "won")
              .map((x) => x.id)
          : control === "target"
            ? [...list("flow"), ...list("order")]
            : null;
    const needed =
      !!req || (!!editing?.tracking && ["todo", "follow", "state", "gate", "owner"].includes(key));
    const title =
      (key === "amount" && editing?.type === "scenario" && kind === "sale" ? text.sale : t(a, b)) +
      (editing?.type !== "deal" && (control === "money" || control === "positive") ? sep + currency : "") +
      (needed ? " *" : "");
    if (control === "offer" && !choices?.length) return null;
    if (control === "consent")
      return (
        <label key={key}>
          <input type="checkbox" name={key} value="yes" defaultChecked={!!v} />
          {title}
        </label>
      );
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
              ? choices.map((x) => (
                  <option key={x} value={x}>
                    {control === "target"
                      ? x
                      : control === "offer"
                        ? ref(ref(x).partner).name + sep + ref(x).name
                        : ref(x).name}
                  </option>
                ))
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
    suggest(noDraft);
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
  const go = (i: number) => action((i === 2 ? text.ad /* funding */ : tr(tabs[i])) + " →", () => move(i));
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
    p && action(text.profile, editProfile),
    p && action(text.ae /* exampleBook */, showDemo),
    <details key={Number(!!preview)}>
      {summaryLine(text.af /* files */)}
      {paragraph(text.ag /* jsonNotice */)}
      {action(text.ah /* template */, () => download("modele.csv", template))}
      {p &&
        group(
          action(text.ai /* backup */, () => {
            // Financial-only workspaces keep their original v2 export.
            const full =
              execution &&
              (execution.audit.length ||
                execution.goals.length ||
                execution.people.length ||
                execution.date !== p.openingDate);
            if (execution && (full || hasCrm(book)))
              download("PME-v" + edition(book) + ".json", exportLocal(book, execution));
            else download("PME-v2.json", JSON.stringify(book));
          }),
          action(text.aj /* exportCsv */, () => download("flux.csv", report(book, tab === 3 ? plan : ""))),
          action(text.ak /* print */, () => window.print()),
          action(text.al /* clear */, () => {
            if (confirm(text.am /* clearPrompt */)) {
              move(0);
              set(empty);
              setExecution(null);
              disclose(false);
            }
          }),
        )}
      {fieldLabel(
        text.an /* importFile */,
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
        />,
      )}
    </details>,
  );
  const spec = (r: Row, key: string) => fields(forms, r.type).find((s) => s[0] === key)!;
  const at = (r: Row, key: string) => spec(r, key)?.[l + 1] || key;
  const choice = (kind: string, k: string) =>
    options(kind)
      .find((x) => x[0] === k)
      ?.[1 + l]?.replaceAll("_", " ");

  const autoId = editing && ["partner", "deal", "touch", "contract"].includes(editing.type);
  const inputs = editing
    ? fields(forms, editing.type)
        .filter(([k]) => k !== "job")
        .filter(([key]) =>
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
  const quick = !p && editing?.type === "profile";
  const first = ["name", "openingDate", "currency", "opening"];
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
  ) =>
    fieldLabel(
      text[key],
      <select value={value} onChange={(e) => setValue(e.target.value)}>
        <option value={all}>{text.ao /* all_label */}</option>
        {items.map(([id, a, b]) => (
          <option key={id} value={id}>
            {t(a, b)}
          </option>
        ))}
      </select>,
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
              ? text.ap /* days */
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
  const balance = ({ unknown, sums }: ReturnType<typeof ageing>[number]) =>
    !unknown && sums ? dollars(sums.reduce((a, b) => a + b)) : na;
  const humanDate = (date: string) =>
    new Date(day(date)).toLocaleDateString(locale, {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
  function diagnostic(...children: ReactNode[]) {
    if (!d || screen === "02") return group(...children);
    return (
      <details
        className="report-more"
        open={expandedReport}
        onToggle={(e) => showReport(e.currentTarget.open)}
      >
        {summaryLine(text.aq /* reportDetail */)}
        {group(...children)}
      </details>
    );
  }
  function relations(study: Plan, office = false) {
    const time = calendar(study.date, fr),
      due = (d: string) =>
        d && (
          <time dateTime={d} title={time.exact(d)}>
            {time.due(d)}
          </time>
        ),
      name = (k: string) => (Object.hasOwn(examples.words, k) ? examples.words[k][l] : k),
      deals = rows("deal"),
      queue = followups(book.rows),
      person = contacts.find((c) => c.id === focus),
      others = contacts.filter(
        (x) =>
          (!role || x.roles.split(",").includes(role)) &&
          folded(x.name + " " + (x.alias || "")).includes(folded(query)),
      ),
      selected = deals.filter((d) => !person || d.partner === focus),
      { sums, missing } = pipeline(selected),
      total = (n: number | null, c: string) => (n == null ? na : format(n / 100, " " + c)),
      customer = (r: Row) => action(ref(r.partner || r.id).name + " ↗", () => crmView(0, r.partner || r.id)),
      update = (r: Row) => action(text.edit, () => open(r)),
      create = (type: string) =>
        open({
          type,
          id: "",
          partner: focus,
          ...(type === "contract" ? { state: "open" } : {}),
          ...(type === "deal"
            ? { stage: "lead", currency }
            : type === "touch"
              ? { dated: study.date, channel: "note" }
              : {}),
        }),
      next = queue[0],
      stages = options(fields(forms, "deal")[2][3]);
    function team(r: Row) {
      const proposed = draft.id === r.id && proposal(study, r, draft.goal, draft.skill, draft.effort);
      const team = study.people.filter((p) => p.consent);
      const skills = [...new Set(team.flatMap(skillsOf))];
      const candidates = proposed ? team.map((m) => ({ m, ...match(study, proposed, m) })) : [];
      const linked = study.jobs.find((j) => j.id === r.job);
      if (linked)
        return group(
          paragraph(text.ar /* crmCommitted */, sep, name(linked.title)),
          !activeDeal(r) &&
            caption(
              ["done", "cancelled"].includes(linked.status) ? text.as /* crmTaskDone */ : text.reviewWhy,
            ),
          goTeam(),
        );
      if (!activeDeal(r) || !r.action) return;
      function goTeam() {
        return action(text.at /* crmTeam */ + " →", () => {
          move(0);
          expand(linked?.goal || true);
          reveal(linked ? "job-" + linked.id : "exec");
        });
      }
      return moreInfo(
        summaryLine(text.au /* crmPlan */),
        study.goals.length && skills.length
          ? group(
              <form
                autoComplete="off"
                onChange={() => suggest(noDraft)}
                onSubmit={(e) => {
                  e.preventDefault();
                  const data = new FormData(e.currentTarget);
                  const get = (k: string) => String(data.get(k) || "");
                  try {
                    if (
                      !!get("cost").trim() !== !!get("basis").trim() ||
                      (money(get("cost").trim()) ?? 0) < 0
                    )
                      throw Error("costRule");
                    suggest({
                      id: r.id,
                      goal: get("goal"),
                      skill: get("skill"),
                      cost: get("cost").trim(),
                      basis: get("basis").trim(),
                      effort: money(get("effort")) ?? 0,
                    });
                  } catch (error) {
                    invalid(error);
                  }
                }}
              >
                {grid(
                  fieldLabel(
                    text.av /* crmGoal */,
                    <select required name="goal">
                      {study.goals.map((g) => (
                        <option key={g.id} value={g.id}>
                          {name(g.title)}
                        </option>
                      ))}
                    </select>,
                  ),
                  fieldLabel(
                    text.aw /* crmSkill */,
                    <select required name="skill">
                      {skills.map((s) => (
                        <option key={s} value={s}>
                          {name(s)}
                        </option>
                      ))}
                    </select>,
                  ),
                  fieldLabel(text.ax /* crmHours */, <input name="effort" required inputMode="decimal" />),
                  fieldLabel(text.ay /* labor */, " · ", currency, <input name="cost" inputMode="decimal" />),
                  fieldLabel(text.az /* sourceCost */, <input name="basis" maxLength={120} />),
                )}
                <button>{text.aA /* crmCheck */}</button>
              </form>,
              proposed
                ? group(
                    caption(text.ay /* labor */, sep, amount(draft.cost)),
                    caption(time.exact(proposed.start), " → ", time.exact(proposed.end)),
                    candidates.map(({ m, reason, free }) => {
                      return (
                        <p key={m.id}>
                          {bold(m.alias)} ·{" "}
                          {skillsOf(m).includes(draft.skill) ? name(draft.skill) : text.aB /* crmNoSkill */}
                          {sep}
                          {format(free === null ? null : free / 100)} {text.aC /* crmFree */}
                          {sep}
                          {
                            !reason
                              ? bold(text.aD /* crmMatch */)
                              : reason === "hours"
                                ? text.aE /* crmShort */
                                : text.aF /* crmMismatch */
                          }
                        </p>
                      );
                    }),
                    candidates.some((x) => !x.reason)
                      ? group(
                          caption(text.aG /* crmManual */),
                          action(text.aH /* crmPropose */, () => {
                            try {
                              const plan = amend(
                                study,
                                book,
                                draft.cost
                                  ? {
                                      ...proposed,
                                      mode: "fixed",
                                      amount: money(draft.cost),
                                      source: draft.basis,
                                    }
                                  : proposed,
                              );
                              commit(
                                {
                                  ...book,
                                  rows: book.rows.map((x) => (x === r ? { ...r, job: proposed.id } : x)),
                                },
                                plan,
                              );
                            } catch (error) {
                              invalid(error);
                            }
                          }),
                        )
                      : paragraph(text.aI /* crmNoMatch */),
                  )
                : draft.id === r.id && paragraph(text.aJ /* crmBlocked */),
            )
          : group(paragraph(text.aK /* crmNoGoal */), goTeam()),
      );
    }
    function unfilled(q: Row, r: Row) {
      const n = money(q.amount);
      return n === null
        ? na
        : n < money(r.amount)!
          ? text.aL /* checkValue */
          : dollars(n - money(r.amount)!);
    }
    function deal(r: Row) {
      const linked = orders.find((o) => o.offer === r.id);
      return (
        <article key={r.id} className="crm-deal">
          {header(heading(r.name), bold(total(money(r.amount), r.currency)))}
          {toolbar(customer(r), r.owner || text.aM /* notAssigned */)}
          {activeDeal(r) && r.action && paragraph(sampleLabel(r.action), sep, due(r.follow))}
          {moreInfo(
            summaryLine(text.aN /* crmData */),
            r.closed &&
              paragraph(
                text.aO /* term */,
                sep,
                time.exact(r.closed),
                sep,
                r.origin || na,
                sep,
                r.squad || na,
              ),
            r.expected && paragraph(text.crmFuture, sep, time.exact(r.expected)),
            r.follow &&
              caption(
                activeDeal(r) ? text.crmFollow : text.aP /* crmHistory */,
                sep,
                time.exact(r.follow),
                !activeDeal(r) && sep + sampleLabel(r.action),
              ),
            r.loss && paragraph(text.aQ /* crmLost */, sep, r.loss),
            r.stage === "won" &&
              (linked
                ? paragraph(
                    text.aR /* orders */,
                    sep,
                    linked.sku,
                    sep,
                    amount(linked.amount),
                    sep,
                    text.aS /* partLeft */,
                    sep,
                    unfilled(r, linked),
                  )
                : r.currency !== currency
                  ? paragraph(text.aT /* crmFx */)
                  : action(text.aU /* createOrder */, () =>
                      open({
                        id: "",
                        type: "order",
                        partner: r.partner,
                        offer: r.id,
                        direction: "out",
                        amount: r.amount || "",
                      }),
                    )),
            team(r),
          )}
          {update(r)}
        </article>
      );
    }
    const sales = orders.filter((r) => r.direction === "out" && (!person || r.partner === focus)),
      contracts = rows("contract");
    const display = ({ sums, missing }: ReturnType<typeof pipeline>) =>
      [...sums].map(([c, n]) => total(n, c)).join(sep) || (missing ? na : text.aV /* crmKnown */);
    function breakdown(sale: Row, detail?: ReactNode) {
      const quote = sale.offer && ref(sale.offer);
      return moreInfo(
        summaryLine(sale.direction === "out" ? text.tie : text.readOrder),
        paragraph(ref(sale.partner).name, sep, sale.invoice || na),
        detail,
        quote &&
          paragraph(
            text.aW /* winValue */,
            sep,
            amount(quote.amount),
            sep,
            text.aS /* partLeft */,
            sep,
            unfilled(quote, sale),
          ),
        paragraph(text.aR /* orders */, sep, amount(sale.amount), sep, sale.sku),
        paragraph(text.aX /* deposit */, sep, amount(sale.paid)),
        paragraph(text.direct, sep, amount(sale.direct), sale.basis && sep, sale.basis),
        sale.settle && paragraph(text.aY /* expectedCash */, sep, time.exact(sale.settle)),
        sale.direction === "out" && caption(text.aZ /* marginRule */),
        update(sale),
      );
    }
    function cockpit() {
      const closed = closing(deals, study.date),
        risk = queue.filter((x) => x.item.type === "deal" && x.date <= study.date),
        renew = queue.find((x) => x.item.type === "contract")?.item,
        sale = queue.find((x) => x.item.direction === "out")?.item || sales[0];
      const review = deals.find(
        (x) =>
          !activeDeal(x) &&
          study.jobs.some((j) => j.id === x.job && !["done", "cancelled"].includes(j.status)),
      );
      const first = risk[0],
        d = first?.item,
        f = sale && fulfil(sale);
      return (
        <div className="desk">
          <div className="signal">
            {caption(text.a0 /* salesDesk */, isDemo && sep + text.demo)}
            {next ? (
              <button type="button" className="crm-next" onClick={() => crmView(2)}>
                {bold(due(next.date))}
                {inline(
                  ref(next.item.partner || next.item.id).name,
                  sep,
                  next.why === "crmFuture"
                    ? text.a1 /* checkClose */
                    : sampleLabel(next.item.action) || text[next.why],
                  sep,
                  next.item.owner || text.aM /* notAssigned */,
                )}{" "}
                ↗
              </button>
            ) : (
              paragraph(text.a2 /* crmNone */)
            )}
          </div>
          {review && (
            <div className="verify">
              {action(text.reviewJob + " · " + review.name, () => crmView(1, review.partner))}{" "}
              {inline(text.reviewWhy)}
            </div>
          )}
          <div className="decisions">
            {block(
              caption(text.a3 /* crmPotential */),
              valueText(display({ sums, missing })),
              !!missing && caption(text.a4 /* crmUnknown */, sep, missing),
              d
                ? group(
                    bold(risk.length, " ", text.urgent),
                    paragraph(d.name, sep, text[first.why], sep, due(first.date)),
                    d.follow > d.expected && caption(text.a5 /* afterClose */),
                    caption(
                      sampleLabel(d.action) || text.aM /* notAssigned */,
                      sep,
                      d.owner || text.aM /* notAssigned */,
                      d.follow && sep,
                      due(d.follow),
                    ),
                    team(d),
                  )
                : paragraph(text.a6 /* noneOpen */),
              action(text.a7 /* opps */ + " →", () => crmView(1)),
            )}
            {block(
              caption(text.renew),
              renew
                ? group(
                    valueText(due(renew.follow)),
                    bold(renew.name),
                    paragraph(sampleLabel(renew.action)),
                    caption(renew.owner, sep, time.exact(renew.follow)),
                    action(text.a8 /* reviewDeal */, () => open(renew)),
                  )
                : paragraph(text.a9 /* noContract */),
              contacts.length > 0 && action(text.ba /* addContract */, () => create("contract")),
            )}
            {block(
              caption(text.bb /* unpaid */),
              sale
                ? group(
                    valueText(dollars(f.balance)),
                    bold(ref(sale.partner).name, sep, sale.invoice || sale.sku),
                    caption(text.bc /* orderDue */, sep, sale.due ? time.exact(sale.due) : na),
                    paragraph(text.left, sep, f.left ?? na, " / ", sale.quantity, " ", sale.unit),
                    caption(text.bd /* grossDeal */, sep, dollars(margin(sale))),
                    breakdown(sale),
                    customer(sale),
                  )
                : paragraph(text.be /* noSale */),
            )}
          </div>
          <div className="booked">
            {caption(text.bf /* salesCohort */, sep, time.exact(closed.start), " → ", time.exact(study.date))}
            {closed.groups.length
              ? closed.groups.map(({ row, count, wins, totals }) => (
                  <p key={row.id}>
                    {row.origin || na} · {row.squad || na}{" "}
                    {bold(format((100 * wins) / count, " %"), " (", wins, "/", count, ")")}{" "}
                    {text.bg /* bookings */} {bold(wins ? display(totals) : "—")}{" "}
                    {!!totals.missing && caption(text.a4 /* crmUnknown */, sep, totals.missing)}
                  </p>
                ))
              : paragraph(na)}
            {!!closed.unknown && caption(text.bh /* noDate */, sep, closed.unknown)}
            {caption(text.bi /* crmSeparate */)}
          </div>
        </div>
      );
    }

    if (office && weekly) {
      const { tasks, preview, jobs } = priorities(book, study, queue, weekly, daily && !d?.choices.length);
      const firstTasks = tasks.slice(0, d ? 2 : 3);
      const option = firstTasks.find((x) => x.rank === 0);
      const low = (c: ReturnType<typeof cash>) => dollars(c.min) + sep + time.exact(c.lowPeriod);
      const when = (date: string, ...note: ReactNode[]) => caption(date && due(date), date && sep, ...note);
      const people = study.people.filter((x) => x.consent);
      // A closed partner profile may still be pinned. The desk always covers the whole book.
      const pipelineAll = pipeline(deals), ar = books[0];
      return (
        <section id="office" tabIndex={-1}>
          {!d && (
            <div className="ledger">
              {block(
                caption(text.eE /* deskPriority */, isDemo && inline(sep, text.demo)),
                titleLine(option ? text.linkTest + option.item.sku : daily ? text.bo : text.bn),
                daily && paragraph(text.bl, sep, low(weekly), weekly.gap ? bold(sep, text.bm /* below */, " ", dollars(weekly.gap)) : null),
              )}
              {action(text.eO /* deskCta */ + " →", option ? () => reveal("office-test") : daily ? () => move(3) : editProfile)}
            </div>
          )}
          <div className="desk-stats">
            {block(caption(text.bk), valueText(amount(p.opening)), caption(time.exact(p.openingDate)))}
            {block(
              caption(text.eJ /* deskCollections */),
              valueText(balance(ar)),
              caption(time.exact(p.openingDate)),
            )}
            {block(
              caption(text.eI /* deskPipeline */),
              valueText(pipelineAll.missing || !pipelineAll.sums.size ? na : display(pipelineAll)),
              caption(text.bs /* noCash */),
            )}
            {goalEntry}
          </div>
          <div className="dispatch">
            {titleLine(text.eF /* deskActions */)}
            {caption(text.eG /* deskOrder */)}
            {firstTasks.map(({ item: r, date, why, rank }) => {
              const who = r.owner || text.aM /* notAssigned */;
              if (r.type === "mission") {
                const { job: j, note } = jobs.find((x) => x.job.id === r.id)!;
                const closed = deals.some((x) => x.job === j.id && !activeDeal(x));
                return (
                  <article key={"job:" + r.id}>
                    {heading(closed ? text.reviewJob : name(j.title))}
                    {when(date, time.exact(date))}
                    {caption(text.eK /* deskGoal */, sep, name(study.goals.find((g) => g.id === j.goal)!.title))}
                    {paragraph(
                      people.find((x) => x.id === j.person)?.alias || text.aM /* notAssigned */,
                      sep,
                      j.effort / 100,
                      " h",
                    )}
                    {caption(closed ? text.reviewWhy : name(why))}
                    {action(name(nextStep(j, note)), () => {
                      expand(j.goal);
                      reveal("job-" + j.id);
                    })}
                  </article>
                );
              }
              const sale = r.type === "order",
                f = sale && fulfil(r),
                lead = r.type === "deal",
                test = rank === 0 && preview;
              return (
                <article key={r.id}>
                  {heading(
                    sale ? r.sku : r.name,
                    !sale && r.action && sep + sampleLabel(r.action),
                    f ? sep + dollars(f.balance) : lead && sep + total(money(r.amount), r.currency),
                  )}
                  {when(date, who, sep, test ? text.bp /* collectNow */ : text[why])}
                  {f
                    ? group(
                        test && (
                          <details className="test-date">
                            <summary id="office-test">{text.bridge + time.exact(test.day)}</summary>
                            {caption(ref(r.partner).name, sep, r.invoice, sep, dollars(f.balance))}
                            {caption(text.bl /* trough */)}
                            {paragraph(low(weekly), " → ", bold(low(test.trial)))}
                            {paragraph(text.gap, sep, dollars(weekly.gap), " → ", dollars(test.trial.gap))}
                            {test.late && paragraph(text.lateRisk, sep, text.gap, sep, dollars(test.late.gap))}
                            {caption(text.bq /* caveat */)}
                            {action(
                              text.br /* applyDate */,
                              () => {
                                if (commit(test.after)) reveal("office");
                              },
                              true,
                            )}
                          </details>
                        ),
                        breakdown(
                          r,
                          group(
                            caption(text.bc /* orderDue */, sep, r.due ? time.exact(r.due) : na),
                            paragraph(
                              r.direction === "out" ? text.left : text.inbound,
                              sep,
                              f.left ?? na,
                              " / ",
                              r.quantity,
                              " ",
                              r.unit,
                              r.expected && sep,
                              r.expected && time.exact(r.expected),
                            ),
                            r.direction === "out" && caption(text.bd /* grossDeal */, sep, dollars(margin(r))),
                          ),
                        ),
                      )
                    : group(
                        !r.action && paragraph(text.a1 /* checkClose */),
                        lead
                          ? group(
                              why === "crmFuture" && r.follow && caption(text.a5 /* afterClose */, sep, time.exact(r.follow)),
                              team(r),
                            )
                          : caption(text.bt /* noEffect */),
                        action(
                          lead
                            ? text.bu /* reviewSale */
                            : r.type === "contract"
                              ? text.a8 /* reviewDeal */
                              : text.edit,
                          () => open(r),
                        ),
                      )}
                </article>
              );
            })}
            {!tasks.length && paragraph(text.bv /* emptyOffice */)}
          </div>
          <div className="office-foot">
            {titleLine(text.eH /* deskWatch */)}
            {caption(text.bA /* crmStudy */, sep, time.exact(study.date))}
            {daily && block(
              bold(text.bl, sep, dollars(weekly.min)),
              caption(time.exact(weekly.lowPeriod)),
              weekly.threshold !== null && inline(text.cW, sep, dollars(weekly.threshold)),
            )}
            {people.length > 0 &&
              block(
                bold(text.bw /* teamRoom */),
                people.map((x) => {
                  const h = capacity(x, monday(study.date), study.jobs).free;
                  return (
                    <span key={x.id}>
                      {x.alias} {h === null ? na : format(h / 100, " h")}
                    </span>
                  );
                }),
              )}
            {moreInfo(
              summaryLine(text.aN /* crmData */),
              paragraph(text.bx /* deskRules */),
              daily &&
                caption(
                  text.by /* planLimit */,
                  sep,
                  time.exact(p.through < weekly.rows[12].to ? p.through : weekly.rows[12].to),
                ),
            )}
            {action(text.eP /* deskAll */ + " →", () => visit(2))}
          </div>
        </section>
      );
    }
    const end = plus(monday(study.date), 6);
    const history = rows("touch").filter((x) => x.partner === focus).sort((a, b) => b.dated.localeCompare(a.dated));
    const stat = (title: string, n: number) => metric(title, numbers.format(n));
    return (
      <section id="relations" tabIndex={-1}>
        {caption(text.bA /* crmStudy */, sep, time.exact(study.date))}
        {pane !== 2 && !!contacts.length && (
          <div className="desk-stats">
            {person || pane ? group(
              <div className="crm-total">
                {caption(text.a3 /* crmPotential */)}
                {valueText(display({ sums, missing }))}
                {!!missing && caption(text.a4 /* crmUnknown */, sep, missing)}
                {caption(text.bi /* crmSeparate */)}
              </div>,
              stat(text.eT /* openQuotes */, selected.filter(activeDeal).length),
              person ? stat(text.eU /* deskOrders */, orders.filter((r) => r.partner === focus).length) : stat(text.eV /* sentQuotes */, selected.filter((x) => x.stage === "quote").length),
              person ? metric(text.eW /* lastContact */, history.length ? time.exact(history[0].dated) : na) : stat(text.eX /* signedQuotes */, selected.filter((x) => x.stage === "won").length),
            ) : group(
              stat(text.eQ, contacts.length), stat(text.eU, orders.length),
              metric(text.eJ, balance(books[0]), time.exact(ageDate)),
              metric(text.eY /* toPay */, balance(books[1]), time.exact(ageDate)),
            )}
          </div>
        )}
        {!pane && !person && !!orders.length && section(
          titleLine(text.bI),
          asTable(text.eZ /* orderHeadings */.split("|"), orders.map((r) => {
            const q = fulfil(r);
            return [customer(r), r.sku + sep + (r.invoice || r.id), format(+r.quantity, " " + r.unit),
              format(q.accepted), format(q.left), q.left === null ? na : !q.left ? text.dI : r.expected && r.expected < ageDate ? text.c9 : text.delivery,
              r.expected ? time.exact(r.expected) : na];
          })),
        )}
        {!pane && !person && (deals.length || contracts.length || sales.length || next) ? cockpit() : null}
        <div className="crm-switch">
          {[text.relations, text.a7 /* opps */, text.bz /* followUps */].map((x, i) => (
            <button key={x} type="button" aria-pressed={pane === i} onClick={() => crmView(i)}>
              {x}
              {bold([contacts.length, deals.length, queue.length][i])}
            </button>
          ))}
        </div>
        {person &&
          header(
            heading(person.name),
            action(text.all, () => crmView(pane)),
          )}
        {!contacts.length && paragraph(text.bB /* crmCreate */)}
        {!person &&
          pane !== 2 &&
          toolbar(
            action(
              !pane || !contacts.length ? text.bC /* newContact */ : text.bD /* newOffer */,
              () => create(!pane || !contacts.length ? "partner" : "deal"),
              true,
            ),
            !!contacts.length && !pane && add("order"),
          )}
        {!pane
          ? group(
              person
                ? group(
                    caption(person.roles.split(",").map(label).join(sep), person.alias && sep + person.alias),
                    person.need &&
                      paragraph(
                        bold(text.bE /* crmNeeds */),
                        sep,
                        person.need,
                        sep,
                        person.source,
                        sep,
                        time.exact(person.dated),
                      ),
                    person.action &&
                      paragraph(
                        person.action,
                        sep,
                        person.owner,
                        sep,
                        due(person.follow),
                        sep,
                        choice(spec(person, "state")[3], person.state),
                      ),
                    toolbar(
                      action(text.bD /* newOffer */, () => create("deal"), true),
                      action(text.ba /* addContract */, () => create("contract")),
                      update(person),
                      add("order"),
                    ),
                    contracts
                      .filter((r) => r.partner === focus)
                      .map((r) => (
                        <p key={r.id}>
                          {label("contract")} · {r.name} · {time.exact(r.follow)} · {sampleLabel(r.action)} ·{" "}
                          {r.owner} · {choice(spec(r, "state")[3], r.state)} {update(r)}
                        </p>
                      )),
                    <details className="history" open>
                      {summaryLine(text.bG /* touches */, sep, history.length)}
                      {!history.length && paragraph(text.fa /* noTouches */)}
                      {history.map((x) => (
                          <div key={x.id} className="entry">
                            {block(
                              caption(time.exact(x.dated), sep, choice(spec(x, "channel")[3], x.channel)),
                              x.name,
                            )}
                            {update(x)}
                          </div>
                        ))}
                      {action(text.bF /* addNote */, () => create("touch"))}
                    </details>,
                    selected.length > 0 &&
                      group(
                        action(text.a7 /* opps */ + " · " + selected.length + " →", () => crmView(1, focus)),
                        selected.map((x) => (
                          <p key={x.id}>
                            {choice(spec(x, "stage")[3], x.stage)} · {x.name} ·{" "}
                            {total(money(x.amount), x.currency)}
                          </p>
                        )),
                      ),
                    !!sales.length &&
                      paragraph(text.bH /* clientGross */, sep, bold(dollars(customerMargin(sales)))),
                    orders.some((x) => x.partner === focus) && heading(text.bI /* crmOrders */),
                  )
                : !!contacts.length &&
                    group(
                      <div className="crm-filter">
                        {fieldLabel(
                          text.bJ /* findContact */,
                          <input
                            type="search"
                            autoComplete="off"
                            value={query}
                            onChange={(e) => search(e.target.value)}
                          />,
                        )}
                        {selector(
                          "byRole",
                          role,
                          pickRole,
                          "",
                          roles.map((k) => [k, label(k), label(k)]),
                        )}
                      </div>,
                      !others.length && paragraph(text.bK /* crmEmpty */),
                      <div className="crm-people">
                        {others.map((x) => (
                          <button type="button" key={x.id} onClick={() => crmView(0, x.id)}>
                            {bold(x.name, " ↗")}
                            {caption(x.roles.split(",").map(label).join(sep))}
                            {x.need && inline(x.need)}
                            {x.action && x.state !== "done" && caption(due(x.follow), sep, x.action)}
                          </button>
                        ))}
                      </div>,
                    ),
              caption(text.bL /* crmPrivacy */),
            )
          : pane === 1
            ? group(
                person && action(text.bD /* newOffer */, () => create("deal"), true),
                !selected.length && paragraph(text.bK /* crmEmpty */),
                <div className="crm-board">
                  {stages.map((s) => {
                    const list = selected.filter((x) => x.stage === s[0]), totals = pipeline(list, true);
                    return (
                      !!list.length && (
                        <div key={s[0]} data-stage={s[0]}>
                          {heading(choice(spec(list[0], "stage")[3], s[0]), sep, list.length)}
                          {!totals.missing && caption(display(totals))}
                          {list.map(deal)}
                        </div>
                      )
                    );
                  })}
                </div>,
              )
            : group(
                caption(text.bM /* crmDue */),
                !queue.length && paragraph(text.a2 /* crmNone */),
                queue.map(({ item: r, date, why, firm }) => (
                  <article
                    className="crm-due"
                    data-timing={date < study.date ? "late" : date === study.date ? "now" : ""}
                    key={r.id + "/" + why}
                  >
                    {block(
                      bold(due(date)),
                      date > study.date &&
                        caption(date <= end ? text.bN /* crmWeek */ : text.bO /* crmLater */),
                    )}
                    {block(
                      heading(why === "crmFuture" ? text.crmFuture : sampleLabel(r.action) || text[why]),
                      customer(r),
                      caption(
                        r.type !== "partner" && (r.sku || r.name) + sep,
                        r.owner || text.aM /* notAssigned */,
                      ),
                    )}
                    {moreInfo(
                      summaryLine(text.aN /* crmData */),
                      paragraph(time.exact(date), sep, text[why]),
                      firm &&
                        r.type === "order" &&
                        why !== "delivery" &&
                        group(paragraph(dollars(fulfil(r).balance)), caption(text.bP /* crmSchedule */)),
                      update(r),
                      r.type === "deal" && team(r),
                    )}
                  </article>
                )),
              )}
      </section>
    );
  }

  const queueable = orders.length > 0 || contacts.length > 0;
  const daily =
    !!weekly && !weekly.skipped && weekly.min != null && p.resolution === "day" && weekly.flows.length > 0;
  function today() {
    if (!p || tab !== 0 || !weekly) return;
    const available = (
      <div className="balance">
        {caption(text.bk /* cashOnHand */)}
        {valueText(amount(p.opening))}
        {caption(humanDate(ageDate))}
      </div>
    );
    if (!d) {
      if (queueable || execution?.jobs.length) return;
      const known = daily && weekly.min! >= 0 && covered;
      return (
        <section className="cash-head">
          {available}
          {block(
            heading(known ? text.bQ /* noBreach */ : text.bn /* checkPlan */),
            caption(
              known
                ? text.bR /* coveredUntil */ +
                    " " +
                    humanDate(p.through < weekly.rows[12].to ? p.through : weekly.rows[12].to)
                : text.bS /* missingDay */,
            ),
            action(known ? text.bo /* reviewPlan */ : text.profile, known ? () => move(3) : editProfile),
          )}
        </section>
      );
    }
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
      r === bucket.collect ? text.bp /* collectNow */ : r === bucket.defer ? text.defer : text.draw;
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
          aria-label={text.bT /* levels */ + sep + currency}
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
          {block(
            dateLabel(ageDate),
            px(first) > 43 && px(first) < 76 && (
              <b className={px(first) > 56 ? "edge" : ""} style={{ left: px(first) + "%" }}>
                {dateLabel(first)}
              </b>
            ),
            inline(dateLabel(end)),
          )}
        </div>
      </div>
    );
    const track = (r: Row) => {
      const doc = ref(r.target);
      return (
        <div key={r.id} className="lever">
          {heading(inline(r.id), lever(r), bold(dollars(relief(r))))}
          {paragraph(sampleLabel(r.memo), sep, doc ? settlement(doc) + " → " : "", r.date)}
          {caption(text.bU /* checkProof */, sep, sampleLabel(r.gate))}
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
              r.follow > first && sep + text.bV /* atRisk */,
              sep,
              r.proof,
            )}
          {r.posted &&
            caption(
              text.bW /* released */,
              sep,
              dollars(relief(r)),
              " / ",
              amount(r.actual),
              sep,
              r.posted,
              r.posted > first && sep + text.bV /* atRisk */,
            )}
          {toolbar(
            action(text.bX /* nextAct */ + sep + r.id, () => open({ ...r, tracking: "1" }), true),
            doc && source(doc),
            doc?.partner && source(ref(doc.partner)),
          )}
        </div>
      );
    };
    return (
      <Fragment>
        <section className="cash-head" id="pme-risk" tabIndex={-1}>
          {available}
          {block(
            caption(text.bY /* nextRisk */),
            titleLine(humanDate(first), " · ", valueText(dollars(baseline.first))),
            paragraph(
              best
                ? text.bZ /* consider */ + sep + best.legs.map(lever).join(" + ")
                : text.b0 /* reviewDue */,
            ),
            missed && paragraph(bold(text.b1 /* unmet */)),
            <button
              type="button"
              aria-controls="pme-solutions"
              aria-expanded={solutions}
              onClick={() => {
                disclose(!solutions);
                if (!solutions) reveal("pme-detail");
              }}
            >
              {solutions ? text.b2 /* closeSolutions */ : text.b3 /* solutions */}
            </button>,
          )}
        </section>
        <div className="cash-more" id="pme-solutions" hidden={!solutions}>
          <section className="today">
            <div className="brief" tabIndex={-1} id="pme-detail">
              {header(caption(text.desk), caption(isDemo && text.demo + sep, currency))}
              {titleLine(
                dateLabel(weekly.lowPeriod, true),
                "  —  ",
                valueText(need),
                " ",
                text.b4 /* secure */,
              )}
              {caption(text.b5 /* openingCash */, sep, ageDate, sep, dollars(opening))}
              {timeline}
              <div className="quotes">
                {caption(currency)}
                {caption(stamp(first), " ", inline(first))}
                {caption(stamp(end), " ", inline(end))}
                {[baseline, ...(chosen ? [chosen] : [])].map((x) => (
                  <div key={ids(x)}>
                    {bold(ids(x) || text.b6 /* base */)}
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
                    chosen.min < 0 ? text.b7 /* under */ : text.bl /* trough */,
                    " ",
                    dollars(Math.abs(chosen.min)),
                    " ",
                    text.b8 /* onDay */,
                    " ",
                    dateLabel(chosen.low),
                  ),
                )}
              {best && action(text.review + " ↓", () => reveal("pme-options"), true)}
              {missed && paragraph(bold(text.b1 /* unmet */))}
              {toolbar(
                caption(text.b9 /* captionDue */),
                ...weekly.flows
                  .filter((x) => x.date === first || x.date === end)
                  .map((x) => (
                    <button key={x.id} onClick={() => open(ref(x.id))}>
                      {stamp(x.date)} · {x.id} {x.amount > 0 ? "+" : ""}
                      {fix(x.amount)} ↗
                    </button>
                  )),
              )}
              {caption(text.ca /* explain */)}
            </div>
            {chosen && (
              <div className="steps" id="pme-steps" tabIndex={-1} aria-live="polite">
                {header(titleLine(text.cb /* journal */), bold(ids(chosen)))}
                {caption(text.cc /* dayTask */, " ", dateLabel(first, true))}
                {grid(chosen.legs.map(track))}
                {bold(
                  text.cd /* planB */,
                  " ",
                  need,
                  " ",
                  text.b8 /* onDay */,
                  " ",
                  dateLabel(weekly.lowPeriod),
                )}
                {caption(text.ce /* cashOnly */, " ", text.off)}
              </div>
            )}
            <div className="decide" id="pme-options" tabIndex={-1}>
              {header(heading(text.review), go(3))}
              {best
                ? group(
                    caption(currency, sep, first, " → ", end, sep, text.cf /* pickRow */),
                    asTable(
                      [text.scenario, stamp(first), stamp(end), text.cg /* minClose */],
                      [baseline, ...choices].map((x) => [
                        x === baseline ? (
                          text.b6 /* base */
                        ) : (
                          <button
                            aria-pressed={chosen === x}
                            onClick={() => {
                              pick(ids(x));
                              reveal("pme-detail");
                            }}
                          >
                            {ids(x)}
                            {x.legs.length === 1 &&
                              caption(
                                x.legs[0] === bucket.collect
                                  ? text.ch /* Aleg */
                                  : x.legs[0] === bucket.defer
                                    ? text.ci /* Bleg */
                                    : text.cj /* Cleg */,
                              )}
                          </button>
                        ),
                        fix(x.first),
                        fix(x.end),
                        fix(x.min),
                      ]),
                    ),
                    bold(
                      missed ? text.ck /* frozen */ : text.win,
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
                    caption(text.cl /* rule */),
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
                : paragraph(text.cm /* noLever */)}
            </div>
          </section>
        </div>
      </Fragment>
    );
  }
  const screen = !p || editing || preview ? "" : expanded ? panel || "06" :
    [panel || "01", "", "09", "10", pane ? "03" : focus ? "04" : "05"][tab];
  const deskMode = !!p && !!execution && !!weekly &&
    (screen === "01" || screen === "11" || (screen === "03" && pane === 1 && !focus));
  function deskVisit(key: string) {
    if (key === "period") return open({type:"period", id:""});
    if (key === "06") return showGoal();
    move(key === "03" ? 4 : 0, false);
    if (key === "03") crmView(1, "", false);
    else if (key !== "01") showPanel(key);
  }
  const description = views[screen];
  const inOffice = screen === "01" && execution && (queueable || execution.jobs.length > 0);
  function visit(i: number) {
    if (tab !== 4) move(4);
    crmView(i);
  }
  function showGoal(target = "06") {
    begin();
    if (tab !== 0 && tab !== 3) move(0);
    showPanel(target);
    expand(true);
    reveal("exec");
  }
  const goalEntry = !expanded && (tab === 0 || tab === 3) && execution && (
    <Entry words={examples.words} plan={execution} fr={fr} open={() => showGoal()} />
  );
  const shortcuts = [text.today, text.tab1, text.tab2, text.tab3, text.eQ /* deskClient */, text.eN /* deskCash */, "CRM", text.eK /* deskGoal */, text.eL /* deskJobs */, text.eM /* deskTeam */, dashboard.accounts];
  const current = screen === "11" ? 10 : screen === "04" ? 6 : ["01", "", "09", "10", "05", "02", "03", "06", "07", "08"].indexOf(screen);
  const shortcut = (i: number, run: () => void) =>
    <button onClick={run} aria-pressed={current === i}>{icons[i]}{shortcuts[i]}</button>;
  return (
    <div
      className="pme"
      data-testid="pme"
      data-screen={screen}
      data-board={deskMode || undefined}
      // A folded proposal is still a draft. Keep the marker scoped to its mounted form.
      onChangeCapture={(e) => (e.target as Element).closest("form")?.setAttribute("data-draft", "")}
      onClickCapture={(e) => {
        if ((e.target as Element).closest(".desk-rail button,.px button,#execution-entry,.office-foot button,.dispatch article>button,.ex-goals button,.crm-switch button,.crm-people button") &&
          e.currentTarget.querySelector("form[data-draft]") && !confirm(text.eR /* deskLeave */)) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      {issue && <p role="alert">{issue}</p>}
      {header(
        block(bold("Anatole PME"), inline(" / ", shortcuts[screen ? current : tab])),
        ctl,
      )}
      <div className="desk-intro">
        {caption(deskMode ? p?.name : (screen && screen + " / ") + "ANATOLE PME")}
        <h1>{deskMode ? screen === "11" ? dashboard.accounts : screen === "03" ? dashboard.sales : dashboard.home : inOffice && !d ? text.eC /* deskHello */ : screen === "04" ? byId.get(focus)?.name : tab === 4 && pane === 2 ? text.bz : description?.[l] || p?.name || text.bj /* executive */}</h1>
        {deskMode ? null : description ? paragraph(tab === 4 && pane === 2 ? text.eG : description[l + 2]) : inOffice && !d && paragraph(text.eD /* deskLead */)}
        {bold(isDemo ? text.demo : text.cn /* local */)}
      </div>
      {preview ? (
        section(
          titleLine(text.co /* preview */),
          paragraph(
            text.cp /* planPreview */,
            sep,
            [
              pendingPlan?.goals.length ?? 0,
              pendingPlan?.jobs.length ?? 0,
              pendingPlan?.people.length ?? 0,
            ].join(" / "),
          ),
          paragraph(
            preview.demo ? text.sample : text.cq /* validFile */,
            sep,
            preview.version === 1 && bold(text.cr /* migration */, " · "),
            preview.rows.length,
            " ",
            text.cs /* records */,
            sep,
            preview.rows.find((x) => x.type === "profile")?.currency,
          ),
          <div className="review" tabIndex={0} role="region" aria-label={text.co /* preview */}>
            {preview.rows.map((r) => (
              <p key={r.id}>
                {bold(label(r.type), sep, r.name || r.id)}{" "}
                {Object.entries(r)
                  .filter(([k]) => k !== "id" && k !== "type")
                  .map(
                    ([k, v]) =>
                      at(r, k) +
                      " = " +
                      (k === "partner" || k === "offer"
                        ? preview.rows.find((x) => x.id === v)?.name || v
                        : k === "roles"
                          ? v.split(",").map(label).join(sep)
                          : choice(spec(r, k)?.[3] || "", v) || sampleLabel(v, preview.demo)),
                  )
                  .join(sep)}
              </p>
            ))}
          </div>,
          action(text.cancel, reset),
          action(
            text.ct /* confirm */,
            () => {
              if (!p || confirm(text.ac /* replacePrompt */)) {
                move(0);
                commit(preview);
              }
            },
            true,
          ),
        )
      ) : editing ? (
        <form onSubmit={save} autoComplete="off" key={editing.id + editing.type}>
          {titleLine(editing.tracking ? text.cu /* tracking */ + sep + editing.id : label(editing.type))}
          {editing.tracking &&
            paragraph(sampleLabel(editing.memo), sep, editing.date, sep, text.cv /* docNeed */)}
          {paragraph(
            editing.tracking
              ? text.cw /* inert */
              : editing.type === "scenario"
                ? text[kind + "Hint"]
                : text[editing.type + "Hint"],
            " ",
            !editing.tracking && text.cx /* required */,
            editing.type === "scenario" &&
              specific[kind]?.includes("gate") &&
              caption(text.track, " ", text.evidence),
          )}
          {grid(
            !autoId &&
              !editing.tracking &&
              editing.type !== "profile" &&
              fieldLabel(
                "ID *",
                <input required name="id" readOnly={!!editing.id} defaultValue={editing.id} maxLength={48} />,
              ),
            (quick
              ? inputs.filter(([k]) => first.includes(k))
              : autoId
                ? inputs.slice(0, editing.type === "partner" ? 2 : editing.type === "touch" ? 4 : 8)
                : inputs
            ).map((s) => {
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
          {quick &&
            moreInfo(
              summaryLine(text.cy /* shortStart */),
              grid(...inputs.filter(([k]) => !first.includes(k)).map(field)),
            )}
          {autoId && !["contract", "touch"].includes(editing.type) && (
            <details open={!!editing.id}>
              {summaryLine(text.aN /* crmData */)}
              {grid(...inputs.slice(editing.type === "partner" ? 2 : 8).map(field))}
            </details>
          )}
          {toolbar(
            <button className="primary">{text.save}</button>,
            action(text.cancel, reset),
            editing.id &&
              !editing.tracking &&
              editing.type !== "profile" &&
              action(text.cz /* remove */, () => {
                if (confirm(text.cA /* removePrompt */))
                  commit({ ...book, rows: book.rows.filter((x) => x.id !== editing.id) });
              }),
          )}
        </form>
      ) : (
        group(
          <div className="desk-rail">
            {menu}
            {block(bold(p?.name || text.bj /* executive */), caption(p ? [p.province, p.staff && p.staff + text.cN].filter(Boolean).join(sep) : text.cn /* local */))}
            {caption(text.eB /* officeLabel */)}
            <nav aria-label={fr ? "PME" : "SME"}>
              {tabs.map((s, i) => (
                <button key={i} aria-label={shortcuts[i]} title={tr(s)} aria-pressed={(screen ? current : tab) === i} onClick={() => move(i)}>
                  {icons[i]}{inline(shortcuts[i])}
                </button>
              ))}
            </nav>
            {p && group(
              shortcut(5, () => {
                move(0);
                showPanel("02");
              }),
              shortcut(6, () => deskVisit("03")),
              shortcut(7, () => showGoal()),
              !!execution?.goals.length && group(
                shortcut(8, () => showGoal("07")),
                shortcut(9, () => showGoal("08")),
              ),
            )}
            {p && shortcut(10, () => deskVisit("11"))}
          </div>,
          deskMode && p && execution && weekly && (
            <Executive key={screen} mode={screen} book={book} plan={execution} periods={periods}
              ledger={weekly} icons={icons} words={dashboard} fr={fr}
              name={s=>isDemo && Object.hasOwn(examples.words,s) ? examples.words[s][l] : sampleLabel(s)}
              open={open} partner={id=>crmView(0,id)} visit={deskVisit} />
          ),
          screen === "01" && today(),
          inOffice ? relations(execution, true) : screen === "01" && goalEntry,
          expanded && p && execution && (tab === 0 || tab === 3) ? (
            <Execution
              screen={screen}
              key={screen}
              firstGoal={typeof expanded === "string" ? expanded : ""}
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
                showPanel("");
                expand(false);
                reveal(typeof expanded === "string" ? "office" : "execution-entry");
              }}
              switchTab={move}
            />
          ) : (
            group(
              !p || !view || !base || !weekly ? (
                <section className="start simple-start">
                  {block(
                    caption(text.today),
                    titleLine(tab === 0 ? text.cB /* welcomeQuestion */ : text["intro" + tab]),
                    paragraph(text.welcomeHint),
                    toolbar(
                      action(dashboard.start, () => {
                        if (commit(executive.book, executive.plan)) move(0);
                      }, true),
                      action(text.cC /* takeStock */, editProfile, true),
                      action(text.cD /* tryDesk */, () => startExample(examples.sales.plan, true)),
                    ),
                    caption(text.deskHint),
                  )}
                  <div className="tours">
                    {caption(text.cE /* otherStart */)}
                    {action(text.cF /* trySales */, () => startExample(examples.sales.plan))}
                    {action(text.cG /* tryStudio */, () => startExample(examples.study))}
                    {action(text.cH /* tryDay */, () => {
                      pick("");
                      commit(morning);
                      if (tab !== 0) select(0);
                      reveal("pme-risk");
                    })}
                  </div>
                  {moreInfo(
                    summaryLine(text.cI /* otherExample */),
                    paragraph(text.cJ /* build_a_week */),
                    action(text.cK /* tryDemo */, showDemo),
                    <article>
                      {caption(text.sample, " · CAD")}
                      {heading(text.cL /* shortfall */, sep, dollars(sample.gap))}
                      <Curve
                        axis={dollars}
                        a={sample.a}
                        b={sample.b}
                        floor={0}
                        title={text.cM /* example */}
                      />
                    </article>,
                  )}
                </section>
              ) : (
                screen !== "11" && diagnostic(
                  contextRow(
                    [
                      p.province,
                      p.naics,
                      p.legal,
                      p.staff && p.staff + text.cN /* staff */,
                      currency,
                      humanDate(ageDate) + " → " + (p.through ? humanDate(p.through) : na),
                    ]
                      .filter(Boolean)
                      .join("   ·   "),
                  ),
                  (tab === 0 || scenario) &&
                    group(
                      <header id="office-cash" tabIndex={-1}>
                        {scenario ? infoTab : titleLine(text.tab0)}
                        {toolbar(scenario && add("scenario"))}
                      </header>,
                      view.skipped > 0 && (
                        <p className="info" role="status">
                          {text.cO /* skipped */} · {view.skipped}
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
                                {caption(title, sep, text.cP /* daily */)}
                                {valueText(dollars(x.balance))}
                                {inline(r ? (r.invoice || r.id) + " ↗" : text.cQ /* several */)}
                              </button>
                            );
                          })}
                        </div>
                      ),
                      scenario
                        ? group(
                            paragraph(text.cR /* model */),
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
                                    {caption(text.bl /* trough */, sep, c.lowPeriod ? humanDate(c.lowPeriod) : na)}
                                    {caption(
                                      "Δ ",
                                      text.cash,
                                      sep,
                                      dollars(end?.end == null ? null : end.end - base.rows[i].end!),
                                    )}
                                    {caption(
                                      "Δ ",
                                      text.cS /* profit */,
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
                              heading(text.cT /* assumptions */, sep, planName),
                              !rows("scenario").some((r) => r.plan === plan) && paragraph(text.fb /* noHypothesis */),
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
                                        text.cU /* creditTerms */,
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
                                weekly.skipped
                                  ? text.cV /* partial */
                                  : text.cW /* floor */ + sep + dollars(weekly.threshold),
                              )}
                              {metric(
                                text.cX /* runway */,
                                runway == null
                                  ? covered
                                    ? p.resolution === "week"
                                      ? "≥ " + covered + text.cY /* weeks */
                                      : "≥ " + covered * 7 + text.ap /* days */
                                    : na
                                  : format(
                                      p.resolution === "week" ? runway / 7 : runway,
                                      p.resolution === "week" ? text.cY /* weeks */ : text.ap /* days */,
                                    ),
                                negative || text.horizon,
                              )}
                              {metric(
                                label("op"),
                                cell("op", results?.op ?? null),
                                last?.to || text.cZ /* addPeriod */,
                              )}
                              {metric(
                                label("bfr"),
                                dollars(results?.bfr ?? null),
                                last ? last.to + sep + sampleLabel(last.source) : text.cZ /* addPeriod */,
                              )}
                            </div>,
                          ),
                      <div className={scenario ? "" : "board"}>
                        <section className="graph">
                          {header(
                            block(
                              caption(text.c0 /* projection */, sep, currency),
                              heading(text.bl /* trough */, sep, dollars(view.min)),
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
                            text.c1 /* deficit */,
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
                            {bold(covered, " / 13 ", text.cY /* weeks */)}
                            <progress value={covered} max={13} aria-label={text.coverage} />
                          </div>
                          {caption(
                            p.resolution === "week" ? text.c2 /* weekly */ : text.c3 /* dailyLimit */,
                            " ",
                            text.c4 /* horizonNote */,
                          )}
                        </section>
                        {!scenario && (
                          <section className="queue">
                            {caption(text.c5 /* asof */, " ", ageDate)}
                            {heading(text.c6 /* priorities */)}
                            {weekly.gap == null
                              ? link(p, text.c7 /* missing */, text.bn /* checkPlan */)
                              : weekly.gap > 0 && !d?.choices.length
                                ? link(
                                    null,
                                    text.c8 /* stress */ + sep + weekly.stress,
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
                                (pending.due < ageDate ? text.c9 /* overdue */ + sep : "") +
                                  (pending.direction === "in" ? text.pay : text.collect) +
                                  sep +
                                  (pending.invoice || pending.id),
                                pending.due + sep + dollars(fulfil(pending).balance),
                              )}
                            {incomplete &&
                              link(
                                incomplete,
                                text.da /* noDue */ + sep + (incomplete.invoice || incomplete.id),
                                incomplete.paid ? text.db /* enterDue */ : text.dc /* enterPaid */,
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
                            {covered < 13 && link(p, text.coverage, text.bn /* checkPlan */)}
                            {go(4)}
                          </section>
                        )}
                      </div>,
                      section(
                        header(heading(text.ledger, sep, currency), toolbar(!scenario && add("flow"), go(2))),
                        caption(text.dd /* trace */, sep, text.bridge, sep, amount(p.opening)),
                        asTable(
                          [
                            text.start,
                            text.de /* receipts */,
                            text.df /* payments */,
                            text.b6 /* base */,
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
                          {summaryLine(text.schedule, " · ", focus || text.all)}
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
                          header(heading(text.dg /* statements */), toolbar(add("period"), go(1))),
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
                                r.assets && r.liabilities && r.equity
                                  ? text.dh /* balanced */
                                  : text.di /* unverifiedBS */,
                              ),
                            ),
                          ),
                          results
                            ? group(
                                paragraph(text.dj /* prior */, sep, text.dk /* noRatio */),
                                asTable([currency, last.id, matching ? prior.id : na], stats(last)),
                                asTable(
                                  [
                                    text.dl /* ratio */,
                                    last.id,
                                    matching ? prior.id : na,
                                    text.dm /* formula */,
                                  ],
                                  Object.entries(results).map(([k, v]) => [
                                    label(k),
                                    cell(k, v),
                                    cell(k, priorMetrics?.[k as keyof typeof results] ?? null),
                                    tr(formulas[k]),
                                  ]),
                                ),
                              )
                            : paragraph(text.cZ /* addPeriod */),
                        ),
                    ),
                  tab === 1 &&
                    section(
                      infoTab,
                      heading(p.naics, sep, names[p.naics]?.[l] || na),
                      paragraph(text.dn /* ised_fiscal_incorporated */),
                      contextRow(
                        last?.from || na,
                        " → ",
                        last?.to || na,
                        " · ",
                        dollars(rev),
                        " · ",
                        p.legal || na,
                        " ·",
                        " ",
                        national ? "CA" : p.province || na,
                      ),
                      paragraph(text.do /* vintage */),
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
                                      {bar(text.dp /* company */, value)}
                                      {bar(text.dq /* cohort */, peer)}
                                    </div>
                                  )}
                                  {caption(
                                    text.dr /* spread */,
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
                        : paragraph(text.ds /* noPeer */),
                      comparable &&
                        names[p.naics] &&
                        action(national ? p.province : text.dt /* canada */, () => widen(!national)),
                      go(3),
                      paragraph(sourceLink(sources[0], text.du /* ised */)),
                    ),
                  tab === 2 &&
                    section(
                      infoTab,
                      paragraph(
                        text.dv /* baseGap */,
                        sep,
                        dollars(base.gap),
                        " / ",
                        dollars(cash(book, plan, month).gap),
                        sep,
                        planName,
                      ),
                      paragraph(text.dw /* directory */),
                      caption(text.dx /* record */, " · 2026-12-25"),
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
                                : text.dy /* unverified */,
                            )}
                            {heading(x.name[l])}
                            {paragraph(x.summary[l])}
                            {caption(text.dz /* checks */)}
                            {sourceLink(
                              x.url[l],
                              text.dA /* official */ + (x.url[0] === x.url[1] ? " (FR)" : ""),
                            )}
                          </article>
                        )),
                      paragraph(text.dB /* noMatch */),
                      sourceLink(sources[1], text.dC /* fundingSource */),
                      go(3),
                    ),
                  tab === 4 &&
                    execution &&
                    group(
                      relations(execution),
                      !pane &&
                        group(
                          (!focus || orders.some((x) => x.partner === focus)) && (
                            <details key={focus} open={!!focus}>
                              {summaryLine(text.dD /* crmCommitment */)}
                              {group(
                                caption(text.dE /* identities */),
                                !focus &&
                                  group(
                                    heading(text.dF /* ageing */, sep, ageDate, sep, currency),
                                    asTable(
                                      [currency, text.collect, text.pay],
                                      [text.current, "1–30", "31–60", "61+", text.dG /* missingCount */].map(
                                        (k, i) => [
                                          k,
                                          ...books.map((b) =>
                                            i === 4
                                              ? String(b.unknown)
                                              : format(b.sums == null ? null : b.sums[i] / 100),
                                          ),
                                        ],
                                      ),
                                    ),
                                    caption(text.dH /* ageNote */),
                                  ),
                                orders
                                  .filter((r) => !focus || r.partner === focus)
                                  .map((r) => {
                                    const q = fulfil(r),
                                      late =
                                        r.expected && r.expected < ageDate && q.left != null && q.left > 0;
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
                                          late
                                            ? text.c9 /* overdue */
                                            : q.left === 0
                                              ? text.dI /* complete */
                                              : text.delivery,
                                        )}
                                        {grid(
                                          metric(
                                            text.accepted,
                                            format(q.accepted) + " / " + r.quantity + " " + r.unit,
                                            text.remaining + " " + format(q.left),
                                          ),
                                          metric(
                                            text.dJ /* to_ship */,
                                            format(q.later),
                                            text.dK /* losses */ +
                                              " " +
                                              format(q.short) +
                                              " / " +
                                              (r.rejected || na),
                                          ),
                                          metric(
                                            r.direction === "in" ? text.payable : text.receivable,
                                            dollars(q.balance),
                                            amount(r.amount) +
                                              " − " +
                                              amount(r.paid) +
                                              sep +
                                              (r.due || (q.balance === 0 ? na : text.da /* noDue */)) +
                                              (r.settle ? " → " + r.settle : ""),
                                          ),
                                          r.direction === "out" &&
                                            metric(
                                              text.bd /* grossDeal */,
                                              dollars(margin(r)),
                                              r.basis || na,
                                            ),
                                          r.direction === "in" &&
                                            metric(
                                              text.dL /* reorder */,
                                              format(q.reorder, " " + r.unit),
                                              text[q.reorder == null ? "stockNeeded" : "reorderRule"],
                                            ),
                                        )}
                                        {go(3)}
                                      </section>
                                    );
                                  }),
                              )}
                            </details>
                          ),
                          go(0),
                        ),
                    ),
                )
              ),
            )
          ),
          scenario && goalEntry,
        )
      )}
      <p className="privacy">{text.privacy}</p>
      <footer>{text.dM /* disclaimer */}</footer>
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
