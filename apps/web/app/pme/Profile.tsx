/** @jsxRuntime classic */
/** @jsx ui.node */
/** @jsxFrag Part */
import * as ui from "./elements";
import {
  caption,
  paragraph,
  bold,
  inline,
  block,
  fieldLabel,
  heading,
  subtitle,
  tickBox,
  flexRow,
  cvCard,
} from "./elements";
const Part = ui.Fragment;
import { useState, type ReactNode } from "react";
import { calendar } from "./direction";
import {
  actions,
  candidates,
  validItems,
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
  cv: Draft;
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
export function Profile({ cv, p, b, owner, fr, tr, save, back, edit, slot, open }: Props) {
  const [editing, setEditing] = useState(false),
    [consent, setConsent] = useState(false);
  const [draft, stage] = useState<Draft | null>(null),
    [problem, setProblem] = useState("");
  const t = tr;
  const { exact, due } = calendar(p.date, fr);
  const eligible = b.demo && owner.id === "S" && owner.alias === "Sam";
  const who = owner.id + " · " + owner.alias;
  const records = owner.cv ?? [];
  const labels = skillsOf(owner);
  const hours = (n: number | null) =>
    n === null ? t("~0" /* uiNA */) : (n / 100).toLocaleString(fr ? "fr-CA" : "en-CA") + " h";
  const { free, reserved, conflict } = capacity(owner, slot, p.jobs);
  const live = p.jobs.filter(
    (j) => !["done", "cancelled"].includes(j.status) && (!j.person || j.person === owner.id),
  );
  const assigned = live.filter((j) => held(j) && j.person === owner.id);
  const risks = assigned.filter((j) => !!issue(p, j));
  const reason: Record<string, string> = {
    identity: t("~129" /* uiUncertainProfileCheckThePerson */),
    empty: t("~130" /* uiNoExplicitTaskRecognisedA */),
    approval: t("~131" /* uiBothConfirmationsAreRequiredFor */),
    replace: t("~132" /* uiConfirmReplacementOfTheSelected */),
  };
  function error(e: unknown) {
    const code = e instanceof Error ? e.message : "invalid";
    setProblem(Object.hasOwn(reason, code) ? code : "invalid");
    ui.reveal("cv-error");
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
      if (!owner.consent || cv.id !== owner.id) throw Error("identity");
      validItems(cv.items, p.date);
      stage(cv);
      ui.reveal("cv-review");
    } catch (e) {
      error(e);
    }
  }
  function erase(r?: RecordCV) {
    if (!confirm(t("~133" /* uiEraseSelectedEvidenceAndCv */))) return;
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
            {tr("cv_" + i.code)}
            {i.months !== null && " · " + i.months + t("~134" /* uiMonthsReported */)}
            {i.from && " · " + i.from + " → " + i.to}
            {!i.from && i.months === null && " · " + t("~135" /* uiDateUnspecified */)}
          </li>
        ))}
      </ul>
    );
  }
  function targets(skill: string) {
    const ids = live.filter((j) => j.must.includes(skill) || j.nice.includes(skill)).map((j) => tr(j.title));
    return caption(
      ids.length
        ? t("~136" /* uiRelatedNeed */) + " · " + ids.join(", ")
        : t("~137" /* uiNoExplicitLinkToOpen */),
    );
  }
  if (editing)
    return (
      <div className="cv-profile">
        <button onClick={() => setEditing(false)}>{t("~138" /* uiSummary */)}</button>
        {edit}
      </div>
    );
  return (
    <div className="cv-profile" id="cv-profile" tabIndex={-1}>
      <div className="cv-top">
        <span className="ex-avatar" aria-hidden="true">{owner.alias[0]}</span>
        {block(
          caption(t("~139" /* uiFictionalProfile */), " · ", t("profitWeeks"), " ", exact(slot)),
          heading(owner.alias),
          paragraph(owner.role || t("~140" /* uiRoleUnspecified */)),
        )}
        <button data-do="schedule" onClick={() => {
          reset();
          setEditing(true);
        }}>
          {t("~144" /* uiDetailsHoursAndConsent */)}
        </button>
      </div>
      {flexRow(
        <button data-do="close" onClick={back}>
          {t("~142" /* uiWorkPlan */)}
        </button>,
        <button
          className="primary"
          data-do="read-cv"
          onClick={() => document.getElementById("cv-import")?.focus()}
        >
          {t("~143" /* uiReviewACv */)}
        </button>,
      )}
      {p.audit.length === 400 && (
        <p className="cv-notice" role="status">
          {t("~145" /* uiHistoryIsFullYouCan */)}
        </p>
      )}
      {assigned.length > 0 && (
        <p className="cv-notice" role="status">
          {t("~146" /* uiBookingsRetained */)} · {assigned.map((j) => tr(j.title)).join(", ")}.{" "}
          {risks.length > 0 && (
            <b data-cv="warning">
              {t("~147" /* uiReviewRequired */)} ·{" "}
              {risks.map((j) => tr(j.title) + " — " + tr(issue(p, j))).join(", ")}.{" "}
            </b>
          )}
          {t("~148" /* uiNoAutomaticReassignment */)}
        </p>
      )}
      <div className="cv-grid">
        {cvCard(
          subtitle(t("~149" /* uiConfirmedSkills */)),
          caption(
            t("~150" /* uiSeparateManualDeclarations */),
            " ·",
            " ",
            !owner.skills.length && t("~151" /* uiUnconfirmed */),
          ),
          owner.skills.map((s) => <b className="cv-skill" key={s}>{tr(s)}</b>),
          records.length === 0 && paragraph(t("~152" /* uiNoCvEvidenceRetainedUndocumented */)),
          records.map((r) => (
            <div key={r.skill} className="cv-record" data-cv-skill={r.skill}>
              {bold(tr(r.skill))}
              {caption(t("~153" /* uiCvClaimEmployeeAndManager */), " · ", exact(r.on))}
              {lines(r.items)}
              {targets(r.skill)}
              <button data-erase={r.skill} onClick={() => erase(r)}>
                {t("~154" /* uiRemoveThisCvConfirmation */)}
              </button>
            </div>
          )),
          !!records.length && (
            <Part>
              {paragraph(t("~155" /* uiSelfReportedEvidenceNotExternally */))}
              <button data-do="erase-cv" onClick={() => erase()}>
                {t("~156" /* uiEraseAllCvEvidence */)}
              </button>
            </Part>
          ),
        )}
        {cvCard(
          subtitle(t("~141" /* uiLeftThisWeek */)),
          <strong data-cv="free">{conflict ? tr("hours") : hours(free)}</strong>,
          free !== null && !conflict && free + reserved > 0 && (
            <progress aria-hidden="true" max={free + reserved} value={reserved} />
          ),
          caption(hours(reserved), " ", t("~104" /* uiReserved */)),
          paragraph(t("profitWeeks"), " ", exact(slot)),
          caption(t("~22" /* uiOptInDeclarationsNoRanking */)),
        )}
        {cvCard(
          subtitle(t("~157" /* uiTasksToReview */)),
          caption(t("~158" /* uiBasedOnConfirmedSkillsAnd */)),
          live.length === 0 && paragraph(t("~159" /* uiNoOpenTask */)),
          live.map((j) => {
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
                    : t("~160" /* uiMayBeProposed */);
            return (
              <button key={j.id} className="cv-mission" data-cv-job={j.id} onClick={() => open(j.id)}>
                {bold(tr(j.title), " ↗")}
                {caption(due(j.end), " · ", hours(j.effort), " · ", note)}
                {required.length > 0 &&
                  inline(t("~161" /* uiConfirmed */), " · ", required.map(tr).join(", "))}
                {missing.length > 0 &&
                  inline(t("~151" /* uiUnconfirmed */), " · ", missing.map(tr).join(", "))}
                {j.status === "proposal" &&
                  caption(t("~162" /* uiAvailableInWindow */), " · ", hours(m.free))}
              </button>
            );
          }),
        )}
      </div>
      <section className="cv-card" id="cv-import" tabIndex={-1}>
        {subtitle(t("~163" /* uiReviewAFictionalCv */), " · ", who)}
        {paragraph(t("~164" /* uiBuiltInSampleOnlyOn */))}
        {problem && (
          <p role="alert" id="cv-error" className="cv-notice" tabIndex={-1}>
            {reason[problem] || t("~165" /* uiRejectedPlanUnchanged */)}
          </p>
        )}
        {!draft ? (
          eligible && (
            <Part>
              {tickBox(
                <input
                  type="checkbox"
                  data-cv="consent"
                  checked={consent}
                  onChange={(e) => (e.target.checked ? setConsent(true) : reset())}
                />,
                t("~166" /* uiSimulatedPermissionToReviewThis */),
                " ",
                who,
              )}
              {consent && (
                <div className="cv-import">
                  <button className="primary" data-do="sample" onClick={preview}>
                    {t("~167" /* uiTrySamSSampleCv */)}
                  </button>
                  <button data-do="cancel-cv" onClick={reset}>
                    {t("~168" /* uiCancelReading */)}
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
            {caption(t("~169" /* uiLocalPreviewNoChangesYet */))}
            {subtitle(t("~170" /* uiClaimsToConfirm */), " · ", who)}
            {paragraph(t("~171" /* uiStandardisedExcerptsNoCredentialsWere */))}
            {candidates(draft).map((skill) => (
              <fieldset key={skill} data-proposed={skill}>
                <legend>{tr(skill)}</legend>
                {lines(draft.items.filter((i) => actions[i.code] === skill))}
                {targets(skill)}
                {tickBox(
                  <input name="employee" type="checkbox" value={skill} />,
                  t("~172" /* uiEmployeeConfirms */),
                  " · ",
                  tr(skill),
                )}
                {tickBox(
                  <input name="lead" type="checkbox" value={skill} />,
                  t("~173" /* uiManagerConfirms */),
                  " · ",
                  tr(skill),
                )}
              </fieldset>
            ))}
            {records.some((r) => candidates(draft).some((k) => k === r.skill)) &&
              tickBox(
                <input type="checkbox" name="replace" />,
                t("~174" /* uiReplacePreviousEvidenceOnlyFor */),
              )}
            {fieldLabel(
              t("~175" /* uiRetypeTargetProfileId */),
              " · ",
              owner.id,
              <input name="id" required maxLength={20} autoComplete="off" spellCheck={false} />,
            )}
            {tickBox(
              <input type="checkbox" name="linked" required />,
              t("~176" /* uiICheckedTheDocumentFictional */),
              " ",
              who,
            )}
            {flexRow(
              <button className="primary" data-do="accept-cv">
                {t("~177" /* uiSaveConfirmations */)}
              </button>,
              <button type="button" data-do="cancel-cv" onClick={reset}>
                {t("~178" /* uiCancelAndClear */)}
              </button>,
            )}
          </form>
        )}
        {caption(t("~179" /* uiThePlanKeepsOnlyApprovals */))}
      </section>
    </div>
  );
}
