"use client";
import { useState, type FormEvent } from "react";
import { useAccount } from "@/components/providers/AccountProvider";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import {
  ageing,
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
  readFile,
  report,
  roles,
  type Book,
  type Forms,
  type Row,
} from "./model";
import type reference from "./reference.json";

type Props = {
  tabs: string[];
  groups: Forms;
  specific: Forms;
  copy: Record<string, string[]>;
  data: typeof reference;
  forms: Forms;
  labels: Record<string, string>;
  demo: Book;
  template: string;
  formulas: Record<string, string>;
};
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
function Workspace({ copy, data, forms, labels, demo, template, formulas, tabs, groups, specific }: Props) {
  const fr = usePreferences().preferences.language === "fr",
    l = fr ? 0 : 1;
  const t = (a: string, b: string) => (fr ? a : b);
  const word = (key: string) => copy[key][l];
  const tr = (s: string) => s.split("|")[l] ?? s;
  const label = (key: string) => tr(labels[key] ?? key);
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
  const rows = (type: string) => book.rows.filter((r) => r.type === type);
  const p = rows("profile")[0],
    currency = p?.currency || "CAD",
    na = fr ? "N/D" : "N/A";
  const format = (v: number | null, suffix = "") =>
    v == null ? na : v.toLocaleString(fr ? "fr-CA" : "en-CA", { maximumFractionDigits: 2 }) + suffix;
  const dollars = (v: number | null) => (v == null ? na : format(v / 100, " " + currency));
  const periods = rows("period").sort((a, b) => b.to.localeCompare(a.to)),
    last = periods[0],
    results = last ? ratios(last, periods[1]) : null;
  const base = p ? cash(book, "", month) : null,
    view = tab === 3 && p ? cash(book, plan, month) : base;
  const reset = () => {
    warn("");
    stage(null);
    edit(null);
    return begin();
  };
  const move = (i: number) => {
    reset();
    select(i);
    pin("");
    window.scrollTo(0, 0);
    widen(false);
    filter("");
    categorySet("");
  };
  function invalid(e: unknown) {
    window.scrollTo(0, 0);
    warn(
      word("check_input") +
        " · " +
        (e instanceof SyntaxError ? "JSON" : e instanceof Error ? e.message : "?"),
    );
  }
  function commit(b: Book) {
    try {
      const next = upgrade(b, forms);
      set(next);
      reset();
      widen(false);
    } catch (e) {
      invalid(e);
    }
  }
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editing) return;
    const form = new FormData(e.currentTarget);
    const r: Row = { type: editing.type, id: editing.id || String(form.get("id") ?? "").trim() };
    for (const [key] of fields(forms, r.type)) {
      const v = form.getAll(key).join(",").trim();
      if (v) r[key] = v;
    }
    if (!editing.id && book.rows.some((x) => x.id === r.id)) {
      warn(word("duplicate_id"));
      return;
    }
    if (r.type === "profile" && p && book.rows.length > 1 && r.currency !== p.currency) {
      warn(word("currency_locked_after"));
      return;
    }
    commit({ ...book, rows: [...book.rows.filter((x) => x.id !== editing.id), r] });
  }
  const list = (type: string) => rows(type).map((r) => r.id);
  function field([key, a, b, control = "text", req]: string[]) {
    const v = editing?.[key] || "";
    const choices =
      control === "partner"
        ? list("partner")
        : control === "target"
          ? [...list("flow"), ...list("order")]
          : null;
    const title =
      (key === "amount" && editing?.type === "scenario" && kind === "sale" ? word("sale") : t(a, b)) +
      (control === "money" || control === "positive" ? " · " + currency : "") +
      (req ? " *" : "");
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
            required={!!req}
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
            required={!!req}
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
    window.scrollTo(0, 0);
  };
  const add = (type: string) =>
    action("＋ " + label(type), () =>
      open({
        type,
        id: "",
        ...(type === "scenario" ? { plan, kind: "move" } : type === "order" ? { partner: focus } : {}),
      }),
    );
  const modify = (r: Row) => action(word("edit") + " · " + r.id, () => open(r));
  const go = (i: number) => action((i === 2 ? word("explore_financing") : tr(tabs[i])) + " →", () => move(i));
  function metric(title: string, v: string, sub?: string) {
    return (
      <article key={title}>
        <small>{title}</small>
        <strong>{v}</strong>
        {sub && <small>{sub}</small>}
      </article>
    );
  }
  const plans = options(fields(forms, "scenario")[0][3]);
  const benchmarks = data.stats.find(
    (x) => x.code === p?.naics && x.zone === (national ? "CA" : p?.province),
  );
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
  const ctl = (
    <div className="tools">
      {action(word("profile"), editProfile)}
      {action(word("sample_business"), () => {
        reset();
        stage(demo);
      })}
      <details key={Number(!!preview)}>
        <summary>{word("private_files")}</summary>
        <p>{word("full_unencrypted_json")}</p>
        {action(word("csv_template"), () => download("modele.csv", template))}
        {p && (
          <>
            {action(word("confidential_backup"), () => download("PME-v2.json", JSON.stringify(book)))}
            {action(word("confidential_cash_csv"), () =>
              download("flux.csv", report(book, tab === 3 ? plan : "")),
            )}
            {action(word("print"), () => window.print())}
            {action(word("clear"), () => {
              if (confirm(word("clear_this_workspace"))) {
                move(0);
                set(empty);
              }
            })}
          </>
        )}
        <label>
          {word("import_csv_or")}
          <input
            type="file"
            accept=".json,.csv"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              const active = reset();
              if (!file) return;

              try {
                if (file.size > 500000) throw Error("500 KB");
                const raw = await file.arrayBuffer();
                if (active()) stage(readFile(new TextDecoder("utf-8", { fatal: true }).decode(raw), forms));
              } catch (error) {
                if (active()) invalid(error);
              }
            }}
          />
        </label>
      </details>
    </div>
  );
  const at = (r: Row, key: string) => fields(forms, r.type).find((s) => s[0] === key)?.[l + 1] || key;
  const choices = (k: string) =>
    options(fields(forms, "scenario")[1][3])
      .find((x) => x[0] === k)
      ?.[1 + l].replaceAll("_", " ");

  const inputs = editing
    ? fields(forms, editing.type).filter(
        ([key]) =>
          editing.type !== "scenario" ||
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
  const orders = rows("order"),
    contacts = rows("partner"),
    books = p ? ageing(book) : [];
  const ref = (id: string) => book.rows.find((r) => r.id === id)!;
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
              ? word("days")
              : " ×",
        );
  }
  const pending = orders
    .filter((r) => fulfil(r).balance !== 0)
    .sort((x, y) => (x.due || "").localeCompare(y.due || ""));
  const flags = orders.filter((r) => r.direction === "in" && Number(fulfil(r).reorder) > 0);
  const follow = contacts
    .filter((r) => r.action && r.state !== "done")
    .sort((a, b) => a.follow.localeCompare(b.follow));
  const link = (r: Row, title: string, info: string) => (
    <button key={title + r.id} className="task" onClick={() => open(r)}>
      <span>
        <b>{title}</b>
        <small>{info}</small>
      </span>
      ↗
    </button>
  );
  const sample = !p ? cash(demo) : null;
  const prior = periods[1],
    matching = last && comparablePeriods(last, prior);
  const priorMetrics = matching ? ratios(prior) : null;
  const stats = (r: Row) =>
    [
      "revenue",
      "cost",
      "expenses",
      "net",
      "assets",
      "liabilities",
      "equity",
      "ar",
      "inv",
      "ap",
      "debt",
      "operatingCash",
      "capex",
    ].map((k) => [at(r, k), dollars(money(r[k])), matching ? dollars(money(prior[k])) : na]);
  const asTable = (header: string[], body: string[][]) => (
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
            <tr key={i}>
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
  return (
    <div className="pme" data-testid="pme">
      <header>
        <div>
          <small>ANATOLE PME 2.0 · {word("local")}</small>
          <h1>{p?.name || word("executive")}</h1>
        </div>
        {ctl}
      </header>
      <p className="privacy">
        {book.demo && <b>{word("synthetic_demo")} · </b>}
        {word("prototype_fictional_data")}
      </p>
      {issue && <p role="alert">{issue}</p>}
      {preview ? (
        <section>
          <h2>{word("replacement_preview")}</h2>
          <p>
            {preview.demo ? word("fictional_sample") : word("validated_file")} ·{" "}
            {preview.version === 1 && <b>{word("migration")} · </b>}
            {preview.rows.length} {word("records")} ·{" "}
            {preview.rows.find((x) => x.type === "profile")?.currency}
          </p>
          <div className="review" tabIndex={0} role="region" aria-label={word("replacement_preview")}>
            {preview.rows.map((r) => (
              <p key={r.id}>
                <b>
                  {label(r.type)} · {r.id}
                </b>{" "}
                {Object.entries(r)
                  .filter(([k]) => k !== "id" && k !== "type")
                  .map(([k, v]) => at(r, k) + " = " + v)
                  .join(" · ")}
              </p>
            ))}
          </div>
          {action(word("cancel"), reset)}
          {action(
            word("confirm"),
            () => {
              if (!p || confirm(word("replace_this_entire"))) {
                move(0);
                commit(preview);
              }
            },
            true,
          )}
        </section>
      ) : editing ? (
        <form onSubmit={save} autoComplete="off" key={editing.id + editing.type}>
          <h2>{label(editing.type)}</h2>
          <p>
            {editing.type === "scenario" && word(kind + "Hint")} {word("required_blank_means")}
          </p>
          <div className="grid">
            {editing.type !== "profile" && (
              <label>
                ID *
                <input required name="id" readOnly={!!editing.id} defaultValue={editing.id} maxLength={48} />
              </label>
            )}
            {inputs.map((s) => {
              const i = groups[editing.type]?.indexOf(s[0]) ?? -1;
              return i < 0 ? (
                field(s)
              ) : (
                <div key={s[0]} className="fieldHead">
                  <h3>
                    {i + 1} · {word(editing.type + i)}
                  </h3>
                  {field(s)}
                </div>
              );
            })}
          </div>
          <div className="tools">
            <button className="primary">{word("save")}</button>
            {action(word("cancel"), reset)}
            {editing.id &&
              editing.type !== "profile" &&
              action(word("remove"), () => {
                if (confirm(word("remove_this_record")))
                  commit({ ...book, rows: book.rows.filter((x) => x.id !== editing.id) });
              })}
          </div>
        </form>
      ) : (
        <>
          <nav aria-label={fr ? "PME" : "SME"}>
            {tabs.map((s, i) => (
              <button key={i} aria-label={tr(s)} aria-pressed={tab === i} onClick={() => move(i)}>
                <small aria-hidden="true">0{i + 1}</small>
                <span>{tr(s)}</span>
                <b>{word("tab" + i)}</b>
              </button>
            ))}
          </nav>
          {!p || !view || !base || !weekly ? (
            <section className="start">
              <div>
                <small>{word("welcome")}</small>
                <h2>{word("intro" + tab)}</h2>
                <p>{word("build_a_week")}</p>
                <div className="tools">
                  {action(word("explore_demo"), () => stage(demo), true)}
                  {action(word("create_profile"), editProfile)}
                </div>
              </div>
              {sample && (
                <article>
                  <small>{word("fictional_sample")} · CAD</small>
                  <h3>
                    {word("shortfall")} · {dollars(sample.gap)}
                  </h3>
                  <Curve
                    axis={(n) => dollars(n)}
                    a={sample.rows.map((r) => r.end)}
                    b={cash(demo, "high").rows.map((r) => r.end)}
                    floor={0}
                    title={word("example")}
                  />
                </article>
              )}
            </section>
          ) : (
            <>
              <div className="context">
                {[
                  p.province,
                  p.naics,
                  p.legal,
                  p.staff && p.staff + word("staff"),
                  currency,
                  ageDate + " → " + (p.through || na),
                ]
                  .filter(Boolean)
                  .join("   ·   ")}
              </div>
              {(tab === 0 || scenario) && (
                <>
                  <header>
                    <h2>{scenario ? tr(tabs[3]) : word("executive")}</h2>
                    <div className="tools">{scenario && add("scenario")}</div>
                  </header>
                  {view.checkpoints.length > 0 && (
                    <div className="closes">
                      {view.checkpoints.map((x) => {
                        const r = x.id !== "+" && ref(x.id);
                        const title = new Date(day(x.date)).toLocaleDateString(fr ? "fr-CA" : "en-CA", {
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
                            <small>
                              {title} · {word("daily")}
                            </small>
                            <strong>{dollars(x.balance)}</strong>
                            <span>{r ? (r.invoice || r.id) + " ↗" : word("several")}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {scenario ? (
                    <>
                      <p>{word("model")}</p>
                      <div className="variants">
                        {plans.map((x) => {
                          const c = cash(book, x[0], month),
                            i = c.rows.findLastIndex((r) => r.debt != null),
                            end = c.rows[i];
                          return (
                            <button key={x[0]} aria-pressed={x[0] === plan} onClick={() => choose(x[0])}>
                              <b>{x[1 + l]}</b>
                              <small>{word("peak_funding_gap")}</small>
                              <strong>{dollars(c.gap)}</strong>
                              <small>
                                {word("trough")} · {c.lowPeriod || na}
                              </small>
                              <small>
                                Δ {word("cash")} ·{" "}
                                {dollars(end?.end == null ? null : end.end - base.rows[i].end!)}
                              </small>
                              <small>
                                Δ {word("profit")} · {dollars(end ? effects(book, x[0], end.to) : null)}
                              </small>
                              <small>
                                Δ {word("debt")} · {dollars(end?.debt ?? null)}
                              </small>
                              <small>→ {end?.to || na}</small>
                            </button>
                          );
                        })}
                      </div>
                      <section>
                        <h3>
                          {word("assumptions")} · {plans.find((x) => x[0] === plan)?.[l + 1]}
                        </h3>
                        {rows("scenario")
                          .filter((r) => r.plan === plan)
                          .map((r) => (
                            <div className="entry" key={r.id}>
                              <span>
                                <b>{choices(r.kind)}</b> · {r.date} · {r.memo}
                                <small>
                                  {r.target
                                    ? r.target +
                                      " · " +
                                      (ref(r.target).settle || ref(r.target).due || ref(r.target).date) +
                                      " → " +
                                      r.date
                                    : dollars(money(r.amount))}{" "}
                                  · {word(r.kind + "Hint")}
                                </small>
                                {r.kind === "sale" && (
                                  <small>
                                    {dollars(money(r.costDelta))} · {r.collect}
                                  </small>
                                )}
                                {r.kind === "credit" && (
                                  <small>
                                    {word("requested_approved_assumed")} · {dollars(money(r.asked))} /{" "}
                                    {dollars(money(r.approved))} /{" "}
                                    {dollars(money(r.approved)! - money(r.amount)!)} ·{" "}
                                    {r.repay
                                      ? r.repay + " + " + dollars(money(r.interest))
                                      : word("before_interest_and")}
                                  </small>
                                )}
                              </span>
                              {modify(r)}
                            </div>
                          ))}
                        {add("scenario")}
                      </section>
                    </>
                  ) : (
                    <>
                      <div className="kpis">
                        {metric(
                          word("peak_funding_gap"),
                          dollars(weekly.gap),
                          weekly.skipped
                            ? word("partial")
                            : word("floor") + " · " + dollars(weekly.threshold),
                        )}
                        {metric(
                          word("runway"),
                          runway == null
                            ? covered
                              ? p.resolution === "week"
                                ? "≥ " + covered + word("weeks")
                                : "≥ " + covered * 7 + word("days")
                              : na
                            : format(
                                p.resolution === "week" ? runway / 7 : runway,
                                p.resolution === "week" ? word("weeks") : word("days"),
                              ),
                          negative || word("horizon"),
                        )}
                        {metric(
                          label("op"),
                          cell("op", results?.op ?? null),
                          last?.to || word("enter_a_financial"),
                        )}
                        {metric(
                          label("bfr"),
                          dollars(results?.bfr ?? null),
                          last ? last.to + " · " + last.source : word("enter_a_financial"),
                        )}
                      </div>
                    </>
                  )}
                  <div className={scenario ? "" : "board"}>
                    <section className="graph">
                      <header>
                        <div>
                          <small>
                            {word("projection")} · {currency}
                          </small>
                          <h3>
                            {word("trough")} · {dollars(view.min)}
                          </h3>
                        </div>
                        <div className="tools">
                          <button
                            aria-pressed={!month}
                            onClick={() => {
                              months(false);
                              pin("");
                            }}
                          >
                            {word("13_weeks")}
                          </button>
                          <button
                            aria-pressed={month}
                            onClick={() => {
                              months(true);
                              pin("");
                            }}
                          >
                            {word("12_months")}
                          </button>
                        </div>
                      </header>
                      <small>
                        {view.lowPeriod || na} · {word("first_negative_period")} ·{" "}
                        {view.negative || (view.min == null ? na : word("none"))}
                      </small>
                      <Curve
                        axis={(n) => dollars(n)}
                        a={scenario ? base.rows.map((r) => r.end) : []}
                        b={view.rows.map((r) => r.end)}
                        floor={view.threshold}
                        title={word(scenario ? "cash_dashed_base" : "baseline")}
                      />
                      <div className="coverage">
                        <b>
                          {covered} / 13 {word("weeks")}
                        </b>
                        <progress value={covered} max={13} aria-label={word("coverage")} />
                      </div>
                      <small>
                        {p.resolution === "week"
                          ? word("weekly_flows_the")
                          : word("endofday_minimum_intraday")}{" "}
                        {word("balances_are_unknown")}
                      </small>
                      {view.skipped > 0 && (
                        <p className="info">
                          {word("undated_or_incomplete")} · {view.skipped}
                        </p>
                      )}
                    </section>
                    {!scenario && (
                      <section className="queue">
                        <small>
                          {word("asof")} {ageDate}
                        </small>
                        <h3>{word("priorities")}</h3>
                        {weekly.gap == null ? (
                          link(p, word("missing"), word("checkPlan"))
                        ) : weekly.gap > 0 ? (
                          <button
                            className="task risk"
                            onClick={() => {
                              move(3);
                              choose("mid");
                            }}
                          >
                            <span>
                              <b>
                                {word("stress")} · {weekly.stress}
                              </b>
                              <small>
                                {word("try")} · {dollars(weekly.gap)}
                              </small>
                            </span>
                            →
                          </button>
                        ) : null}
                        {dip && dip.end != null && p.resolution === "week" && (
                          <small className="bridge">
                            {word("cash")} · {dollars(dip.before)} + {dollars(dip.incoming)} −{" "}
                            {dollars(dip.outgoing)} = <b>{dollars(dip.end)}</b> ·{" "}
                            {dip.tx.map((x) => x.id).join(" / ")}
                          </small>
                        )}
                        {pending
                          .slice(0, 1)
                          .map((r) =>
                            link(
                              r,
                              (r.due && r.due < ageDate ? word("overdue") + " · " : "") +
                                (r.direction === "in" ? word("pay") : word("collect")) +
                                " · " +
                                (r.invoice || r.id),
                              (r.due || na) + " · " + dollars(fulfil(r).balance),
                            ),
                          )}
                        {flags
                          .slice(0, 1)
                          .map((r) =>
                            link(
                              r,
                              word("stock") + " · " + r.sku,
                              format(fulfil(r).reorder, " " + r.unit) + " · " + word("gross"),
                            ),
                          )}
                        {follow
                          .slice(0, 1)
                          .map((r) => link(r, r.action + " · " + r.name, r.owner + " · " + r.follow))}
                        {!last && add("period")}
                        {covered < 13 && link(p, word("coverage"), word("checkPlan"))}
                        {go(4)}
                      </section>
                    )}
                  </div>
                  <section>
                    <header>
                      <h3>
                        {word("ledger")} · {currency}
                      </h3>
                      <div className="tools">
                        {!scenario && add("flow")}
                        {go(2)}
                      </div>
                    </header>
                    <small>
                      {word("trace")} · {word("close_opening_receipts")} · {dollars(money(p.opening))}
                    </small>
                    <div className="scroll" tabIndex={0}>
                      <table data-mobile-scroll="">
                        <thead>
                          <tr>
                            {[
                              word("start"),
                              word("receipts"),
                              word("payments"),
                              word("base"),
                              ...(scenario
                                ? [word("scenario"), "Δ " + word("cash"), "Δ " + word("debt")]
                                : []),
                            ].map((k) => (
                              <th key={k}>{k}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {view.rows.map((r, i) => (
                            <tr key={i} data-deficit={r.end != null && r.end < 0}>
                              <th scope="row">
                                {r.tx.length ? (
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
                                )}
                              </th>
                              {[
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
                              ].map((v, j) => (
                                <td key={j}>{format(v == null ? null : v / 100)}</td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <details
                      id="pme-source"
                      open={!!focus}
                      onToggle={(e) => {
                        if (!e.currentTarget.open) pin("");
                      }}
                    >
                      <summary>
                        {word("schedule_and_linked")} · {focus || word("all")}
                      </summary>
                      {(view.rows.find((r) => r.from === focus)?.tx ?? view.flows).map((x, i) => (
                        <div className="entry" key={i}>
                          <span>
                            {x.date} · {x.id} · {dollars(x.amount)}
                            <small>
                              {ref(x.id).memo || ref(x.id).invoice} ·{" "}
                              {ref(x.id).status === "confirmed"
                                ? word("confirmed")
                                : ref(x.id).type === "flow" && !ref(x.id).status
                                  ? na
                                  : word("forecast")}
                            </small>
                          </span>
                          {modify(ref(x.id))}
                        </div>
                      ))}
                    </details>
                  </section>
                  {!scenario && (
                    <section>
                      <header>
                        <h3>{word("financial_statements_and")}</h3>
                        <div className="tools">
                          {add("period")}
                          {go(1)}
                        </div>
                      </header>
                      {periods.map((r) => (
                        <div key={r.id} className="entry">
                          <span>
                            {r.from} → {r.to} · {r.source} · {r.status ? word(r.status) : na}
                            <small>
                              {r.assets && r.liabilities && r.equity
                                ? word("balanced_statement")
                                : word("balance_not_verifiable")}
                            </small>
                          </span>
                          {modify(r)}
                        </div>
                      ))}
                      {results ? (
                        <>
                          <p>
                            {word("prior")} · {word("na_for_missing")}
                          </p>
                          {asTable([currency, last.id, matching ? prior.id : na], stats(last))}
                          {asTable(
                            [word("ratio"), last.id, matching ? prior.id : na, word("formula")],
                            Object.entries(results).map(([k, v]) => [
                              label(k),
                              cell(k, v),
                              cell(k, priorMetrics?.[k as keyof typeof results] ?? null),
                              tr(formulas[k]),
                            ]),
                          )}
                        </>
                      ) : (
                        <p>{word("enter_a_financial")}</p>
                      )}
                    </section>
                  )}
                </>
              )}
              {tab === 1 && (
                <section>
                  <h2>{tr(tabs[1])}</h2>
                  <h3>
                    {p.naics} · {names[p.naics]?.[l] || na}
                  </h3>
                  <p>{word("ised_fiscal_incorporated")}</p>
                  <div className="context">
                    {last?.from || na} → {last?.to || na} · {dollars(rev)} · {p.legal || na} ·{" "}
                    {national ? "CA" : p.province || na}
                  </div>
                  <p>{word("public_extract_dated")}</p>
                  {comparable && results && benchmarks ? (
                    <>
                      <h3>
                        {benchmarks.zone} · {last.id}
                      </h3>
                      {(["current", "gross"] as const).map((k) => (
                        <article key={k}>
                          <b>{label(k)}</b>
                          <strong>
                            {format(results[k], k === "current" ? " ×" : " %")} /{" "}
                            {format(benchmarks[k], k === "current" ? " ×" : " %")}
                          </strong>
                          {results[k] != null && results[k] >= 0 && benchmarks[k] >= 0 && (
                            <div className="compare">
                              <progress
                                aria-label={word("company")}
                                value={Math.abs(results[k])}
                                max={Math.max(Math.abs(results[k]), Math.abs(benchmarks[k]), 1)}
                              />
                              <progress
                                aria-label={word("cohort")}
                                value={Math.abs(benchmarks[k])}
                                max={Math.max(Math.abs(results[k]), Math.abs(benchmarks[k]), 1)}
                              />
                            </div>
                          )}
                          <small>
                            {word("business_group_gap")} ·{" "}
                            {format(
                              results[k] == null ? null : results[k]! - benchmarks[k],
                              k === "current" ? " ×" : word("pp"),
                            )}
                          </small>
                        </article>
                      ))}
                    </>
                  ) : (
                    <p>{word("incompatible_or_missing")}</p>
                  )}
                  {comparable &&
                    names[p.naics] &&
                    action(national ? p.province : word("compare_explicitly_with"), () => widen(!national))}
                  {go(3)}
                  <p>
                    <a
                      href="https://open.canada.ca/data/en/dataset/3f9e1080-4a08-4c0f-ace7-1b94a1afd61d"
                      rel="noreferrer"
                      target="_blank"
                    >
                      {word("ised_source_open")} ↗
                    </a>
                  </p>
                </section>
              )}
              {tab === 2 && (
                <section>
                  <h2>{tr(tabs[tab])}</h2>
                  <p>
                    {word("peak_need_base")} · {dollars(base.gap)} / {dollars(cash(book, plan, month).gap)} ·{" "}
                    {plans.find((x) => x[0] === plan)?.[l + 1]}
                  </p>
                  <p>{word("july_directory_check")}</p>
                  <small>{word("record")} · 2026-12-25</small>
                  <div className="tools">
                    <label>
                      {word("need")}
                      <select value={need || p.goal || "all"} onChange={(e) => filter(e.target.value)}>
                        <option value="all">{word("all_label")}</option>
                        {options(fields(forms, "profile")[5][3]).map((x) => (
                          <option key={x[0]} value={x[0]}>
                            {x[l + 1]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {word("support")}
                      <select value={category} onChange={(e) => categorySet(e.target.value)}>
                        <option value="">{word("all_label")}</option>
                        {["loan", "wage", "support", "grant", "tax"].map((x, i) => (
                          <option key={x} value={x}>
                            {t(["Prêt", "Salaire", "Expansion", "Subvention", "Crédit fiscal"][i], x)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {data.programs
                    .filter(
                      (x) =>
                        (!category || x.kind === category) &&
                        ((need || p.goal || "all") === "all" || x.purpose.includes(need || p.goal)),
                    )
                    .map((x) => (
                      <article key={x.id}>
                        <small>
                          {x.owner[l]} · {x.region} ·{" "}
                          {x.region !== "CA" && p.province && p.province !== x.region
                            ? word("outside_province")
                            : word("unverified")}
                        </small>
                        <h3>{x.name[l]}</h3>
                        <p>{x.summary[l]}</p>
                        <small>{word("checks")}</small>
                        <a rel="noreferrer" target="_blank" href={x.url[l]}>
                          {word("check_official_page")} {x.url[0] === x.url[1] ? "(FR)" : ""} ↗
                        </a>
                      </article>
                    ))}
                  <p>{word("if_no_option")}</p>
                  <a
                    rel="noreferrer"
                    target="_blank"
                    href="https://open.canada.ca/data/en/dataset/4e75337e-70d0-4ed7-92d1-3b85192ec6b1"
                  >
                    Business Benefits Finder · OGL ↗
                  </a>
                  {go(3)}
                </section>
              )}
              {tab === 4 && (
                <>
                  <section>
                    <header>
                      <h2>{tr(tabs[4])}</h2>
                      <div className="tools">
                        {add("partner")}
                        {add("order")}
                      </div>
                    </header>
                    <p>{word("private_identities_independent")}</p>
                    <h3>
                      {word("ageing")} · {ageDate} · {currency}
                    </h3>
                    {asTable(
                      [currency, word("collect"), word("pay")],
                      [word("current"), "1–30", "31–60", "61+", word("missingCount")].map((k, i) => [
                        k,
                        ...books.map((b) =>
                          i === 4 ? String(b.unknown) : format(b.sums == null ? null : b.sums[i] / 100),
                        ),
                      ]),
                    )}
                    <small>{word("ageNote")}</small>
                    {!contacts.length && <p>{word("partnerHelp")}</p>}
                    <div className="grid">
                      {contacts.map((x) => (
                        <article key={x.id}>
                          <small>{x.roles.split(",").map(label).join(" · ")}</small>
                          <h3>{x.name}</h3>
                          <p>
                            {x.need} {x.dated} {x.source}
                          </p>
                          <p>
                            {x.action} {x.owner} {x.follow}{" "}
                            {x.state &&
                              options(fields(forms, "partner").at(-1)![3])
                                .find((i) => i[0] === x.state)
                                ?.[1 + l].replaceAll("_", " ")}
                          </p>
                          <div className="tools">
                            {modify(x)}
                            {action(
                              word("orders") + " · " + orders.filter((r) => r.partner === x.id).length,
                              () => pin(x.id),
                            )}
                          </div>
                        </article>
                      ))}
                    </div>
                  </section>
                  {focus && action(word("all"), () => pin(""))}
                  {orders
                    .filter((r) => !focus || r.partner === focus)
                    .map((r) => {
                      const q = fulfil(r),
                        late = r.expected && r.expected < ageDate && q.left != null && q.left > 0;
                      return (
                        <section key={r.id}>
                          <header>
                            <h3>
                              {book.rows.find((x) => x.id === r.partner)?.name} · {r.sku} ·{" "}
                              {r.invoice || r.id}
                            </h3>
                            {modify(r)}
                          </header>
                          <small>
                            {r.date} → {r.expected || na} ·{" "}
                            {late
                              ? word("overdue")
                              : q.left === 0
                                ? word("complete")
                                : word("track_delivery")}
                          </small>
                          <div className="grid">
                            {metric(
                              word("accepted_ordered"),
                              format(q.accepted) + " / " + r.quantity + " " + r.unit,
                              word("remaining") + " " + format(q.left),
                            )}
                            {metric(
                              word("to_ship"),
                              format(q.later),
                              word("missing_rejected") + " " + format(q.short) + " / " + (r.rejected || na),
                            )}
                            {metric(
                              r.direction === "in" ? word("payable") : word("receivable"),
                              dollars(q.balance),
                              dollars(money(r.amount)) +
                                " − " +
                                dollars(money(r.paid)) +
                                " · " +
                                (r.due || na) +
                                (r.settle ? " → " + r.settle : ""),
                            )}
                            {r.direction === "in" &&
                              metric(
                                word("potential_gross_need"),
                                format(q.reorder, " " + r.unit),
                                word(q.reorder == null ? "stockNeeded" : "demand_lead_time"),
                              )}
                          </div>
                          {go(3)}
                        </section>
                      );
                    })}
                  {go(0)}
                </>
              )}
            </>
          )}
        </>
      )}
      <footer>{word("exploration_only_no")}</footer>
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
      <div className="scale">{axis(top)}</div>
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
      <div className="scale">{axis(low)}</div>
      <div className="ticks">
        {[1, Math.ceil(b.length / 2), b.length].map((n) => (
          <span key={n}>{n}</span>
        ))}
      </div>
      <figcaption>{title}</figcaption>
    </figure>
  );
}
