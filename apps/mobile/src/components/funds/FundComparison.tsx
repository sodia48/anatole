import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Modal, Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button, Card, QueryState } from "@/src/components/ui";
import { fundsApi, type FundWindow } from "@/src/lib/api/funds";
import { useMobileTheme } from "@/src/providers/MobileThemeProvider";
import { createThemedStyles, radius, spacing, typography } from "@/src/theme/tokens";
import { Chip, Fact, FundLink, FundSource, FundStamp, PeriodPicker, ui, useFundFormat, webFundUrl } from "./FundUi";

export type Selection = { codes: string[]; toggle: (code: string) => void };

export function toggleCode(codes: string[], code: string) {
  if (codes.includes(code)) return codes.filter(item => item !== code);
  return codes.length < 5 ? [...codes, code] : codes;
}

export function CompareToggle({ selection, code }: { selection: Selection; code: string }) {
  useMobileTheme();
  const { pick } = useFundFormat();
  const selected = selection.codes.includes(code);
  const disabled = !selected && selection.codes.length >= 5;
  const action = selected ? pick("Retirer du comparateur", "Remove from comparison") : pick("Ajouter au comparateur", "Add to comparison");
  return <Pressable accessibilityRole="checkbox" accessibilityLabel={`${action} · ${code}`}
    accessibilityState={{ checked: selected, disabled }} disabled={disabled} onPress={() => selection.toggle(code)}
    style={[styles.toggle, selected && ui.active, disabled && styles.disabled]} testID={`compare-${code}`}>
    <Text style={styles.symbol}>{selected ? "✓" : "+"}</Text>
  </Pressable>;
}

function Comparison({ codes, period }: { codes: string[]; period: FundWindow }) {
  useMobileTheme();
  const { label, language, mer, money, nav, nd, pct, pick } = useFundFormat();
  const { width } = useWindowDimensions();
  const cardWidth = Math.min(320, Math.max(230, width * 0.77));
  const query = useQuery({
    queryKey: ["fund-comparison", codes, period],
    queryFn: ({ signal }) => fundsApi.compare(codes, period, signal),
    staleTime: 0, gcTime: 0, refetchOnMount: "always", refetchOnWindowFocus: "always",
  });
  const data = query.isError || query.isFetching || query.isPaused ? undefined : query.data;
  return <ScrollView>
    <QueryState loading={query.isFetching} error={!data ? query.error : null} onRetry={() => void query.refetch()} />
    {data?.stale && <Text style={ui.warning} accessibilityRole="alert">
      {pick("Source inaccessible. Chiffres masqués.", "Source unavailable. Figures hidden.")}</Text>}
    <ScrollView horizontal snapToInterval={cardWidth + spacing.md} decelerationRate="fast" contentContainerStyle={styles.cards}>
      {data?.items.map(fund => <View key={fund.code} style={{ width: cardWidth }}>
        <Card title={fund.code}>
        <Text style={ui.name}>{fund.name}</Text>
        <Text style={ui.note}>{fund.manager} · {fund.currency} · {fund.kind === "etf" ? pick("FNB", "ETF") : `${pick("Série", "Series")} ${fund.series}`}</Text>
        <Text style={ui.copy}>{label(fund.category)}</Text>
        {fund.exposure && <Text style={ui.note}>{fund.exposure}</Text>}
        {fund.document_only && <Text style={ui.note}>{pick("Données chiffrées à vérifier dans le document officiel.",
          "Check the official document for figures.")}</Text>}
        <FundSource fund={fund} />
        <Fact label={mer} value={pct(fund.mer_pct)} />
        <FundStamp fund={fund} field="mer_pct" />
        <Fact label={pick("Frais de gestion", "Management fee")} value={pct(fund.management_fee_pct)} />
        <FundStamp fund={fund} field="management_fee_pct" />
        {fund.kind === "mutual" ? <>
          <Text style={ui.note}>{pick("Document", "Document")} · {fund.as_of ?? nd}</Text>
          <Fact label={pick("Valeur liquidative", "Net asset value")} value={nav(fund.nav, fund.currency)} />
          <FundStamp fund={fund} field="nav" />
          <Fact label={pick("Rendement publié", "Published return")} value={pct(fund.published_return)} />
          <FundStamp fund={fund} field="returns" />
          {fund.published_return == null && !!fund.returns && <Text style={ui.note}>{pick(
            "Période, date ou devise incompatible. Consultez la fiche de la série.",
            "Mismatched period, date or currency. Check the series details.")}</Text>}
          {fund.published_return != null && <Text style={ui.note}>{pick(
            "Net, distributions réinvesties, annualisé au-delà d’un an.",
            "Net with distributions reinvested, annualized beyond a year.")}</Text>}
          <Fact label={pick("Rendement total cumulé", "Cumulative total return")} value={pct(fund.published_cumulative)} />
          <Fact label={pick("Variation de la VL", "NAV change")} value={pct(fund.nav_change)} />
        </> : <Fact label={pick("Variation du cours", "Price change")} value={pct(fund.price_change)} />}
        <Fact label={pick("Variation annualisée", "Annualized change")} value={pct(fund.annualized_change)} />
        {!!fund.start && !!fund.end && <Text style={ui.note}>{fund.start} – {fund.end}</Text>}
        {fund.kind === "mutual" && <>
          <Fact label={pick("Minimum", "Minimum")} value={money(fund.minimum, fund.currency)} />
          <Fact label={pick("Actif du fonds", "Fund assets")} value={money(fund.assets, fund.currency, true)} />
          {!!fund.assets_date && <Text style={ui.note}>{fund.assets_date}</Text>}
          <Fact label={pick("Risque publié", "Published risk")} value={label(fund.risk)} />
          <FundStamp fund={fund} field="risk" />
          <Fact label="Distributions" value={label(fund.distributions)} />
          <Fact label={pick("Indice", "Benchmark")} value={fund.benchmark || nd} />
          <Text style={ui.note}>{(language === "fr" ? fund.conditions_fr : fund.conditions_en) || nd}</Text>
        </>}
        {!!fund.calendar_returns && <>
          <Text style={ui.name}>{fund.kind === "mutual" ? pick("Rendements civils", "Calendar returns")
            : pick("Variation du cours par année civile", "Calendar price changes")}</Text>
          {Object.keys(fund.calendar_returns).sort().reverse().map(year =>
            <Fact key={year} label={year} value={pct(fund.calendar_returns?.[year])} />)}
        </>}
        {!!fund.holdings?.length && <>
          <Text style={ui.name}>{pick("Principales positions", "Top holdings")} · {fund.holdings_date ?? nd}</Text>
          {fund.holdings.map((position, index) => <Fact key={index} label={position.name} value={pct(position.weight_pct)} />)}
        </>}
        </Card>
      </View>)}
    </ScrollView>
  </ScrollView>;
}

