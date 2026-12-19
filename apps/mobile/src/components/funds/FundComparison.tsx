import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Modal, Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button, Card, QueryState } from "@/src/components/ui";
import { fundsApi, type FundWindow } from "@/src/lib/api/funds";
import { useMobileTheme } from "@/src/providers/MobileThemeProvider";
import { createThemedStyles, radius, spacing, typography } from "@/src/theme/tokens";
import { Chip, Fact, FundLink, ui, useFundFormat, webFundUrl } from "./FundUi";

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

function Comparison({ codes }: { codes: string[] }) {
  useMobileTheme();
  const { label, mer, money, nd, pct, pick } = useFundFormat();
  const { width } = useWindowDimensions();
  const cardWidth = Math.min(320, Math.max(230, width * 0.77));
  const [period, setPeriod] = useState<FundWindow>("1y");
  const query = useQuery({
    queryKey: ["fund-comparison", codes, period],
    queryFn: ({ signal }) => fundsApi.compare(codes, period, signal),
    staleTime: 120_000,
  });
  return <ScrollView>
    <View style={styles.periods}>
      {(["1y", "3y", "5y"] as const).map(key => <Chip key={key} active={key === period}
        label={pick(key === "1y" ? "1 an" : key[0] + " ans", key === "1y" ? "1 year" : key[0] + " years")}
        onPress={() => setPeriod(key)} />)}
    </View>
    <QueryState loading={query.isLoading} error={!query.data ? query.error : null} onRetry={() => void query.refetch()} />
    {query.data && query.isError && <Text style={ui.warning}>{pick("Dernières données disponibles", "Last available data")}</Text>}
    <ScrollView horizontal snapToInterval={cardWidth + spacing.md} decelerationRate="fast" contentContainerStyle={styles.cards}>
      {query.data?.items.map(fund => <View key={fund.code} style={{ width: cardWidth }}>
        <Card title={fund.code}>
        <Text style={ui.name}>{fund.name}</Text>
        <Text style={ui.note}>{fund.manager} · {fund.currency} · {fund.kind === "etf" ? pick("FNB", "ETF") : `${pick("Série", "Series")} ${fund.series}`}</Text>
        <Text style={ui.copy}>{label(fund.category)}</Text>
        {fund.exposure && <Text style={ui.note}>{fund.exposure}</Text>}
        <Fact label={mer} value={pct(fund.mer_pct)} />
        {fund.kind === "mutual" ? <>
          <Fact label={pick("Minimum", "Minimum")} value={money(fund.minimum, fund.currency)} />
          <Fact label={pick("Risque publié", "Published risk")} value={label(fund.risk)} />
          <Text style={ui.note}>{pick("Document", "Document")} · {fund.as_of ?? nd}</Text>
          <Fact label={pick("Rendement publié", "Published return")} value={pct(fund.published_return)} />
          {!!fund.returns_date && <Text style={ui.note}>{fund.returns_date}</Text>}
        </> : <>
          <Fact label={pick("Variation du cours", "Price change")} value={pct(fund.price_change)} />
          {!!fund.start && !!fund.end && <Text style={ui.note}>{fund.start} – {fund.end}</Text>}
        </>}
        {!!fund.calendar_returns && <>
          <Text style={ui.name}>{pick("Rendements civils", "Calendar returns")}</Text>
          {Object.keys(fund.calendar_returns).sort().reverse().map(year =>
            <Fact key={year} label={year} value={pct(fund.calendar_returns?.[year])} />)}
        </>}
        <FundLink url={fund.source_url} label="Source" />
        </Card>
      </View>)}
    </ScrollView>
  </ScrollView>;
}

export function CompareTray({ selection, open, onOpen }: { selection: Selection; open: boolean; onOpen: (show: boolean) => void }) {
  useMobileTheme();
  const { pick } = useFundFormat();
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
        <Text style={ui.note}>{pick("Balayez pour voir les fonds. La variation du cours des FNB exclut les distributions et diffère du rendement publié des fonds communs.",
          "Swipe through funds. ETF price changes exclude distributions and differ from mutual funds’ published returns.")}</Text>
        <Comparison codes={codes} />
        <FundLink url={webFundUrl(codes)} label={pick("Comparaison sur le Web", "Compare on the web")} />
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
  periods: { flexDirection: "row", marginBottom: spacing.md },
}));
