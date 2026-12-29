import { Text, View } from "react-native";
import { Card, QueryState, uiStyles } from "@/src/components/ui";
import type { FundamentalMetrics, FundamentalSnapshot } from "@/src/lib/api/types";
import { useLocale } from "@/src/lib/i18n";
import { spacing, typography } from "@/src/theme/tokens";
import { evidenceValue, filingName, filingDay, formatFinancialNumber } from "@anatole/shared/financial-display";
import { createThemedStyles } from "@/src/theme/palettes";
import { useMobileTheme } from "@/src/providers/MobileThemeProvider";
import { MobileFocusSeries } from "./MobileFocusSeries";
import { MobileFocusViewMode, useMobileFocusMode } from "./MobileFocusViewMode";

const modes = ["table", "cards", "charts"] as const;

type Metric = { key: keyof FundamentalMetrics; fr: string; en: string; format?: "money" | "percent" | "number" };
const groups: { fr: string; en: string; items: Metric[] }[] = [
  { fr: "Marché", en: "Market", items: [
    { key: "beta", fr: "Bêta", en: "Beta" },
    { key: "fifty_two_week_high", fr: "Haut 52 sem.", en: "52w high", format: "money" },
    { key: "fifty_two_week_low", fr: "Bas 52 sem.", en: "52w low", format: "money" },
  ] },
  { fr: "Dividendes", en: "Dividends", items: [{ key: "dividend_rate", fr: "Taux annuel", en: "Annual rate", format: "money" }, { key: "dividend_yield", fr: "Rendement", en: "Yield", format: "percent" }, { key: "payout_ratio", fr: "Ratio de distribution", en: "Payout ratio", format: "percent" }] },
  { fr: "Croissance", en: "Growth", items: [{ key: "revenue_growth", fr: "Croissance revenus", en: "Revenue growth", format: "percent" }, { key: "earnings_growth", fr: "Croissance bénéfices", en: "Earnings growth", format: "percent" }] },
  { fr: "Rentabilité", en: "Profitability", items: [{ key: "gross_margin", fr: "Marge brute", en: "Gross margin", format: "percent" }, { key: "operating_margin", fr: "Marge opérationnelle", en: "Operating margin", format: "percent" }, { key: "profit_margin", fr: "Marge nette", en: "Profit margin", format: "percent" }, { key: "return_on_assets", fr: "Rendement actifs", en: "ROA", format: "percent" }, { key: "return_on_equity", fr: "Rendement capitaux", en: "ROE", format: "percent" }] },
  { fr: "Trésorerie / dette", en: "Cash / debt", items: [{ key: "total_cash", fr: "Trésorerie", en: "Cash", format: "money" }, { key: "total_debt", fr: "Dette", en: "Debt", format: "money" }, { key: "debt_to_equity", fr: "Dette/capitaux", en: "Debt/equity" }, { key: "current_ratio", fr: "Ratio courant", en: "Current ratio" }, { key: "quick_ratio", fr: "Ratio rapide", en: "Quick ratio" }] },
  { fr: "Flux de trésorerie", en: "Cash flow", items: [{ key: "operating_cash_flow", fr: "Flux opérationnel", en: "Operating cash flow", format: "money" }, { key: "free_cash_flow", fr: "Flux disponible", en: "Free cash flow", format: "money" }] },
];

function display(value: number | null, format: Metric["format"], currency: string, language: "fr" | "en"): string {
  if (format === "money") return evidenceValue(value, currency, language);
  if (format === "percent") return evidenceValue(value, "%", language);
  return formatFinancialNumber(value, {language});
}

