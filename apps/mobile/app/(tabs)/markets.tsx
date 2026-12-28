import { basketView, sectorNames } from "@anatole/shared/basket";
import { useQuery } from "@tanstack/react-query";
import { router, type Href, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { FlatList, Modal, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CalendarIntelligenceScreen } from "@/src/components/calendar/CalendarIntelligenceScreen";
import { InstitutionsMobileScreen } from "@/src/components/institutions/InstitutionsMobileScreen";
import { GlobalSearchButton } from "@/src/components/search/GlobalSearchButton";
import { MarketHeatmap } from "@/src/components/cockpit/MarketHeatmap";
import { StockRow } from "@/src/components/market";
import { NewsIntelligenceScreen } from "@/src/components/news/NewsIntelligenceScreen";
import { Card, Change, Field, QueryState, Screen, ScreenHeader } from "@/src/components/ui";
import { marketApi } from "@/src/lib/api/market";
import type { MarketTile } from "@/src/lib/api/types";
import { useLocale } from "@/src/lib/i18n";
import { useMobileAccount } from "@/src/providers/MobileAccountProvider";
import { radius, spacing, typography } from "@/src/theme/tokens";
import { createThemedStyles, skyPalette } from "@/src/theme/palettes";
import { useMobileTheme } from "@/src/providers/MobileThemeProvider";

type CockpitUniverse = "tsx60" | "composite" | "tsxv";

function universeLabel(universe: CockpitUniverse) {
  if (universe === "composite") return "TSX Composite";
  if (universe === "tsxv") return "TSX Venture";
  return "TSX 60";
}

const hubs = [
  { id: "cockpit", fr: "Cockpit", en: "Cockpit" },
  { id: "screener", fr: "Screener", en: "Screener" },
  { id: "terminal", fr: "Terminal Pro", en: "Terminal Pro" },
  { id: "psychology", fr: "Psychologie", en: "Psychology" },
  { id: "etf", fr: "Fonds", en: "Funds" },
  { id: "institutions", fr: "Institutions", en: "Institutions" },
  { id: "ipo", fr: "IPO & initiés", en: "IPOs & insiders" },
  { id: "news", fr: "Actualités", en: "News" },
  { id: "calendar", fr: "Calendrier", en: "Calendar" },
] as const;
type Hub = (typeof hubs)[number]["id"];

function first(value?: string | string[]) {
  return Array.isArray(value) ? value[0] : value;
}

function isHub(value?: string): value is Hub {
  return hubs.some((hub) => hub.id === value);
}

function ConstituentsModal({ visible, onClose, items }: { visible: boolean; onClose: () => void; items: MarketTile[] }) {
  useMobileTheme();
  const { pick } = useLocale();
  const [search, setSearch] = useState("");
  const [sector, setSector] = useState("all");
  const sectors = useMemo(() => [...new Set(items.map((item) => item.sector).filter(Boolean))].sort(), [items]);
  const rows = useMemo(() => items
    .filter((item) => sector === "all" || item.sector === sector)
    .filter((item) => `${item.ticker} ${item.name}`.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((left, right) => right.weight - left.weight), [items, search, sector]);
  return <Modal animationType="slide" onRequestClose={onClose} visible={visible}><SafeAreaView edges={["top", "bottom"]} style={styles.listSafe}><View style={styles.listHeader}><Text style={styles.listTitle}>{pick("Constituants", "Constituents")}</Text><Pressable accessibilityLabel={pick("Fermer", "Close")} onPress={onClose} style={styles.close}><Text style={styles.closeText}>×</Text></Pressable></View><View style={styles.filters}><Field autoCapitalize="characters" label={pick("Rechercher", "Search")} onChangeText={setSearch} placeholder={pick("RY, SHOP, énergie…", "RY, SHOP, energy…")} value={search} /><FlatList horizontal data={["all", ...sectors]} keyExtractor={(item) => item} renderItem={({ item }) => <Pressable accessibilityState={{ selected: sector === item }} onPress={() => setSector(item)} style={[styles.filter, sector === item && styles.filterActive]}><Text style={styles.filterText}>{item === "all" ? pick("Tous", "All") : item}</Text></Pressable>} showsHorizontalScrollIndicator={false} /></View><FlatList contentContainerStyle={styles.listContent} data={rows} initialNumToRender={14} keyExtractor={(item) => item.ticker} maxToRenderPerBatch={18} removeClippedSubviews renderItem={({ item }) => <StockRow quote={item} />} windowSize={7} /></SafeAreaView></Modal>;
}

function MarketsNavigation({ hub, onHub }: { hub: Hub; onHub: (hub: Hub) => void }) {
  useMobileTheme();
  const { pick } = useLocale();
  const open = (value: Hub) => {
    if (value === "psychology") router.push("/psychology" as Href);
    else if (value === "terminal") router.push("/terminal" as Href);
    else if (value === "screener") router.push("/screener" as Href);
    else if (value === "etf") router.push("/etf" as Href);
    else if (value === "ipo") router.push("/ipo-insiders" as Href);
    else onHub(value);
  };
  return <><ScreenHeader action={<GlobalSearchButton />} eyebrow={pick("Marchés", "Markets")} title={pick("Marchés canadiens", "Canadian markets")} subtitle={pick("Données économiques, provinciales et de marché vérifiables.", "Verifiable economic, provincial and market data.")} /><View accessibilityRole="tablist" style={styles.hubs}>{hubs.map((item) => <Pressable accessibilityRole="tab" accessibilityState={{ selected: hub === item.id }} key={item.id} onPress={() => open(item.id)} style={[styles.hub, hub === item.id && styles.hubActive]}><Text style={[styles.hubText, hub === item.id && styles.hubTextActive]}>{pick(item.fr, item.en)}</Text></Pressable>)}</View></>;
}

export default function MarketsScreen() {
  useMobileTheme();
  const params = useLocalSearchParams<{ universe?: string | string[]; sector?: string | string[]; hub?: string | string[]; region?: string | string[]; category?: string | string[]; dateRange?: string | string[]; kind?: string | string[]; dayOffset?: string | string[]; ticker?: string | string[] }>();
  const { pick } = useLocale();
  const { workspace, saveWorkspace } = useMobileAccount();
  const requestedHub = first(params.hub);
  const requestedSector = first(params.sector);
  const requestedUniverse = first(params.universe);
  const requestedRegion = first(params.region);
  const requestedCategory = first(params.category);
  const requestedDateRange = first(params.dateRange);
  const requestedKind = first(params.kind);
  const requestedDayOffset = first(params.dayOffset);
  const requestedTicker = first(params.ticker);
  const [hub, setHub] = useState<Hub>(isHub(requestedHub) ? requestedHub : "cockpit");
  const [universe, setUniverse] = useState<CockpitUniverse>(requestedUniverse === "tsx60" || requestedUniverse === "composite" || requestedUniverse === "tsxv" ? requestedUniverse : workspace.data.cockpit_universe);
  const [constituentsOpen, setConstituentsOpen] = useState(false);
  const [calculationOpen, setCalculationOpen] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (isHub(requestedHub)) setHub((current) => current === requestedHub ? current : requestedHub);
      if (requestedUniverse === "tsx60" || requestedUniverse === "composite" || requestedUniverse === "tsxv") setUniverse((current) => current === requestedUniverse ? current : requestedUniverse);
    }, 0);
    return () => clearTimeout(timer);
  }, [requestedHub, requestedUniverse]);

  const cockpit = useQuery({ queryKey: ["cockpit", universe], queryFn: ({ signal }) => marketApi.cockpit(universe, signal), enabled: hub === "cockpit", staleTime: 60_000 });
  const basket = cockpit.data && basketView(cockpit.data, pick("fr", "en") === "fr", sectorNames);
  const bestSector = [...(cockpit.data?.sectors ?? [])].filter((item) => Number.isFinite(item.change_percent)).sort((a, b) => b.change_percent - a.change_percent)[0];
  const navigation = <MarketsNavigation hub={hub} onHub={setHub} />;
  if (hub === "news") return <NewsIntelligenceScreen header={navigation} initialCategory={requestedCategory} initialRegion={requestedRegion} preferredRegions={workspace.data.preferences?.preferred_regions ?? []} />;
  if (hub === "calendar") return <CalendarIntelligenceScreen header={navigation} initialCategory={requestedCategory} initialDateRange={requestedDateRange} initialDayOffset={requestedDayOffset} initialKind={requestedKind} initialRegion={requestedRegion} initialTicker={requestedTicker} />;
  if (hub === "institutions") return <InstitutionsMobileScreen header={navigation} />;

  async function addWatchlist(ticker: string) {
    if (workspace.data.watchlist.includes(ticker)) return;
    await saveWorkspace({ ...workspace.data, watchlist: [...workspace.data.watchlist, ticker] });
  }

  const unavailable = hub !== "cockpit";
  return <Screen onRefresh={hub === "cockpit" ? () => void cockpit.refetch() : undefined} refreshing={cockpit.isRefetching} testID="markets-screen">
    {navigation}
    {hub === "cockpit" ? <>
      <ScrollView horizontal contentContainerStyle={styles.marketTape} showsHorizontalScrollIndicator>
        {(cockpit.data?.constituents ?? []).map((item) => (
          <Pressable key={item.ticker} accessibilityRole="button" onPress={() => router.push({ pathname: "/focus/[ticker]", params: { ticker: item.ticker } })} style={[styles.marketTapeCard, { flexDirection: "row", alignItems: "center", gap: 8 }]}>
            <Text style={styles.marketTapeValue}>{item.symbol}</Text>
            <Text style={styles.marketTapeValue}>{Number.isFinite(item.price) && item.price > 0 ? `$${item.price.toFixed(2)}` : "—"}</Text>
            <Text style={[styles.marketTapeChange, item.change_percent >= 0 ? styles.marketTapePositive : styles.marketTapeNegative]}>{Number.isFinite(item.change_percent) ? `${item.change_percent >= 0 ? "+" : ""}${item.change_percent.toFixed(2)}%` : "—"}</Text>
          </Pressable>
        ))}
      </ScrollView>
      {cockpit.data ? <View style={styles.summaryGrid}>
        {[
          { label: cockpit.data.coverage?.method === "unweighted" ? pick("Moyenne simple","Simple mean") : `${universeLabel(universe)} ${pick("indicatif", "indicative")}`, value: basket?.score },
          { label: pick("Titres en hausse", "Advancing securities"), value: String(cockpit.data.breadth.advancers) },
          { label: pick("Titres en baisse", "Declining securities"), value: String(cockpit.data.breadth.decliners) },
          { label: pick("Meilleur secteur", "Best sector"), value: bestSector?.sector ?? "—", change: bestSector?.change_percent },
          { label: pick("Mise à jour", "Updated"), value: new Date(cockpit.data.generated_at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "America/Toronto" }) + " ET" },
        ].map((item) => <View key={item.label} style={styles.summaryCard}>
          <Text style={styles.summaryLabel}>{item.label}</Text>
          <Text style={styles.summaryValue}>{item.value}</Text>
          {item.change != null ? <Change value={item.change} /> : null}
        </View>)}
      </View> : null}

      <View style={styles.marketViewHeading}>
        <Text style={styles.marketViewLabel}>{pick("Vue du marché", "Market view")}</Text>
        <Text style={styles.marketViewLive}>
          ● {cockpit.isFetching ? pick("Actualisation", "Refreshing") : "Live"}
        </Text>
      </View>

      <View style={styles.segment}>{(["tsx60", "composite", "tsxv"] as const).map((value) => <Pressable accessibilityState={{ selected: universe === value }} key={value} onPress={() => setUniverse(value)} style={[styles.segmentButton, universe === value && styles.segmentActive]}><Text style={[styles.segmentText, universe === value && styles.segmentTextActive]}>{universeLabel(value)}</Text></Pressable>)}</View>
      <QueryState error={!cockpit.data ? cockpit.error : null} loading={cockpit.isLoading} onRetry={() => void cockpit.refetch()} />
      {cockpit.data ? <>
        <Card action={<Pressable onPress={() => setConstituentsOpen(true)} style={styles.link}><Text style={styles.linkText}>{pick("Voir les constituants", "View constituents")}</Text></Pressable>} title={pick("Carte du marché", "Market map")} testID="cockpit-heatmap"><MarketHeatmap initialSector={requestedSector ?? null} onAlert={() => router.push("/alerts")} onOpen={(ticker) => router.push({ pathname: "/focus/[ticker]", params: { ticker } })} onOpenSector={(selectedSector) => router.push({ pathname: "/screener", params: { universe, sector: selectedSector } } as Href)} onWatchlist={(ticker) => void addWatchlist(ticker)} isRefreshing={cockpit.isFetching} tiles={cockpit.data.constituents} /></Card>
        <Card title={pick("Largeur du marché", "Market breadth")}><View style={styles.breadth}><View><Text style={styles.breadthValue}>{cockpit.data.breadth.advancers}</Text><Text style={styles.positive}>{pick("Hausses", "Advancers")}</Text></View><View><Text style={styles.breadthValue}>{cockpit.data.breadth.unchanged}</Text><Text style={styles.neutral}>{pick("Inchangés", "Unchanged")}</Text></View><View><Text style={styles.breadthValue}>{cockpit.data.breadth.decliners}</Text><Text style={styles.negative}>{pick("Baisses", "Decliners")}</Text></View>{basket && <Text style={[styles.breadthValue, basket.scoreSign > 0 ? styles.gain : basket.scoreSign < 0 ? styles.loss : undefined]}>{basket.score}</Text>}</View></Card>
        {basket && <Card title={pick("Contribution sectorielle","Sector contribution")} testID="cockpit-contributions">
          <Text style={styles.neutral}>{basket.notice}</Text>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: calculationOpen }} onPress={() => setCalculationOpen(open => !open)} style={styles.link}>
            <Text style={styles.calculationLabel}>{basket.detailsLabel}</Text>
          </Pressable>
          {calculationOpen && basket.note.map(line => <Text style={styles.coming} key={line}>{line}</Text>)}
          {basket.rows.map((row,i) => <View key={i} style={{marginTop:12}}>
            <Text style={styles.breadthValue}>{row.name} · <Text style={row.sign > 0 ? styles.gain : row.sign < 0 ? styles.loss : undefined}>{row.contribution}</Text></Text>
            <Text style={styles.coming}>{row.weight} · {row.change} · {row.breadth}</Text>
          </View>)}
        </Card>}
        <Card title={pick("Leaders", "Movers")}><Text style={styles.subhead}>{pick("Principales hausses", "Top gainers")}</Text>{cockpit.data.top_gainers.slice(0, 5).map((item) => <StockRow key={item.ticker} quote={item} />)}<Text style={styles.subhead}>{pick("Principales baisses", "Top losers")}</Text>{cockpit.data.top_losers.slice(0, 5).map((item) => <StockRow key={item.ticker} quote={item} />)}</Card>
        <ConstituentsModal items={cockpit.data.constituents} onClose={() => setConstituentsOpen(false)} visible={constituentsOpen} />
      </> : null}
    </> : null}
    {unavailable ? <Card title={hubs.find((item) => item.id === hub)?.fr ?? hub}><Text style={styles.coming}>{pick("Bientôt sur mobile. La migration utilisera le même backend que le web.", "Coming soon to mobile. The migration will use the same backend as the web.")}</Text></Card> : null}
  </Screen>;
}

