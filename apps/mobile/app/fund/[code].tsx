import { useQuery } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { Card, QueryState, Screen, ScreenHeader } from "@/src/components/ui";
import { AnalysisLink, Chip, Fact, FundSource, FundStamp, PeriodPicker, ui, useFundFormat } from "@/src/components/funds/FundUi";
import { fundsApi, type Fund, type FundAnalysis, type FundWeight, type FundWindow } from "@/src/lib/api/funds";
import { useMobileTheme } from "@/src/providers/MobileThemeProvider";
import { createThemedStyles, radius, spacing, typography } from "@/src/theme/tokens";

function CalendarReturns({ fund }: { fund: Fund }) {
  useMobileTheme();
  const { pct, pick } = useFundFormat();
  const rows = Object.entries(fund.calendar_returns ?? {}).filter(([, value]) => Number.isFinite(value)).reverse();
  const scale = Math.max(...rows.map(([, value]) => Math.abs(value)));
  if (!rows.length) return null;
  return <Card title={pick("Rendements civils publiés", "Published calendar returns")}>
    {rows.map(([year, value]) => <View key={year} style={styles.row}>
      <Text style={ui.note}>{year}</Text>
      <View style={styles.plot}>
        <View style={styles.axis} />
        <View style={[
          styles.bar,
          value < 0 ? styles.loss : styles.gain,
          { width: `${scale ? Math.abs(value) * 50 / scale : 0}%` },
        ]} />
      </View>
      <Text style={styles.number}>{pct(value)}</Text>
    </View>)}
  </Card>;
}

function Disclosure({ title, date, rows }: { title: string; date?: string; rows?: FundWeight[] }) {
  useMobileTheme();
  const { nd, pct, pick } = useFundFormat();
  if (!rows?.length) return null;
  return <Card title={title}>
    <Text style={ui.note}>{date ?? nd} · {pick("Poids publiés", "Published weights")}</Text>
    {rows.map((row, index) => <Fact key={`${index}-${row.name}`} label={row.name} value={pct(row.weight_pct)} />)}
  </Card>;
}

function NavHistory({ code, initial }: { code: string; initial?: FundAnalysis["metrics"] }) {
  const { pick, pct } = useFundFormat();
  const [period, setPeriod] = useState<FundWindow>("1y");
  const query = useQuery({
    queryKey: ["fund-analysis", code, period],
    queryFn: ({ signal }) => fundsApi.analysis(code, signal, period),
    enabled: period !== "1y",
    staleTime: 0, gcTime: 0, refetchOnMount: "always", refetchOnWindowFocus: "always",
  });
  const stats = period === "1y" ? initial : query.isError || query.isFetching || query.isPaused ? undefined : query.data?.metrics;
  return <>
    <Card title={pick("Historique de la valeur liquidative", "Net asset value history")}>
      <PeriodPicker period={period} onChange={setPeriod} />
      <QueryState loading={query.isLoading} error={!stats ? query.error : null} onRetry={() => void query.refetch()} />
      {stats && (query.isError || query.data?.fund.stale) && <Text style={ui.warning} accessibilityRole="alert">
        {pick("Source inaccessible. Chiffres masqués.", "Source unavailable. Figures hidden.")}</Text>}
      {stats?.basis === "nav" && stats.start_date && stats.end_date ? <>
        <Text style={ui.note}>{stats.start_date} – {stats.end_date}</Text>
        <Fact label={pick("Variation cumulée", "Cumulative change")} value={pct(stats.return_pct)} />
        <Fact label={pick("Variation annualisée", "Annualized change")} value={pct(stats.annualized_return_pct)} />
        <Fact label={pick("Volatilité annualisée", "Annualized volatility")} value={pct(stats.volatility_pct)} />
        <Fact label={pick("Repli maximal", "Max drawdown")} value={pct(stats.max_drawdown_pct)} />
        <Text style={ui.note}>{pick("Hors réinvestissement des distributions.", "Excludes reinvested distributions.")}</Text>
      </> : !query.isLoading && !query.error && <Text style={ui.note}>{pick(
        "Historique de VL insuffisant sur cette période.", "Insufficient NAV history for this period.")}</Text>}
    </Card>
    <AnalysisLink code={code} period={period} />
  </>;
}

