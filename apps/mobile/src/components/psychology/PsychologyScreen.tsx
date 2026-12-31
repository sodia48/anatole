import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, Text, View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { SafeAreaView } from "react-native-safe-area-context";
import { ReadingTabs } from "./ReadingTabs";
import { readingPercent, readingValue, sessionLabel, timestampLabel } from "./readingFormat";
import { useActiveReading, useUnexpiredReading } from "./useReadingFocus";
import { QueryState, ScreenHeader } from "@/src/components/ui";
import { marketApi } from "@/src/lib/api/market";
import type { PsychologyComponent, PsychologySnapshot } from "@/src/lib/api/types";
import { useLocale } from "@/src/lib/i18n";
import { colors, radius, spacing, typography } from "@/src/theme/tokens";
import { psychologyComponentCopy, psychologyLabel } from "./model";
import { createThemedStyles } from "@/src/theme/palettes";
import { useMobileTheme } from "@/src/providers/MobileThemeProvider";

function Gauge({ score, label }: { score: number; label: string }) {
  useMobileTheme();
  const { language } = useLocale();
  const radiusValue = 54;
  const circumference = 2 * Math.PI * radiusValue;
  const visualScore = Number.isFinite(score) ? Math.max(0, Math.min(100, score)) : 0;
  return <View style={styles.gauge} testID="psychology-gauge"><Svg height={132} width={132}><Circle cx={66} cy={66} fill="none" r={radiusValue} stroke={colors.surfaceRaised} strokeWidth={12} /><Circle cx={66} cy={66} fill="none" r={radiusValue} rotation={-90} origin="66,66" stroke={colors.cyan} strokeDasharray={`${circumference} ${circumference}`} strokeDashoffset={circumference * (1 - visualScore / 100)} strokeLinecap="round" strokeWidth={12} /></Svg><View style={styles.gaugeCopy}><Text style={styles.gaugeScore}>{readingValue(score, language)}</Text><Text numberOfLines={2} style={styles.gaugeLabel}>{label}</Text></View></View>;
}

function PsychologyCard({ item, snapshot }: { item: PsychologyComponent; snapshot: PsychologySnapshot }) {
  useMobileTheme();
  const { language } = useLocale();
  const copy = psychologyComponentCopy(item, snapshot, language);
  return <View style={styles.component} testID={`psychology-component-${item.key}`}><View style={styles.componentTop}><Text style={styles.componentTitle}>{copy.label}</Text><Text style={styles.componentScore}>{readingValue(item.score, language)}{Number.isFinite(item.score) ? "/100" : ""}</Text></View>{Number.isFinite(item.score) ? <View style={styles.track}><View style={[styles.fill, { width: `${Math.max(0, Math.min(100, item.score))}%` }]} /></View> : null}<Text style={styles.body}>{copy.description}</Text></View>;
}

function CanadianEconomy({ active }: { active: boolean }) {
  const { language, pick } = useLocale();
  const [expanded, setExpanded] = useState<string>();
  const query = useQuery({
    queryKey: ["psychology", "economy", language],
    queryFn: ({ signal }) => marketApi.marketContext(language, signal),
    enabled: active, subscribed: active, retry: false, staleTime: 300_000,
    refetchInterval: active ? 300_000 : false, refetchIntervalInBackground: false,
  });
  const data = useUnexpiredReading(query.data, active);
  const na = pick("N/D", "N/A");
  if (!data || query.isError) return <Text style={styles.body}>{query.isLoading ? "…" : na}</Text>;
  return <View>
    <Text style={styles.body}>{pick("Périodes distinctes. Touchez une ligne pour voir le détail.", "Reporting periods differ. Tap a row for details.")}</Text>
    {data.rows.map(row => {
      const open = expanded === row.label;
      return <Pressable key={row.label} accessibilityRole="button" accessibilityState={{ expanded: open }}
        onPress={() => setExpanded(open ? undefined : row.label)} style={styles.economy}>
        <Text style={styles.componentTitle}>{row.label} · {readingValue(row.value, language, row.unit)}</Text>
        <Text style={styles.source}>{row.period ?? na} · {row.source}{row.stale && pick(" · relevé antérieur", " · earlier reading")}</Text>
        {open && <Text style={styles.body}>
          {row.value != null && String(row.value).replace(".", language === "fr" ? "," : ".") + " " + row.unit + " · "}
          {pick("Diffusion", "Released")} {row.published ?? na}
        </Text>}
      </Pressable>;
    })}
  </View>;
}