const styles = createThemedStyles((colors) => ({
  summaryGrid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  summaryCard: { flexGrow: 1, flexBasis: "45%", padding: spacing.md, gap: spacing.sm, borderRadius: radius.lg, borderWidth: 1, borderColor: "#285065", backgroundColor: "#0c2637" },
  summaryLabel: { ...typography.caption, color: "#b4cede" },
  summaryValue: { ...typography.section, color: "#c4deee", fontWeight: "800" },
  marketTape: { gap: spacing.xs, paddingVertical: spacing.xs, paddingRight: spacing.sm },
  marketTapeCard: { minWidth: 118, gap: 2, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceRaised },
  marketTapeLabel: { ...typography.caption, color: colors.textMuted, fontSize: 8, fontWeight: "800", textTransform: "uppercase" },
  marketTapeValue: { ...typography.label, color: colors.text, fontWeight: "800" },
  marketTapeChange: { ...typography.caption, fontWeight: "800" },
  marketTapePositive: { color: colors.positive },
  marketTapeNegative: { color: colors.negative },
  marketViewHeading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: spacing.xs },
  marketViewLabel: { ...typography.caption, color: colors.textMuted, fontWeight: "800", textTransform: "uppercase" },
  marketViewLive: { ...typography.caption, color: colors.positive, fontWeight: "800" },
  calculationLabel: { ...typography.caption, color: colors.text, fontWeight: "700", textDecorationLine: "underline" },
  gain: { color: colors === skyPalette ? "#006853" : colors.positive },
  loss: { color: colors === skyPalette ? "#A92342" : "#FF9BAD" },
  hubs: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs }, hub: { minHeight: 44, flexGrow: 1, justifyContent: "center", paddingHorizontal: spacing.sm, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceRaised }, hubActive: { borderColor: colors.primary, backgroundColor: "rgba(44,156,255,.18)" }, hubText: { ...typography.caption, color: colors.textMuted, textAlign: "center" }, hubTextActive: { color: colors.text, fontWeight: "800" },
  segment: { flexDirection: "row", padding: spacing.xs, backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border }, segmentButton: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: radius.sm }, segmentActive: { backgroundColor: colors.primarySurfaceStrong }, segmentText: { ...typography.label, color: colors.textMuted }, segmentTextActive: { color: colors.onPrimary },
  link: { minHeight: 44, justifyContent: "center" }, linkText: { ...typography.caption, color: colors.primary, fontWeight: "800" }, breadth: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: spacing.md }, breadthValue: { ...typography.section, color: colors.text }, positive: { ...typography.caption, color: colors.positive }, negative: { ...typography.caption, color: colors.negative }, neutral: { ...typography.caption, color: colors.textMuted }, subhead: { ...typography.label, color: colors.primary, marginTop: spacing.sm, textTransform: "uppercase" }, coming: { ...typography.body, color: colors.textMuted },
  listSafe: { flex: 1, backgroundColor: colors.background }, listHeader: { minHeight: 64, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: spacing.lg, borderBottomWidth: 1, borderBottomColor: colors.border }, listTitle: { ...typography.title, color: colors.text }, close: { width: 44, height: 44, alignItems: "center", justifyContent: "center" }, closeText: { fontSize: 30, color: colors.text }, filters: { gap: spacing.sm, padding: spacing.lg }, filter: { minHeight: 44, justifyContent: "center", paddingHorizontal: spacing.md, marginRight: spacing.xs, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border }, filterActive: { borderColor: colors.primary, backgroundColor: "rgba(44,156,255,.18)" }, filterText: { ...typography.caption, color: colors.text }, listContent: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xl },
}));