export default function MutualFundScreen() {
  useMobileTheme();
  const { code: param } = useLocalSearchParams<{ code?: string | string[] }>();
  const code = (Array.isArray(param) ? param[0] : param)?.trim().toUpperCase() ?? "";
  const valid = /^[A-Z]{2,6}[0-9]{1,8}[A-Z]?$/.test(code);
  const { label, language, mer, money, nav, nd, pct, pick } = useFundFormat();
  const query = useQuery({
    queryKey: ["fund-analysis", code], enabled: valid,
    queryFn: ({ signal }) => fundsApi.analysis(code, signal),
    staleTime: 0, gcTime: 0, refetchOnMount: "always", refetchOnWindowFocus: "always",
  });
  const data = query.isError || query.isFetching || query.isPaused ? undefined : query.data;
  const fund = data?.fund;
  const stats = data?.metrics;
  if (!valid || !fund || fund.kind !== "mutual" || fund.code !== code) {
    return <Screen>
      <QueryState loading={valid && query.isFetching} empty={!query.error} error={query.error} onRetry={() => void query.refetch()} />
    </Screen>;
  }
  const conditions = language === "fr" ? fund.conditions_fr : fund.conditions_en;
  const periods = { ytd: "YTD", "1y": pick("1 an", "1 year"), "3y": pick("3 ans", "3 years"), "5y": pick("5 ans", "5 years"), "10y": pick("10 ans", "10 years") };
  return <Screen refreshing={query.isRefetching} onRefresh={() => void query.refetch()} testID="mutual-fund-screen">
    <ScreenHeader eyebrow={`${fund.manager} · ${code}`} title={fund.name}
      subtitle={`${pick("Série", "Series")} ${fund.series} · ${fund.currency} · ${label(fund.category)}`} />
    {fund.stale && <Text style={ui.warning} accessibilityRole="alert">{pick("Source inaccessible. Chiffres masqués.", "Source unavailable. Figures hidden.")}</Text>}
    {fund.document_only && <Text style={ui.note}>{pick("Les chiffres sont à vérifier dans le document officiel.",
      "Check the official document for figures.")}</Text>}
    {!!fund.siblings?.length && <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      {fund.siblings.map(series => <Chip active={code === series.code} key={series.code}
        label={`${series.series} · ${series.code} · ${series.currency}`}
        onPress={() => { if (code !== series.code) router.setParams({ code: series.code }); }} />)}
    </ScrollView>}
    <Card title={pick("Frais et accès", "Fees and access")}>
      <Fact label={pick("Ratio des frais de gestion", "Management expense ratio")} value={pct(fund.mer_pct)} />
      <FundStamp fund={fund} field="mer_pct" />
      <Fact label={pick("Frais de gestion", "Management fee")} value={pct(fund.management_fee_pct)} />
      <FundStamp fund={fund} field="management_fee_pct" />
      <Fact label={pick("Placement minimal", "Minimum investment")} value={money(fund.minimum, fund.currency)} />
      <Text style={ui.note}>{pick("Conditions d’accès", "Access conditions")}</Text>
      <Text style={ui.copy}>{conditions || nd}</Text>
      <Text style={ui.note}>{pick("Document", "Document")} · {fund.as_of ?? nd}</Text>
      <FundSource fund={fund} />
    </Card>
    <Card title={pick("Caractéristiques", "Fund facts")}>
      <Fact label={pick("Risque publié", "Published risk")} value={label(fund.risk)} />
      <FundStamp fund={fund} field="risk" />
      <Fact label={pick("Valeur liquidative", "Net asset value")} value={nav(fund.nav, fund.currency)} />
      <FundStamp fund={fund} field="nav" />
      <Fact label={pick("Actif du fonds", "Fund assets")} value={money(fund.assets, fund.currency, true)} />
      {!!fund.assets_date && <Text style={ui.note}>{fund.assets_date}</Text>}
      <Fact label="Distributions" value={label(fund.distributions)} />
      <Fact label={pick("Indice de référence", "Benchmark")} value={fund.benchmark ?? nd} />
    </Card>
    {fund.coverage?.nav_history?.status==="historical" && <Text style={ui.note}>{pick("Dernière VL historique", "Latest historical NAV")} · {fund.coverage.nav_history.as_of}</Text>}
    {fund.document_only ? <AnalysisLink code={code} /> : <NavHistory key={code} code={code} initial={stats} />}
    <CalendarReturns fund={fund} />
    {!fund.returns && <FundStamp fund={fund} field="returns" />}
    {!!fund.returns && <Card title={pick("Rendements publiés", "Published returns")}>
      <FundStamp fund={fund} field="returns" />
      <Text style={ui.note}>{pick("Nets, distributions réinvesties, annualisés au-delà d’un an.",
        "Net with distributions reinvested, annualized beyond a year.")}</Text>
      {(Object.keys(periods) as (keyof typeof periods)[]).map(period =>
        <Fact key={period} label={periods[period]} value={pct(fund.returns?.[period])} />)}
    </Card>}
    <Disclosure title={pick("Principales positions", "Top holdings")} date={fund.holdings_date} rows={fund.holdings} />
    <Disclosure title={pick("Secteurs", "Sectors")} date={fund.holdings_date} rows={fund.sectors} />
    <Disclosure title={pick("Répartition géographique", "Geographic allocation")} date={fund.holdings_date} rows={fund.geography} />
    <Text style={ui.note}>{pick(`${nd} indique une donnée indisponible. Le ${mer} n’est pas déduit une seconde fois.`,
      `${nd} indicates unavailable data. The ${mer} is not deducted again.`)}</Text>
  </Screen>;
}

const styles = createThemedStyles(colors => ({
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  number: { ...typography.label, color: colors.text, textAlign: "right", width: 80, fontVariant: ["tabular-nums"] },
  plot: { flex: 1, height: 18, justifyContent: "center" },
  axis: { position: "absolute", left: "50%", width: 1, height: "100%", backgroundColor: colors.borderStrong },
  bar: { height: 10, position: "absolute", borderRadius: radius.sm },
  loss: { right: "50%", backgroundColor: colors.negative },
  gain: { left: "50%", backgroundColor: colors.positive },
}));