function Basket({ value, loading }: { value?: import("@anatole/shared").BasketParticipation; loading: boolean }) {
  const { language, pick } = useLocale();
  const [open, setOpen] = useState(false);
  const periods = [
    ["three_months", pick("3 mois · 60 séances", "3 months · 60 sessions")],
    ["four_weeks", pick("4 semaines · 20 séances", "4 weeks · 20 sessions")],
    ["day", pick("1 jour", "1 day")],
  ] as const;
  const [period, setPeriod] = useState<typeof periods[number][0]>("three_months");
  const daily = period === "day";
  const closes = period === "three_months" ? 61 : 21;
  const b = value?.demo === false ? value[period] : null;
  const volatility = b?.realized_volatility_pct;
  const available = typeof volatility === "number" && Number.isFinite(volatility) && volatility >= 0;
  return <View style={styles.notice} testID="anatole-basket">
    <Text accessibilityRole="header" style={styles.kpiValue}>
      {pick("Participation haussière · panier Anatole", "Bullish participation · Anatole basket")}
    </Text>
    <View style={styles.periods}>
      {periods.map(([key, label]) => <Pressable key={key} accessibilityRole="button"
        accessibilityState={{ selected: period === key }} onPress={() => setPeriod(key)}
        style={[styles.economy, styles.period, period === key && styles.selectedPeriod]}>
        <Text style={styles.componentScore}>{label}</Text>
      </Pressable>)}
    </View>
    <Text style={styles.componentScore} accessibilityLiveRegion="polite">
      {b?.score != null ? readingValue(b.score, language) : loading ? "…" : pick("N/D", "N/A")} / 100
    </Text>
    {b && <Text style={styles.body}>
      {b.start ? sessionLabel(b.start, language) + " – " : (b.closed
        ? pick("Dernière séance terminée", "Last completed session") : pick("Séance en cours", "Open session")) + " · "}{sessionLabel(b.session, language)}
    </Text>}
    {b?.score != null ? <Text style={styles.body}>
      {pick("Hausses", "Up")} {b.advancers} · {pick("Baisses", "Down")} {b.decliners} · {pick("Stables", "Flat")} {b.unchanged}
    </Text> : !loading && <Text style={styles.body}>{value?.demo ? pick("Démonstration sans score", "Demo without score")
      : daily ? pick("Relevé récent et suffisant indisponible", "No recent reading with sufficient coverage")
        : pick("Historique ajusté vérifié insuffisant", "Insufficient verified adjusted history")}</Text>}
    {b && <Text style={styles.body}>
      {b.valid === b.requested ? pick("Couverture", "Coverage") : pick("Couverture partielle", "Partial coverage")} {b.valid}/{b.requested}
    </Text>}
    {!daily && <View testID="basket-volatility">
      <Text style={styles.componentScore} accessibilityLiveRegion="polite">
        {pick("Volatilité réalisée Anatole", "Anatole realized volatility")} · {readingValue(available ? volatility : null, language, "%")}{available && b?.volatility_valid ? " (n=" + b.volatility_valid + ")" : ""}
      </Text>
      <Text style={styles.source}>{pick(
        "Panier équipondéré chaque jour · volatilité annualisée (× √252) · hors score. Mêmes titres (n) pour comparer les volatilités.",
        "Daily equal weights · annualized volatility (× √252) · excluded from score. Both volatilities use the same stocks (n) when available.",
      )}</Text>
    </View>}
    <Text style={styles.source}>{daily
      ? pick("Cockpit · panier indicatif issu de XIC · cours Yahoo différés", "Cockpit · indicative basket based on XIC · delayed Yahoo quotes")
      : pick(`Cockpit · panier actuel issu de XIC · ${closes} clôtures comparables en CAD requises · cours ajustés Yahoo`, `Cockpit · current XIC-based basket · requires ${closes} comparable CAD closes · Yahoo adjusted prices`)}</Text>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={styles.economy}>
      <Text style={styles.componentScore}>{pick("Comment lire ce score ?", "How to read this score")}</Text>
    </Pressable>
    {open && <Text style={styles.body}>{pick(
      "100 × (hausses + ½ des titres stables) ÷ titres valides sur la même période. Pour le panier actuel, les vues à 60 et 20 séances comparent la dernière clôture complète à celle de 60 ou 20 séances plus tôt. Stables à ±0,001 %. Couverture minimale de 95 %, sans les titres absents. Repère distinct du S&P/TSX Composite officiel et du TSX 60, sans prévision.",
      "100 × (advances + ½ of flat stocks) ÷ valid stocks over the same period. For the current basket, the 60- and 20-session views compare the latest completed close with the close 60 or 20 sessions earlier. Flat within ±0.001%. At least 95% coverage, excluding missing stocks. Separate from the official S&P/TSX Composite and the TSX 60. Not a forecast.",
    )}</Text>}
  </View>;
}

