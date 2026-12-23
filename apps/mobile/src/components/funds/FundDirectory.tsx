import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Button, Card, Field, QueryState } from "@/src/components/ui";
import { fundsApi, type Filters, type Fund } from "@/src/lib/api/funds";
import { useMobileTheme } from "@/src/providers/MobileThemeProvider";
import { createThemedStyles, radius, spacing, typography } from "@/src/theme/tokens";
import { CompareToggle, type Selection } from "./FundComparison";
import { Chip, FundLink, FundSource, FundStamp, ui, useFundFormat } from "./FundUi";

function ManagedPortfolios() {
  useMobileTheme();
  const { language, pick, mer } = useFundFormat();
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: ["managed-portfolios"],
    queryFn: ({ signal }) => fundsApi.managed(signal),
    enabled: open,
    staleTime: 3_600_000,
  });
  const fr = language === "fr";
  const items = query.data?.items.filter(p => p.kind === "managed" && p.manager === "Wealthsimple");
  return <>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} testID="managed-portfolios"
      onPress={() => setOpen(value => !value)} style={ui.link}>
      <Text style={ui.linkText}>Wealthsimple · {pick("Portefeuilles gérés", "Managed portfolios")} {open ? "−" : "+"}</Text>
    </Pressable>
    {open && <>
      <Text style={ui.note}>{pick("Ces services sont exclus de la comparaison des titres. Consultez le barème officiel pour les montants à jour.",
        "These services are separate from fund comparisons. Check the official fee schedule for current amounts.")}</Text>
      <QueryState loading={query.isLoading} error={!items ? query.error : null}
        empty={!!items && !items.length} onRetry={() => void query.refetch()} />
      {items && query.isError && <Text style={ui.warning}>{pick("Dernières données disponibles", "Last available data")}</Text>}
      {items?.map(item => <Card key={item.name_en} title={fr ? item.name_fr : item.name_en}>
        <Text style={ui.copy}>{fr ? item.conditions_fr : item.conditions_en}</Text>
        <Text style={ui.name}>{pick("Frais du service", "Service fee")}</Text>
        <Text style={ui.copy}>{fr ? item.service_fee_fr : item.service_fee_en}</Text>
        <Text style={ui.name}>{pick("RFG des fonds", "Fund MER")}</Text>
        <Text style={ui.copy}>{fr ? item.underlying_mer_fr : item.underlying_mer_en}</Text>
        <Text style={ui.note}>{pick("Vérifié le", "Verified on")} {item.verified_at}</Text>
        <FundLink label={pick("Consulter le portefeuille", "View portfolio")}
          url={fr ? item.source_url_fr : item.source_url} />
        <FundLink label={pick("Tarifs et", "Fees and") + " " + mer} url={fr ? item.fees_url_fr : item.fees_url} />
      </Card>)}
    </>}
  </>;
}

function FundRow({ item, selection }: { item: Fund; selection: Selection }) {
  useMobileTheme();
  const { label, mer, nav, pct, pick } = useFundFormat();
  const mutual = item.kind === "mutual";
  function open() {
    if (mutual) router.push({ pathname: "/fund/[code]", params: { code: item.code } });
    else router.push({ pathname: "/etf/[ticker]", params: { ticker: item.code } });
  }
  return <View style={styles.row}>
    <View style={styles.actions}>
      <Pressable accessibilityRole="button" onPress={open} style={styles.main} testID={`fund-row-${item.code}`}>
        <Text style={ui.note}>
          {mutual ? `${pick("Série", "Series")} ${item.series}` : pick("FNB", "ETF")} · {item.currency} · {item.manager}
        </Text>
        <Text style={ui.name}>{item.name}</Text>
        <View style={styles.meta}>
          <Text style={styles.code}>{item.code}</Text>
          <Text style={ui.note}>{label(item.category)}</Text>
          {mutual && <Text style={ui.note}>{mer} {pct(item.mer_pct)}
            {item.coverage?.mer_pct?.as_of && " · " + item.coverage.mer_pct.as_of}
            {item.coverage?.mer_pct?.status === "stale" && pick(" · Périmé", " · Outdated")}</Text>}
          {mutual && item.nav != null && item.nav_date && <Text style={ui.note}>
            {pick("VL", "NAV")} {nav(item.nav, item.currency)} · {item.nav_date}
            {item.coverage?.nav?.status === "stale" && pick(" · Périmé", " · Outdated")}</Text>}
        </View>
      </Pressable>
      <CompareToggle code={item.code} selection={selection} />
    </View>
    {mutual && item.nav == null && <FundStamp fund={item} field="nav" />}
    {mutual && item.mer_pct == null && <FundStamp fund={item} field="mer_pct" />}
    {mutual && item.mer_pct == null && <FundSource fund={item} />}
  </View>;
}