export function CompareTray({ selection, open, onOpen }: { selection: Selection; open: boolean; onOpen: (show: boolean) => void }) {
  useMobileTheme();
  const { pick } = useFundFormat();
  const [period, setPeriod] = useState<FundWindow>("1y");
  const { codes, toggle } = selection;
  if (!codes.length) return null;
  return <View style={styles.tray}>
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      {codes.map(code => <Chip key={code} active label={`${code} ×`} onPress={() => toggle(code)} />)}
    </ScrollView>
    <Button label={`${pick("Comparer", "Compare")} · ${codes.length}/5`} disabled={codes.length < 2} onPress={() => onOpen(true)} />
    {open && <Modal visible animationType="slide" onRequestClose={() => onOpen(false)}>
      <SafeAreaView style={styles.modal}>
        <View style={styles.top}>
          <Text accessibilityRole="header" style={styles.title}>{pick("Comparaison", "Comparison")}</Text>
          <Button label={pick("Fermer", "Close")} onPress={() => onOpen(false)} variant="secondary" />
        </View>
        <Text style={ui.note}>{pick("Balayez pour comparer. Les variations de cours et de VL excluent le réinvestissement des distributions. Les frais de gestion sont inclus dans le RFG.",
          "Swipe to compare. Price and NAV changes exclude reinvested distributions. Management fees are included in the MER.")}</Text>
        <View><PeriodPicker period={period} onChange={setPeriod} /></View>
        <Comparison codes={codes} period={period} />
        <FundLink url={webFundUrl(codes, period)} label={pick("Comparaison sur le Web", "Compare on the web")} />
      </SafeAreaView>
    </Modal>}
  </View>;
}

const styles = createThemedStyles(colors => ({
  toggle: { width: 44, height: 44, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  symbol: { ...typography.section, color: colors.text },
  disabled: { opacity: 0.4 },
  tray: { flexDirection: "row", alignItems: "center", gap: spacing.sm, padding: spacing.md, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface },
  modal: { flex: 1, backgroundColor: colors.background, padding: spacing.lg, gap: spacing.md },
  top: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  title: { ...typography.section, color: colors.text, flex: 1 },
  cards: { gap: spacing.md, paddingBottom: spacing.md },
}));
