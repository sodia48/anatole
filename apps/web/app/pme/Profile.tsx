/** @jsxRuntime classic */
/** @jsx ui.node */
/** @jsxFrag Part */
import * as ui from "./elements";
const Part = ui.Fragment;
import { useState, type ReactNode } from "react";
import {
  actions,
  candidates,
  exampleText,
  extract,
  type Evidence,
  type Draft,
  type RecordCV,
} from "./evidence";
import {
  capacity,
  eraseEvidence,
  held,
  issue,
  match,
  saveEvidence,
  skillsOf,
  type Person,
  type Plan,
} from "./engine";
import type { Book } from "./model";

type Props = {
  p: Plan;
  b: Book;
  owner: Person;
  fr: boolean;
  tr: (s: string) => string;
  save: (p: Plan) => void;
  back: () => void;
  edit: ReactNode;
  slot: string;
  open: (id: string) => void;
};
export function Profile({ p, b, owner, fr, tr, save, back, edit, slot, open }: Props) {
  const [editing, setEditing] = useState(false),
    [consent, setConsent] = useState(false);
  const [draft, stage] = useState<Draft | null>(null),
    [problem, setProblem] = useState("");
  const t = tr;
  const eligible = b.demo && owner.id === "S" && owner.alias === "Sam";
  const who = owner.id + " · " + owner.alias;
  const records = owner.cv ?? [];
  const labels = skillsOf(owner);
  const hours = (n: number | null) =>
    n === null ? t("uiNA") : (n / 100).toLocaleString(fr ? "fr-CA" : "en-CA") + " h";
  const { free, reserved, conflict } = capacity(owner, slot, p.jobs);
  const live = p.jobs.filter(
    (j) => !["done", "cancelled"].includes(j.status) && (!j.person || j.person === owner.id),
  );
  const assigned = live.filter((j) => held(j) && j.person === owner.id);
  const risks = assigned.filter((j) => !!issue(p, j));
  const reason: Record<string, string> = {
    identity: t("uiUncertainProfileCheckThePerson"),
    empty: t("uiNoExplicitTaskRecognisedA"),
    approval: t("uiBothConfirmationsAreRequiredFor"),
    replace: t("uiConfirmReplacementOfTheSelected"),
  };
  function error(e: unknown) {
    const code = e instanceof Error ? e.message : "invalid";
    setProblem(Object.hasOwn(reason, code) ? code : "invalid");
    requestAnimationFrame(() => document.getElementById("cv-error")?.focus());
  }
  function reset() {
    stage(null);
    setProblem("");
    setConsent(false);
  }
  function preview() {
    if (!consent || !eligible) return;
    try {
      setProblem("");
      stage(extract(exampleText("S", "Sam", fr), owner, p.date));
      requestAnimationFrame(() => document.getElementById("cv-review")?.focus());
    } catch (e) {
      error(e);
    }
  }
  function erase(r?: RecordCV) {
    if (!confirm(t("uiEraseSelectedEvidenceAndCv"))) return;
    try {
      save(eraseEvidence(p, b, owner, r?.skill));
    } catch (e) {
      error(e);
    }
  }
  function lines(items: Evidence[]) {
    return (
      <ul>
        {items.map((i, n) => (
          <li key={n}>
            {actions[i.code][fr ? 1 : 2]}
            {i.months !== null && " · " + i.months + t("uiMonthsReported")}
            {i.from && " · " + i.from + " → " + i.to}
            {!i.from && i.months === null && " · " + t("uiDateUnspecified")}
          </li>
        ))}
      </ul>
    );
  }
  function targets(skill: string) {
    const ids = live.filter((j) => j.must.includes(skill) || j.nice.includes(skill)).map((j) => j.id);
    return (
      <small>{ids.length ? t("uiRelatedNeed") + " · " + ids.join(", ") : t("uiNoExplicitLinkToOpen")}</small>
    );
  }
  if (editing)
    return (
      <div className="cv-profile">
        <button onClick={() => setEditing(false)}>{t("uiSummary")}</button>
        {edit}
      </div>
    );
  return (
    <div className="cv-profile" id="cv-profile" tabIndex={-1}>
      <div className="cv-top">
        <div>
          <small>
            {t("uiFictionalProfile")} · {owner.id} · {slot}
          </small>
          <h3>{owner.alias}</h3>
          <p>{owner.role || t("uiRoleUnspecified")}</p>
        </div>
        <div>
          <small>{t("uiLeftThisWeek")}</small>
          <strong data-cv="free">{conflict ? tr("hours") : hours(free)}</strong>
          <small>
            {hours(reserved)} {t("uiReserved")}
          </small>
        </div>
      </div>
      <div className="ex-flex">
        <button data-do="close" onClick={back}>
          {t("uiWorkPlan")}
        </button>
        <button
          className="primary"
          data-do="read-cv"
          onClick={() => document.getElementById("cv-import")?.focus()}
        >
          {t("uiReviewACv")}
        </button>
        <button
          data-do="schedule"
          onClick={() => {
            reset();
            setEditing(true);
          }}
        >
          {t("uiDetailsHoursAndConsent")}
        </button>
      </div>
      {p.audit.length === 400 && (
        <p className="cv-notice" role="status">
          {t("uiHistoryIsFullYouCan")}
        </p>
      )}
      {assigned.length > 0 && (
        <p className="cv-notice" role="status">
          {t("uiBookingsRetained")} · {assigned.map((j) => j.id).join(", ")}.{" "}
          {risks.length > 0 && (
            <b data-cv="warning">
              {t("uiReviewRequired")} · {risks.map((j) => j.id + " — " + tr(issue(p, j))).join(", ")}.{" "}
            </b>
          )}
          {t("uiNoAutomaticReassignment")}
        </p>
      )}
      <div className="cv-grid">
        <section className="cv-card">
          <h4>{t("uiConfirmedSkills")}</h4>
          <small>
            {t("uiSeparateManualDeclarations")} · {owner.skills.map(tr).join(" · ") || t("uiUnconfirmed")}
          </small>
          {records.length === 0 && <p>{t("uiNoCvEvidenceRetainedUndocumented")}</p>}
          {records.map((r) => (
            <div key={r.skill} className="cv-record" data-cv-skill={r.skill}>
              <b>{tr(r.skill)}</b>
              <small>
                {t("uiCvClaimEmployeeAndManager")} · {r.on}
              </small>
              {lines(r.items)}
              {targets(r.skill)}
              <button data-erase={r.skill} onClick={() => erase(r)}>
                {t("uiRemoveThisCvConfirmation")}
              </button>
            </div>
          ))}
          {!!records.length && (
            <Part>
              <p>{t("uiSelfReportedEvidenceNotExternally")}</p>
              <button data-do="erase-cv" onClick={() => erase()}>
                {t("uiEraseAllCvEvidence")}
              </button>
            </Part>
          )}
        </section>
        <section className="cv-card">
          <h4>{t("uiTasksToReview")}</h4>
          <small>{t("uiBasedOnConfirmedSkillsAnd")}</small>
          {live.length === 0 && <p>{t("uiNoOpenTask")}</p>}
          {live.map((j) => {
            const m = match(p, j, owner);
            const required = j.must.filter((k) => labels.includes(k));
            const missing = j.must.filter((k) => !labels.includes(k));
            const out = j.end > p.goals.find((x) => x.id === j.goal)!.horizon;
            const note =
              j.status !== "proposal"
                ? tr(j.status)
                : out
                  ? tr("outside")
                  : m.reason
                    ? tr(m.reason)
                    : t("uiMayBeProposed");
            return (
              <button key={j.id} className="cv-mission" data-cv-job={j.id} onClick={() => open(j.id)}>
                <b>
                  {j.id} · {tr(j.title)} ↗
                </b>
                <small>
                  {j.start} · {hours(j.effort)} · {note}
                </small>
                {required.length > 0 && (
                  <span>
                    {t("uiConfirmed")} · {required.map(tr).join(", ")}
                  </span>
                )}
                {missing.length > 0 && (
                  <span>
                    {t("uiUnconfirmed")} · {missing.map(tr).join(", ")}
                  </span>
                )}
                {j.status === "proposal" && (
                  <small>
                    {t("uiAvailableInWindow")} · {hours(m.free)}
                  </small>
                )}
              </button>
            );
          })}
        </section>
      </div>
      <section className="cv-card" id="cv-import" tabIndex={-1}>
        <h4>
          {t("uiReviewAFictionalCv")} · {who}
        </h4>
        <p>{t("uiBuiltInSampleOnlyOn")}</p>
        {problem && (
          <p role="alert" id="cv-error" className="cv-notice" tabIndex={-1}>
            {reason[problem] || t("uiRejectedPlanUnchanged")}
          </p>
        )}
        {!draft ? (
          eligible && (
            <Part>
              <label className="tick">
                <input
                  type="checkbox"
                  data-cv="consent"
                  checked={consent}
                  onChange={(e) => (e.target.checked ? setConsent(true) : reset())}
                />
                {t("uiSimulatedPermissionToReviewThis")} {who}
              </label>
              {consent && (
                <div className="cv-import">
                  <button className="primary" data-do="sample" onClick={preview}>
                    {t("uiTrySamSSampleCv")}
                  </button>
                  <button data-do="cancel-cv" onClick={reset}>
                    {t("uiCancelReading")}
                  </button>
                </div>
              )}
            </Part>
          )
        ) : (
          <form
            id="cv-review"
            tabIndex={-1}
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              try {
                const next = saveEvidence(p, b, owner, draft, {
                  id: String(f.get("id")).trim(),
                  linked: f.has("linked"),
                  employee: f.getAll("employee").map(String),
                  lead: f.getAll("lead").map(String),
                  replace: f.has("replace"),
                });
                reset();
                save(next);
              } catch (e) {
                error(e);
              }
            }}
          >
            <small>{t("uiLocalPreviewNoChangesYet")}</small>
            <h4>
              {t("uiClaimsToConfirm")} · {who}
            </h4>
            <p>{t("uiStandardisedExcerptsNoCredentialsWere")}</p>
            {candidates(draft).map((skill) => (
              <fieldset key={skill} data-proposed={skill}>
                <legend>{tr(skill)}</legend>
                {lines(draft.items.filter((i) => actions[i.code][0] === skill))}
                {targets(skill)}
                <label className="tick">
                  <input name="employee" type="checkbox" value={skill} />
                  {t("uiEmployeeConfirms")} · {tr(skill)}
                </label>
                <label className="tick">
                  <input name="lead" type="checkbox" value={skill} />
                  {t("uiManagerConfirms")} · {tr(skill)}
                </label>
              </fieldset>
            ))}
            {records.some((r) => candidates(draft).some((k) => k === r.skill)) && (
              <label className="tick">
                <input type="checkbox" name="replace" />
                {t("uiReplacePreviousEvidenceOnlyFor")}
              </label>
            )}
            <label>
              {t("uiRetypeTargetProfileId")} · {owner.id}
              <input name="id" required maxLength={20} autoComplete="off" spellCheck={false} />
            </label>
            <label className="tick">
              <input type="checkbox" name="linked" required />
              {t("uiICheckedTheDocumentFictional")} {who}
            </label>
            <div className="ex-flex">
              <button className="primary" data-do="accept-cv">
                {t("uiSaveConfirmations")}
              </button>
              <button type="button" data-do="cancel-cv" onClick={reset}>
                {t("uiCancelAndClear")}
              </button>
            </div>
          </form>
        )}
        <small>{t("uiThePlanKeepsOnlyApprovals")}</small>
      </section>
    </div>
  );
}
