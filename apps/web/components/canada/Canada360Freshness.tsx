import { amount, delta } from "./canada360-format";
import { Activity, Info } from "@/components/layout/AppIcons";

import styles from "./Canada360Freshness.module.css";
import {
  formatMetricPeriod,
  metricCadence,
  type Canada360Language,
} from "./canada360-periods";

type Metric = {
  key: string;
  label: string;
  value: number | null;
  change: number | null;
  change_kind: "points" | "percent" | "absolute";
  unit: string;
  reference_period: string | null;
  official: boolean;
};

type Province = { metrics: Metric[] };

const RECENT_KEYS = [
  "unemployment_rate",
  "employment",
  "inflation_yoy",
  "retail_sales",
  "housing_starts",
] as const;

export function RecentEconomicPulse({
  metrics,
  language,
  full,
}: {
  full: boolean;
  metrics: Metric[];
  language: Canada360Language;
}) {
  const byKey = new Map(metrics.map((metric) => [metric.key, metric]));
  const recent = RECENT_KEYS.flatMap((key) => {
    const metric = byKey.get(key);
    return metric && metric.value !== null ? [metric] : [];
  });

  return (
    <section className={`panel ${styles.panel}`} data-testid="recent-economic-pulse">
      <div className={styles.heading}>
        <div>
          <div className="eyebrow">
            {language === "fr" ? "DONNEES RECENTES" : "RECENT DATA"}
          </div>
          <h2>
            {language === "fr" ? "Pouls economique recent" : "Recent economic pulse"}
          </h2>
          <p>
            {language === "fr"
              ? "Le PIB reel provincial est annuel. Ces series mensuelles completent la lecture avec des observations plus recentes."
              : "Provincial real GDP is annual. These monthly series add a more recent view of economic activity."}
          </p>
        </div>
        <Activity size={20} />
      </div>

      <div className={styles.grid}>
        {recent.map((metric) => (
          <article className={styles.card} key={metric.key}>
            <small>{metric.label}</small>
            <strong>{amount(metric.value, metric.unit, language, full)}</strong>
            <span>{Number.isFinite(metric.change) ?
              delta(metric.change, metric.change_kind, language, metric.unit, full) :
              language === "fr" ? "Variation N/D" : "Change N/A"}</span>
            <footer>
              <span>{formatMetricPeriod(metric, language) ?? (language === "fr" ? "N/D" : "N/A")}</span>
              <small>{metricCadence(metric, language)}</small>
            </footer>
          </article>
        ))}
      </div>
    </section>
  );
}

export function AnnualGdpContext({
  provinces,
  language,
  visible,
}: {
  provinces: Province[];
  language: Canada360Language;
  visible: boolean;
}) {
  if (!visible) return null;

  const latest =
    provinces
      .flatMap((province) =>
        province.metrics.filter(
          (metric) =>
            metric.key === "real_gdp" &&
            metric.official &&
            metric.reference_period,
        ),
      )
      .sort((left, right) =>
        (right.reference_period ?? "").localeCompare(left.reference_period ?? ""),
      )[0] ?? null;

  if (!latest) return null;

  const period = formatMetricPeriod(latest, language) ?? latest.reference_period ?? (language === "fr" ? "N/D" : "N/A");

  return (
    <div className={styles.context} data-testid="annual-gdp-context">
      <Info size={15} />
      <span>
        {language === "fr"
          ? `PIB réel provincial annuel · ${period}, dernière année officielle de ce portrait. Les autres séries du pouls sont plus fréquentes.`
          : `Annual provincial real GDP · ${period}, the latest official year shown. The economic pulse uses more frequent series.`}
      </span>
    </div>
  );
}
