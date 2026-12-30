// Server-rendered controls and bilingual copy only. All financial inputs and
// results stay in the mounted client; there is no submit action or persistence.
import type { ReactNode } from "react";

const t = (fr: string, en: string) => <><span lang="fr">{fr}</span><span lang="en">{en}</span></>;
const value = (id: string) => <b data-out={id}>—</b>;
function ratio(id: string) {
  return <details className="rl-ratio">
    <summary>{value(id)} <small>{t("Valeur exacte", "Exact value")}</small></summary>
    {value(id+"Exact")}
  </details>;
}
function choice(name: string, text: ReactNode, id: string, checked = false) {
  return <label><input type="radio" name={name} value={id} defaultChecked={checked}/>{text}</label>;
}
function field(id: string, text: ReactNode, initial: number, min = -100, max = 1000) {
  return <label>{text}<input type="number" data-key={id} defaultValue={initial}
    min={min} max={max} step="any" autoComplete="off" required /></label>;
}
function options(id: string, text: ReactNode, items: (number|string)[]) {
  return <label>{text}<select data-key={id}>{items.map(v => <option key={v}>{v}</option>)}</select></label>;
}

export function RiskContent() {
  const curve = Array.from({ length: 161 }, (_, i) =>
    (i*3) + "," + (108 - 100*Math.exp(-(((i-80)/20)**2)/2)).toFixed(2)
  ).join(" ");
  return <>
    <summary>
      <span><strong>{t("Laboratoire de risque", "Risk lab")}</strong>
        <small>{t("Mon objectif · Roy · VaR · Chocs", "My target · Roy · VaR · Stress")}</small></span>
      <span className="rl-action">{t("Explorer", "Explore")}</span>
    </summary>
    <div className="rl-body">
      <details className="rl-boot" data-state="none">
        <summary>Bootstrap · {t("CSV indépendant", "Independent CSV")}
          <small>{t("Calcul local sans envoi ni sauvegarde. Fermer le volet efface le fichier sélectionné.", "Calculated here without uploading or saving. Closing the panel clears the file selection.")}</small>
        </summary>
        <p>{t("Série de rendements totaux quotidiens fournie par vous, non vérifiée et distincte de vos positions.", "Your own unverified daily total returns, separate from your positions.")}</p>
        <label>{t("Choisir un CSV (64 Kio max.)", "Choose CSV (64 KiB max.)")}
          <input type="file" accept=".csv" data-b="file" autoComplete="off" />
        </label>
        <small>{t("En-tête", "Header")} <code>date,return_pct</code> · <code>2025-07-03,1.00</code> = 1 %.
          {" "}{t("60 à 1 260 dates uniques croissantes, du lundi au vendredi, avant aujourd’hui à Toronto. Rendement supérieur à −100 %.", "60 to 1,260 unique ascending dates, Monday through Friday, before today in Toronto. Return above −100%.")}</small>
        <div className="rl-fields">
          <label>{t("Devise unique du fichier et des montants", "File and cash currency")}<select data-b="unit">{["CAD","USD","EUR","GBP"].map(c=><option key={c}>{c}</option>)}</select></label>
          <label>{t("Capital initial", "Starting capital")}<input type="number" data-b="capital" autoComplete="off" step="any" /></label>
          <label>{t("Croissance nette visée (%)", "Net growth goal (%)")}<input type="number" data-b="goalPct" defaultValue="0" autoComplete="off" step="any" /></label>
          <label>{t("Retrait unique à la fin", "One final withdrawal")}<input type="number" data-b="draw" min="0" defaultValue="0" autoComplete="off" step="any" /></label>
          <label>{t("Séances", "Trading days")}<select data-b="days">{[1,10,63,252].map(d=><option key={d}>{d}</option>)}</select></label>
          <label>{t("Confiance VaR (%)", "VaR confidence (%)")}<select data-b="confidence"><option>95</option><option>99</option></select></label>
        </div>
        <p>{t("Minimum de rendements requis", "Minimum required returns")} · <b data-b="min"/></p>
        <div hidden data-b="sample">
          <p>{t("Observations et période", "Observations and period")} · <b data-b="dates"/></p>
          <p>{t("Intervalles à vérifier / maximum en jours", "Intervals to check / longest in days")} · <b data-b="gaps"/></p>
          <small>{t("Plus d’un jour entre les dates, ou plus de trois après un vendredi. Vérifiez les congés de votre bourse. Aucun calendrier déduit, aucun jour ajouté.", "More than one day between dates, or more than three after Friday. Check exchange holidays. No calendar inferred or days filled.")}</small>
        </div>
        <label><input type="checkbox" disabled data-b="rights"/>{t("Je peux utiliser ces données. Les rendements tiennent compte des dividendes, des fractionnements et des flux, dans la devise choisie, sans conversion.", "I have permission to use this data. Returns account for dividends, splits and cash flows in the selected currency, without conversion.")}</label>
        <label><input type="checkbox" disabled data-b="complete"/>{t("J’ai vérifié les intervalles. Chaque ligne couvre une séance complète et aucune séance ne manque.", "I checked the intervals. Each row covers one full session and none are missing.")}</label>
        <div className="rl-actions">
          <button type="button" data-b="calculate" disabled>{t("Calculer", "Calculate")}</button>
          <button type="button" data-b="clear">{t("Retirer le fichier", "Clear file")}</button>
        </div>
        <div className="rl-report" role="status">
          <p data-msg="none">{t("N/D · Sélectionnez votre série.", "N/A · Select your series.")}</p>
          <p data-msg="reading">{t("Lecture en cours…", "Reading…")}</p>
          <p data-msg="file">{t("N/D · Vérifiez le format, la taille, les dates et les rendements du CSV.", "N/A · Check CSV format, size, dates and returns.")}</p>
          <p data-msg="short">{t("N/D · Historique insuffisant pour cette configuration.", "N/A · Too few returns for these settings.")}</p>
          <p data-msg="ready">{t("Confirmez les données et lancez le calcul.", "Confirm the data and calculate.")}</p>
          <p data-msg="invalid">{t("N/D · Capital positif et retrait non négatif requis. Vérifiez les montants et les limites numériques.", "N/A · Positive capital and nonnegative draw required. Check inputs and numeric limits.")}</p>
          <div data-msg="done">
            <div className="rl-values">
              <div>{t("Seuil de rendement", "Return threshold")}<b data-b="goal"/></div>
              <div>{t("Risque de manquer la cible", "Probability of missing target")}<b data-b="miss"/></div>
              <div>{t("VaR avant retrait", "VaR before withdrawal")}<b data-b="loss"/><b data-b="cash"/></div>
            </div>
            <details data-b="exact"><summary>{t("Valeurs exactes dans cet ordre", "Exact values in this order")}</summary><p data-b="full"/></details>
          </div>
        </div>
        <small>{t("Seuil = croissance + retrait / capital. Sur 2 000 trajectoires simulées, les rendements composés strictement sous le seuil manquent la cible. VaR signée au rang supérieur des pertes avant retrait. Une VaR négative indique un gain à ce quantile.", "Threshold = growth + draw / capital. Across 2,000 simulated paths, compounded returns strictly below the threshold miss the target. Signed VaR uses the rounded-up rank of losses before withdrawal. Negative VaR means a gain at that quantile.")}</small>
        <small>{t("Tirages indépendants avec remise (IID), graine fixe. Les séquences de crise ne sont pas conservées et les pertes rares sont incertaines. Ce scénario ne constitue ni une prévision ni un conseil.", "Independent draws with replacement (IID), fixed seed. Crisis sequences are lost and tail losses are uncertain. This scenario is neither a forecast nor advice.")}</small>
      </details>
      <div className="rl-options">
        {choice("mode", t("Mes positions", "My positions"), "book", true)}
        {choice("mode", t("Simulation indépendante A–D", "Independent simulation A–D"), "manual")}
      </div>
      <div className="rl-book">
        <div className="rl-report" data-show="noData">
          <strong>{t("Estimation indisponible", "Estimate unavailable")}</strong>
          <p>{value("why")} {t("Vérifiez les positions et actualisez l’analyse, ou essayez la simulation indépendante.", "Check your positions and refresh the analysis, or try the independent simulation.")}</p>
        </div>
        <div data-show="ready">
          <strong>{t("Capital à la clôture", "Closing capital")} · {value("bookValue")}</strong>
          <p>Yahoo Finance · {value("dates")} · {value("fx")}</p>
        </div>
        <small>{t("Historiques natifs vérifiés", "Verified native histories")} · {value("coverage")} · {value("n")} {t("rendements communs", "common returns")}</small>
      </div>
      <div className="rl-manual">
        <div className="rl-presets">
          {options("currency", t("Unité du scénario", "Scenario unit"), ["CAD", "USD", "GBP", "EUR"])}
          <button type="button" data-reset="">{t("Nouveau scénario (CAD)", "New scenario (CAD)")}</button>
        </div>
        <p><strong data-out="scenario" aria-live="polite"/> · {t("Montants fictifs, distincts de vos positions. Changer l’unité conserve les nombres sans conversion. « Nouveau scénario » rétablit les hypothèses en CAD.", "Fictional amounts, separate from your positions. Changing units keeps the numbers without conversion. New scenario restores the initial CAD assumptions.")}</p>
      </div>
      <div className="rl-main">
        <details className="rl-inputs">
          <summary>{t("Modifier les hypothèses", "Edit assumptions")}
            <small>{value("basis")}</small>
            <small>{t("Retrait et croissance", "Draw and growth")} · {value("draw")}</small>
          </summary>
          <div className="rl-manual">
        <div className="rl-fields">
          {field("capital", <span>{t("Capital initial", "Starting capital")} · {value("capitalUnit")}</span>, 1350000, .01, 1e12)}
        </div>
          </div>
        <div className="rl-fields">
          {["book","manual"].map(mode => {
            const book = mode === "book";
            return <div className={"rl-"+mode+" rl-shared"} key={mode}>
              {options(book ? "bookDays" : "days", t("Horizon en séances", "Trading days"), [252, 63, 10, 1])}
              {options(book ? "bookConfidence" : "confidence", t("Confiance VaR (%)", "VaR confidence (%)"), [95,99])}
              {field(mode+"Draw", <span>{t("Retrait final", "End withdrawal")} · {value(mode+"Unit")}</span>, book ? 0 : 50000, 0, book ? 1e15 : 1e12)}
            </div>;
          })}
          <div className="rl-book">{field("bookGoal", t("Croissance nette visée (%)", "Net growth goal (%)"), 0)}</div>
          <div className="rl-manual">{field("manualGoal", t("Croissance nette visée (%)", "Net growth goal (%)"), 0)}</div>
        </div>
        <p>{t("Sur la période choisie, zéro croissance vise à préserver le capital après retrait. Vérifiez le retrait à chaque changement d’horizon.", "For this horizon, zero growth aims to preserve principal after withdrawal. Review the draw whenever the horizon changes.")}</p>
        </details>
        <div className="rl-report" aria-live="polite">
          <div data-show="invalid">{t("Calcul suspendu. Vérifiez le capital, le retrait, l’objectif et les paramètres de la ligne sélectionnée.", "Calculation paused. Check the capital, draw, target and selected row.")}</div>
          <div data-show="short">{t("Historique commun trop court. Essayez un horizon plus court ou une confiance de 95 %.", "Too little common history. Try a shorter horizon or 95% confidence.")}</div>
          <div className="rl-feature">
            <div><span className="rl-manual">{value("letter")} · </span>{t("Risque de manquer l’objectif", "Probability of missing the target")}
              <strong>{value("chance")}</strong>
              {t("Rendement minimal", "Minimum return")} {value("target")}
            </div>
            <div data-show="curve">
              <svg viewBox="0 0 480 112" aria-hidden="true">
                <clipPath id="rl-tail"><rect width="0" height="112"/></clipPath>
                <path id="rl-bell" d={"M"+curve+" L480,108 H0 Z"} fill="currentColor" stroke="currentColor" strokeWidth="2"/>
                <use href="#rl-bell" clipPath="url(#rl-tail)" fill="currentColor"/>
                <line x1="240" x2="240" y1="8" y2="108" stroke="currentColor" strokeDasharray="3 3"/>
                <line data-marker="" y1="5" y2="110" strokeWidth="3"/>
              </svg>
              <small>{t("Orange sous le seuil · pointillé à la moyenne · ±4 σ", "Orange below target · dashed mean · ±4 σ")}</small>
            </div>
          </div>
          <div className="rl-values">
            <div>{t("Rendement attendu", "Expected return")}{value("mean")}</div>
            <div>{t("Volatilité", "Volatility")}{value("vol")}</div>
            <div>{t("Ratio de Roy", "Roy ratio")}{ratio("roy")}</div>
            <div>VaR · {value("confidence")}{value("loss")}{value("cashLoss")}</div>
          </div>
          <p>{t("Capital moyen modélisé après retrait", "Modelled mean capital after draw")} · {value("net")}</p>
          <small>{t("La VaR est un quantile de perte avant retrait. Des pertes plus fortes restent possibles. Une valeur négative indique un gain au quantile.", "VaR is a loss quantile before withdrawals. Larger losses are possible. Negative VaR denotes a gain at the quantile.")}</small>
        </div>
        <div className="rl-manual">
          <h3>{t("Comparer les allocations", "Compare allocations")}</h3>
          <p>{t("Sélectionnez une ligne pour explorer sa distribution. Les valeurs saisies sont en % par an.", "Select a row to inspect its distribution. Inputs are annual percentages.")}</p>
          {[[16,24],[12,17],[10,12],[9,11]].map(([m,s],i) =>
            <div key={i} className="rl-row">
              {choice("allocation", "ABCD"[i], String(i), i === 2)}
              {field("mu"+i,t("Rendement %","Return %"),m)}
              {field("sd"+i,t("Volatilité %","Volatility %"),s,0)}
              <div>Roy {ratio("roy"+i)}</div>
              <div>{t("Risque", "Miss")} {value("risk"+i)}</div>
            </div>)}
          <p>{t("Roy maximal parmi les ratios définis", "Highest defined Roy ratio")} · {value("best")}</p>
        </div>
        <h3>{t("Tests de résistance", "Stress tests")}</h3>
        <div className="rl-fields">
          <div className="rl-book">{field("bookShock", t("Choc direct (%)", "Direct shock (%)"),-10)}</div>
          <div className="rl-manual">{field("shock", t("Choc direct (%)", "Direct shock (%)"),-10)}</div>
          <label className="rl-book">{t("Portée", "Scope")}<select data-key="sector"><option value="">100 %</option></select></label>
          <div>{t("Impact isolé", "Standalone impact")}{value("impact")}</div>
          <div>{t("Solde après choc", "Post-shock balance")}{value("balance")}</div>
        </div>
        <div className="rl-book">
          <p>{t("Scénarios de Portfolio sur la valeur cotée, avec les conventions de change de l’analyse existante. Effets linéaires approximatifs. Couverture en poids et en titres.", "Portfolio scenarios on the quoted valuation using the original FX conventions. Approximate linear effects. Coverage by weight and listing.")}</p>
          <div className="rl-factors" data-out="factors"/>
        </div>
        <p>{t("Choc immédiat sur le capital initial, avant retrait. Ne pas cumuler les scénarios.", "Immediate shock to initial capital before withdrawal. Do not combine scenarios.")}</p>
        <details className="rl-book"><summary>{t("Poids et contributions à la variance", "Weights and variance contributions")}</summary>
          <small>{t("Titre · devise · poids · contribution (négative si diversification)", "Listing · currency · weight · contribution (negative if diversifying)")}</small>
          <div className="rl-factors" data-out="weights"/>
        </details>
      </div>
      <details><summary>{t("Méthode et limites", "Method and limits")}</summary>
        <p>{t("Rendements simples de clôture, hors distributions, sur un an au plus. Quantités actuelles aux derniers cours communs, poids constants rééquilibrés chaque jour. Les intervalles incomplets et la séance en cours sont exclus. Dernière clôture commune de sept jours au plus. Pour les titres canadiens et américains admissibles uniquement. FX historique CAD par USD aux mêmes dates, heures de clôture potentiellement différentes.", "Simple closing-price returns excluding distributions, up to one year. Current quantities at the last common close, constant weights rebalanced daily. Incomplete intervals and today excluded. Last common close at most seven days old. Eligible Canadian and US listings only. Historical CAD per USD on matching dates, potentially different closing times.")}</p>
        <p>{t("Avec h séances, μ = h × moyenne quotidienne, σ² = h × wᵀΣw, covariance d’échantillon. Simulation annuelle sur 252 séances, moyenne proportionnelle et écart-type en racine du temps.", "For h sessions, μ = h × daily mean, σ² = h × wᵀΣw, sample covariance. Simulation uses 252 trading days per year, linear mean and square-root-of-time volatility.")}</p>
        <p>{t("Seuil = croissance + retrait / capital. Roy = (μ − seuil) / σ. Risque = Φ(−Roy). Si σ = 0, Roy est indéfini et seul un rendement strictement inférieur manque la cible.", "Threshold = growth + withdrawal / capital. Roy = (μ − threshold) / σ. Risk = Φ(−Roy). With σ = 0, Roy is undefined and only a strictly lower return misses the target.")}</p>
        <p>{t("VaR = zσ − μ, avec z ≈ 1,645 ou 2,326. Minimum de 60 observations, 126 sur 63 séances et 200 sur 252. VaR à 95 % ou 99 % dès 100 ou 200 observations respectivement.", "VaR = zσ − μ, with z ≈ 1.645 or 2.326. Minimum 60 observations, 126 for 63 sessions and 200 for 252. VaR at 95% or 99% requires 100 or 200 observations respectively.")}</p>
        <p>{t("Hypothèse normale, rendements indépendants et identiquement distribués. Les crises, la liquidité, les frais, l’impôt, le levier et les flux intermédiaires ne sont pas modélisés. Les pertes extrêmes peuvent être sous-estimées. Un Roy plus élevé correspond ici à un moindre risque de manquer le seuil pour une volatilité positive. La VaR peut classer les choix autrement. Aucune garantie ni recommandation.", "Normal, independent and identically distributed returns. Crises, liquidity, fees, taxes, leverage and interim flows are not modelled. Extreme losses can be understated. With positive volatility, higher Roy means lower modelled shortfall probability. VaR may rank choices differently. No guarantee or advice.")}</p>
      </details>
    </div>
  </>;
}