export function PsychologyScreen() {
  const [economy, setEconomy] = useState(false);
  useMobileTheme();
  const { language, pick } = useLocale();
  const active = useActiveReading("psychology");
  const basket = useQuery({
    queryKey: ["psychology", "participation"], queryFn: ({ signal }) => marketApi.participation(signal),
    enabled: active, subscribed: active, retry: false, staleTime: 0, gcTime: 0,
    refetchInterval: ({ state }) => active && state.data !== null ? 30_000 : false, refetchIntervalInBackground: false,
  });
  const participation = useUnexpiredReading(basket.data ?? undefined, active, basket.data?.expires_at ?? "");
  const query = useQuery({
    queryKey: ["psychology"], queryFn: ({ signal }) => marketApi.psychology(signal),
    enabled: active, subscribed: active, retry: false, staleTime: 45_000,
    refetchInterval: ({ state }) => active && state.status !== "error" && state.data?.stale_reason !== "unavailable"
      ? Math.max(45, state.data?.refresh_after_seconds ?? 45) * 1000 : false,
    refetchIntervalInBackground: false,
  });
  const refresh = () => {
    if (!active) return;
    if (basket.data !== null) void basket.refetch({ cancelRefetch: false });
    void query.refetch({ cancelRefetch: false });
  };
  const snapshot = useUnexpiredReading(query.data, active);
  const components = useMemo(() => snapshot ? [...new Map(snapshot.components.map((item) => [item.key, item])).values()] : [], [snapshot]);
  const header = <View style={styles.header}>
    <ReadingTabs active="psychology" />
    {basket.data !== null && (basket.isError || basket.data) && <Basket value={basket.isError ? undefined : participation} loading={basket.isLoading} />}
    <ScreenHeader eyebrow={pick("PSYCHOLOGIE DU MARCHÉ", "MARKET PSYCHOLOGY")} title={pick("INDICE ANATOLE CANADA", "ANATOLE CANADA INDEX")} subtitle={pick("Tendance du S&P/TSX Composite et participation des titres du TSX 60.", "S&P/TSX Composite trend and TSX 60 participation.")} />
    {snapshot ? <View testID="psychology-freshness">
      {snapshot.source?.startsWith("DEMO") ? <Text style={styles.stale}>{pick("Démonstration", "Demo")}</Text> : null}
      {query.isError || snapshot.stale ? <Text accessibilityRole="alert" style={styles.stale}>
        {query.isError || snapshot.stale_reason !== "refreshing"
          ? pick("Dernières données disponibles", "Latest available data")
          : pick("Relevé précédent · actualisation en cours", "Previous snapshot · refreshing")}
      </Text> : null}
      <Text style={styles.source}>{pick("Séance de l’indice", "Index session")} · {sessionLabel(snapshot.index_session, language)}</Text>
      <Text style={styles.source}>{pick("Largeur TSX 60", "TSX 60 breadth")} · {sessionLabel(snapshot.breadth_session, language)}</Text>
      <Text style={styles.source}>{snapshot.source} · {pick("Calculé le", "Calculated")} {timestampLabel(snapshot.generated_at, language)}</Text>
    </View> : null}
    {snapshot ? <><View style={styles.overview}><Gauge label={psychologyLabel(snapshot.label, language)} score={snapshot.score} /><View style={styles.scale}><Text style={styles.scaleText}>0–20 · {pick("Peur extrême", "Extreme fear")}</Text><Text style={styles.scaleText}>20–40 · {pick("Peur", "Fear")}</Text><Text style={styles.scaleText}>40–60 · {pick("Neutre", "Neutral")}</Text><Text style={styles.scaleText}>60–80 · {pick("Confiance", "Confidence")}</Text><Text style={styles.scaleText}>80–100 · {pick("Confiance extrême", "Extreme confidence")}</Text></View></View><View style={styles.kpis}><View style={styles.kpi}><Text style={styles.kpiValue}>{readingPercent(snapshot.change_20d, language)}</Text><Text style={styles.kpiLabel}>{pick("20 séances", "20 sessions")}</Text></View><View style={styles.kpi}><Text style={styles.kpiValue}>{readingPercent(snapshot.change_50d, language)}</Text><Text style={styles.kpiLabel}>{pick("50 séances", "50 sessions")}</Text></View><View style={styles.kpi}><Text style={styles.kpiValue}>{readingPercent(snapshot.volatility_20d, language)}</Text><Text style={styles.kpiLabel}>{pick("Volatilité 20j", "20d volatility")}</Text></View><View style={styles.kpi}><Text style={styles.kpiValue}>{readingPercent(snapshot.advance_ratio, language)}</Text><Text style={styles.kpiLabel}>{pick("Largeur", "Breadth")}</Text></View></View></> : null}
    <QueryState error={snapshot ? null : query.data ? new Error(pick("Relevé expiré · N/D", "Expired reading · N/A")) : query.error} loading={!snapshot && query.isLoading} onRetry={refresh} />
    <View style={styles.notice}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: economy }} style={styles.economy}
        onPress={() => setEconomy(!economy)}>
        <Text style={styles.componentTitle}>{economy ? "− " : "+ "}{pick("Économie canadienne · hors score. Mêmes titres (n) pour comparer les volatilités.", "Canadian economy · excluded from score")}</Text>
      </Pressable>
      {economy && <CanadianEconomy key={language} active={active} />}
    </View>
    {snapshot ? <Text style={styles.heading}>{pick("COMPOSANTES EXPLICABLES", "EXPLAINABLE COMPONENTS")}</Text> : null}
  </View>;
  const footer = snapshot ? <View style={styles.notice}><Text style={styles.body}>{pick("L’indice Anatole combine plusieurs mesures observables du marché canadien. Il ne constitue pas un indicateur prédictif garanti ni une recommandation.", "The Anatole Index combines several observable measures of the Canadian market. It is neither a guaranteed predictive indicator nor a recommendation.")}</Text></View> : null;
  return <SafeAreaView edges={["bottom"]} style={styles.safe} testID="psychology-screen"><FlatList ListFooterComponent={footer} ListHeaderComponent={header} contentContainerStyle={styles.content} data={components} initialNumToRender={8} keyExtractor={(item) => item.key} refreshControl={<RefreshControl onRefresh={refresh} refreshing={query.isRefetching} tintColor={colors.primary} />} renderItem={({ item }) => snapshot ? <PsychologyCard item={item} snapshot={snapshot} /> : null} testID="psychology-list" /></SafeAreaView>;
}