export function MobileFocusFundamentals({ snapshot, loading, error, onRetry }: { snapshot?: FundamentalSnapshot; loading: boolean; error: Error | null; onRetry: () => void }) {
  useMobileTheme();
  const { language, pick } = useLocale();
  const [mode, chooseMode] = useMobileFocusMode("anatole.focus.mobile.summary.view.v2", modes);
  const na = pick("N/D", "N/A");
  const currency = snapshot?.financial_currency || na;
  const quoteCurrency = snapshot?.currency || na;
  const annual = [...(snapshot?.annual_financials ?? [])].sort((a, b) => a.period_end.localeCompare(b.period_end));
  const sources = (key:string) => annual.map(row=>{
    // A derived field can inherit the filing of its inputs or of the whole period.
    if (row.calculated_fields?.includes(key)) {
      return pick("Calcul Anatole · provenance à vérifier", "Anatole calculation · provenance to verify");
    }
    const fields = (row as typeof row & { field_sources?: Record<string,typeof row.source> }).field_sources;
    const source = fields && key in fields ? fields[key] : row.source;
    return filingName(source?.source_name ?? null, source?.source_type ?? null, language)
      + (source?.filed_at ? " · " + pick("Dépôt ", "Filed ") + filingDay(source.filed_at, language) : "");
  });
  return <View style={styles.stack} testID="focus-fundamentals-section"><QueryState error={!snapshot ? error : null} loading={loading} onRetry={onRetry} />{snapshot ? <>
    <MobileFocusViewMode mode={mode} choose={chooseMode} modes={modes} />
    {mode === "charts" ? <MobileFocusSeries storageKey="mobile.summary" title={pick("Historique annuel", "Annual history")}
      periods={annual.map(row => row.period_end)} series={[
        { id: "revenue", fr: "Revenus", en: "Revenue", values: annual.map(row => row.total_revenue), sources: sources("total_revenue") },
        { id: "ebitda", fr: "BAIIA", en: "EBITDA", values: annual.map(row => row.ebitda), sources: sources("ebitda") },
        { id: "operating", fr: "Résultat opérationnel", en: "Operating income", values: annual.map(row => row.operating_income), sources: sources("operating_income") },
        { id: "income", fr: "Bénéfice net", en: "Net income", values: annual.map(row => row.net_income), sources: sources("net_income") },
        { id: "fcf", fr: "Flux disponible", en: "Free cash flow", values: annual.map(row => row.free_cash_flow), sources: sources("free_cash_flow") },
      ]} currency={currency} currencies={annual.map(row => row.currency || "")} source={snapshot.source} /> : null}
    {groups.map((group) => <Card key={group.en} title={pick(group.fr, group.en)}>{group.items.map((item) => <View key={item.key} style={[uiStyles.row, mode === "table" && styles.tableRow]}><Text style={uiStyles.label}>{pick(item.fr, item.en)}</Text><Text style={styles.value}>{display(snapshot.metrics[item.key], item.format, ["fifty_two_week_high", "fifty_two_week_low", "dividend_rate"].includes(item.key) ? quoteCurrency : currency, language)}</Text></View>)}</Card>)}
    <Card title="TTM"><View style={uiStyles.row}><Text style={uiStyles.label}>{pick("Revenus", "Revenue")}</Text><Text style={styles.value}>{evidenceValue(snapshot.ttm.total_revenue, snapshot.ttm.currency || currency, language)}</Text></View><View style={uiStyles.row}><Text style={uiStyles.label}>BAIIA / EBITDA</Text><Text style={styles.value}>{evidenceValue(snapshot.ttm.ebitda, snapshot.ttm.currency || currency, language)}</Text></View><View style={uiStyles.row}><Text style={uiStyles.label}>{pick("Bénéfice net", "Net income")}</Text><Text style={styles.value}>{evidenceValue(snapshot.ttm.net_income, snapshot.ttm.currency || currency, language)}</Text></View><View style={uiStyles.row}><Text style={uiStyles.label}>FCF</Text><Text style={styles.value}>{evidenceValue(snapshot.ttm.free_cash_flow, snapshot.ttm.currency || currency, language)}</Text></View></Card>
    <Card title={pick("Couverture et provenance", "Coverage and provenance")}><Text style={styles.status}>{snapshot.status.toUpperCase()} · {snapshot.official_coverage.status.toUpperCase()}</Text><Text style={styles.source}>{snapshot.source}</Text>{snapshot.official_coverage.message || snapshot.message ? <Text style={styles.source}>{snapshot.official_coverage.message ?? snapshot.message}</Text> : null}<Text style={styles.source}>{pick("Périodes officielles", "Official periods")}: {snapshot.official_coverage.official_periods} · {pick("Champs officiels", "Official fields")}: {snapshot.official_coverage.official_fields}</Text></Card>
  </> : null}</View>;
}
const styles = createThemedStyles((colors) => ({ stack: { gap: spacing.md }, value: { ...typography.body, color: colors.text, fontWeight: "700", textAlign: "right", flexShrink: 1 }, status: { ...typography.label, color: colors.primary }, source: { ...typography.caption, color: colors.textMuted }, tableRow: { borderBottomWidth: 1, borderBottomColor: colors.border } }));
