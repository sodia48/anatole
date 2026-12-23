import { quotedLine } from "@anatole/shared/portfolio";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { AppState, Text } from "react-native";
import { Button, Card, QueryState, Screen, ScreenHeader } from "@/src/components/ui";
import { IntelligenceActions } from "@/src/components/search/IntelligenceActions";
import { workspaceApi } from "@/src/lib/api/workspace";
import type { PortfolioPositionInput } from "@/src/lib/api/types";
import { useLocale } from "@/src/lib/i18n";
import { useMobileAccount } from "@/src/providers/MobileAccountProvider";
import { spacing, typography } from "@/src/theme/tokens";
import { PortfolioAllocation } from "./PortfolioAllocation";
import { PortfolioContribution } from "./PortfolioContribution";
import { PortfolioCorrelation } from "./PortfolioCorrelation";
import { PortfolioEditor } from "./PortfolioEditor";
import { PortfolioOverview } from "./PortfolioOverview";
import { PortfolioPerformance } from "./PortfolioPerformance";
import { PortfolioPositions } from "./PortfolioPositions";
import { PortfolioRisk } from "./PortfolioRisk";
import { PortfolioStressTests } from "./PortfolioStressTests";
import { createThemedStyles } from "@/src/theme/palettes";
import { useMobileTheme } from "@/src/providers/MobileThemeProvider";

export function PortfolioIntelligenceScreen() {
  useMobileTheme();
  const { state, workspace, saveWorkspace } = useMobileAccount();
  const { pick } = useLocale();
  const queryClient = useQueryClient();
  const [appActive, setAppActive] = useState(AppState.currentState !== "background" && AppState.currentState !== "inactive");
  const all = workspace.data.portfolio;
  const positions = all.filter(quotedLine);
  const statements = all.filter((row) => !quotedLine(row));
  const remove = (row: PortfolioPositionInput) => void save(all.filter((item) => item !== row));
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      const active = next === "active";
      setAppActive(active);
      if (!active) void queryClient.cancelQueries({ queryKey: ["portfolio"] });
    });
    return () => subscription.remove();
  }, [queryClient]);
  const fastQuery = useQuery({ queryKey: ["portfolio", "fast", positions], queryFn: ({ signal }) => workspaceApi.portfolio(positions, signal, true), enabled: appActive && positions.length > 0, staleTime: 60_000 });
  const fullQuery = useQuery({ queryKey: ["portfolio", "full", positions], queryFn: ({ signal }) => workspaceApi.portfolio(positions, signal), enabled: appActive && positions.length > 0 && Boolean(fastQuery.data), staleTime: 300_000 });
  const snapshot = positions.length ? fullQuery.data ?? fastQuery.data : undefined;
  const save = async (next: PortfolioPositionInput[]) => saveWorkspace({ ...workspace.data, portfolio: next });
  return <Screen onRefresh={positions.length ? () => void Promise.allSettled([fastQuery.refetch(), fullQuery.refetch()]) : undefined} refreshing={fastQuery.isRefetching || fullQuery.isRefetching} testID="portfolio-screen"><ScreenHeader action={<IntelligenceActions surface="portfolio" />} eyebrow={pick("PORTFOLIO INTELLIGENCE", "PORTFOLIO INTELLIGENCE")} title={pick("Portefeuille 2.0", "Portfolio 2.0")} subtitle={pick("Mesures observées, reconstitutions couvertes et scénarios historiques — sans recommandation.", "Observed metrics, coverage-aware reconstructions and historical scenarios — without recommendations.")} />
    {state !== "authenticated" ? <Card><Text style={styles.muted}>{pick("Mode local. Connectez-vous pour synchroniser votre portefeuille.", "Local mode. Sign in to sync your portfolio.")}</Text><Button label={pick("Se connecter", "Sign in")} onPress={() => router.push("/(auth)/login")} /></Card> : null}
    {statements.length ? <Card title={pick("Liquidités et obligations hors cotations", "Cash and bonds outside equity quotes")}><PortfolioPositions positions={[]} requestedPositions={statements} onRemove={remove} /></Card> : null}
    <PortfolioEditor onSave={save} positions={all} />
    {!all.length ? <Card><Text style={styles.empty}>{pick("Votre portefeuille est vide. Ajoutez une position pour lancer l’analyse.", "Your portfolio is empty. Add a position to start the analysis.")}</Text></Card> : null}
    <QueryState error={!snapshot ? fastQuery.error : null} loading={!snapshot && fastQuery.isLoading} onRetry={() => void fastQuery.refetch()} />
    {snapshot && (fastQuery.isError || fullQuery.isError) ? <Text style={styles.stale}>{pick("Dernières données disponibles", "Latest available data")}</Text> : null}
    {positions.some(item => item.statement) && <Text style={styles.muted}>{pick("Actions et FNB importés inclus aux cours disponibles. Les liquidités et obligations restent aux valeurs du relevé.", "Imported stocks and ETFs use available quotes. Cash and bonds retain statement values.")}</Text>}
    {snapshot ? <><PortfolioOverview snapshot={snapshot} /><PortfolioAllocation currencies={snapshot.currency_allocation} sectors={snapshot.sector_allocation} />{fullQuery.data ? <><PortfolioPerformance horizons={fullQuery.data.performance_horizons} /><PortfolioContribution results={fullQuery.data.contribution_horizons} /><PortfolioRisk reading={fullQuery.data.risk_reading} risk={fullQuery.data.risk} /><PortfolioCorrelation correlation={fullQuery.data.correlation} /><PortfolioStressTests items={fullQuery.data.stress_tests} /></> : <Card><QueryState error={fullQuery.error} loading={fullQuery.isLoading} onRetry={() => void fullQuery.refetch()} /><Text style={styles.muted}>{pick("L’intelligence historique se charge sans bloquer la valorisation.", "Historical intelligence loads without blocking valuation.")}</Text></Card>}<PortfolioPositions onRemove={remove} positions={snapshot.positions} requestedPositions={positions} />{fullQuery.data?.methodology ? <Text style={styles.methodology}>{fullQuery.data.methodology}</Text> : null}</> : null}
  </Screen>;
}

const styles = createThemedStyles((colors) => ({ muted: { ...typography.body, color: colors.textMuted }, empty: { ...typography.body, color: colors.textMuted, textAlign: "center", padding: spacing.lg }, stale: { ...typography.caption, color: colors.warning, fontWeight: "800" }, methodology: { ...typography.caption, color: colors.textSubtle, paddingBottom: spacing.xl } }));