const styles = createThemedStyles((colors) => ({
  periods: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md },
  period: { minWidth: 48, maxWidth: "100%" },
  selectedPeriod: { borderBottomWidth: 2, borderBottomColor: colors.cyan },
  economy: { minHeight: 48, paddingVertical: spacing.sm, justifyContent: "center", gap: spacing.xs },
  safe: { flex: 1, backgroundColor: colors.background }, content: { padding: spacing.lg, paddingBottom: 100, gap: spacing.md }, header: { gap: spacing.md }, overview: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.lg, padding: spacing.lg, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.lg, backgroundColor: colors.surface }, gauge: { width: 132, height: 132, alignItems: "center", justifyContent: "center" }, gaugeCopy: { position: "absolute", width: 94, alignItems: "center" }, gaugeScore: { ...typography.title, color: colors.text }, gaugeLabel: { ...typography.caption, color: colors.primary, textAlign: "center", fontWeight: "800" }, scale: { minWidth: 110, flex: 1, gap: spacing.xs }, scaleText: { ...typography.caption, color: colors.textMuted }, kpis: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm }, kpi: { minWidth: "46%", flexGrow: 1, gap: spacing.xs, padding: spacing.md, borderRadius: radius.sm, backgroundColor: colors.surfaceRaised }, kpiValue: { ...typography.section, color: colors.text }, kpiLabel: { ...typography.caption, color: colors.textMuted }, stale: { ...typography.caption, color: colors.warning, padding: spacing.sm, borderWidth: 1, borderColor: colors.warning, borderRadius: radius.sm }, heading: { ...typography.section, color: colors.primary, letterSpacing: 1 }, source: { ...typography.caption, color: colors.textSubtle }, component: { gap: spacing.sm, padding: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.surface }, componentTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md }, componentTitle: { flex: 1, ...typography.section, color: colors.text }, componentScore: { ...typography.label, color: colors.primary }, track: { height: 8, overflow: "hidden", borderRadius: radius.pill, backgroundColor: colors.surfaceRaised }, fill: { height: "100%", backgroundColor: colors.cyan }, body: { ...typography.body, color: colors.textMuted }, notice: { padding: spacing.lg, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.surface },
}));