export function FundDirectory({ kind, selection }: { kind: Filters["kind"]; selection: Selection }) {
  useMobileTheme();
  const { label, pick } = useFundFormat();
  const [search, setSearch] = useState("");
  const [q, setQuery] = useState("");
  const [manager, setManager] = useState("");
  const [category, setCategory] = useState("");
  const [sort, setSort] = useState<Filters["sort"]>("name");
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const filters = { kind, q, manager, category, sort };
  const query = useInfiniteQuery({
    queryKey: ["funds-directory", filters],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => fundsApi.directory(filters, pageParam, signal),
    getNextPageParam: (page, _pages, offset) => {
      const next = offset + page.items.length;
      return page.items.length && next < page.total ? next : undefined;
    },
    staleTime: 0, gcTime: 0, refetchOnMount: "always", refetchOnWindowFocus: "always",
  });
  const data = query.isError || query.isRefetching || query.isPaused ? undefined : query.data;
  const first = data?.pages[0];
  const rows = useMemo(() => data?.pages.flatMap(page => page.items) ?? [], [data]);
  return <FlatList
    data={rows}
    keyboardShouldPersistTaps="handled"
    keyboardDismissMode="on-drag"
    contentContainerStyle={styles.content}
    keyExtractor={item => item.code}
    refreshing={query.isRefetching}
    onRefresh={() => void query.refetch()}
    initialNumToRender={10}
    renderItem={({ item }) => <FundRow item={item} selection={selection} />}
    ListHeaderComponent={<View style={styles.header}>
      {kind === "all" && <ManagedPortfolios />}
      <Field label={pick("Rechercher", "Search")} autoCorrect={false} maxLength={90} value={search}
        onChangeText={setSearch} placeholder={pick("Nom, code, gestionnaire…", "Name, code, manager…")} />
      <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false}>
        <Chip active={!manager} label={pick("Tous les gestionnaires", "All managers")} onPress={() => setManager("")} />
        {first?.managers.map(item => <Chip key={item.name} active={manager === item.name}
          label={item.name} onPress={() => setManager(item.name)} />)}
      </ScrollView>
      <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false}>
        <Chip active={!category} label={pick("Toutes les catégories", "All categories")} onPress={() => setCategory("")} />
        {first?.categories.map(key => <Chip key={key} active={category === key} label={label(key)} onPress={() => setCategory(key)} />)}
      </ScrollView>
      <View style={styles.meta}>
        <Text style={ui.note}>{first ? `${rows.length} / ${first.total}` : "…"}</Text>
        <Chip active={sort === "mer"} label={pick("RFG croissant", "Lowest MER")} onPress={() => setSort(sort === "name" ? "mer" : "name")} />
      </View>
      <Text style={ui.note}>{pick("Touchez + pour comparer jusqu’à cinq fonds.", "Tap + to compare up to five funds.")}</Text>
      {first?.stale && <Text accessibilityRole="alert" style={ui.warning}>
        {pick("Source inaccessible. Chiffres masqués.", "Source unavailable. Figures hidden.")}
      </Text>}
      <QueryState loading={query.isLoading} error={!first ? query.error : null} onRetry={() => void query.refetch()} />
    </View>}
    ListEmptyComponent={first ? <Text style={ui.copy}>{pick("Aucun résultat avec ces filtres.", "No matches for these filters.")}</Text> : null}
    ListFooterComponent={query.hasNextPage ? <Button
      label={query.isFetchNextPageError ? pick("Réessayer", "Retry") : pick("Voir plus", "Load more")}
      onPress={() => void query.fetchNextPage()} disabled={query.isFetching} variant="secondary" /> : null}
  />;
}

const styles = createThemedStyles(colors => ({
  content: { padding: spacing.lg, paddingBottom: 60 },
  header: { gap: spacing.sm, marginBottom: spacing.md },
  row: { gap: spacing.sm, paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  actions: { flexDirection: "row", gap: spacing.sm, alignItems: "center" },
  main: { flex: 1, minWidth: 0, gap: spacing.xs },
  meta: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  code: { ...typography.label, color: colors.text, backgroundColor: colors.primarySurface, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: radius.sm },
}));
