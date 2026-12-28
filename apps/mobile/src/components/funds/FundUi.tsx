import Constants from "expo-constants";
import { useState } from "react";
import { Linking, Pressable, ScrollView, Text, View } from "react-native";
import { moneyOrNd, percentOrNd, valueOrNd } from "@/src/components/focus/format";
import { useLocale } from "@/src/lib/i18n";
import type { Fund, FundField, FundWindow } from "@/src/lib/api/funds";
import { useMobileTheme } from "@/src/providers/MobileThemeProvider";
import { createThemedStyles, radius, spacing, typography } from "@/src/theme/tokens";

const labels: Record<string, [string, string]> = {
  balanced: ["Équilibré", "Balanced"],
  canadian_equity: ["Actions canadiennes", "Canadian equity"],
  fixed_income: ["Titres à revenu fixe", "Fixed income"],
  global_equity: ["Actions mondiales", "Global equity"],
  international_equity: ["Actions internationales", "International equity"],
  money_market: ["Marché monétaire", "Money market"],
  us_equity: ["Actions américaines", "US equity"],
  low: ["Faible", "Low"],
  low_medium: ["Faible à moyen", "Low to medium"],
  medium: ["Moyen", "Medium"],
  medium_high: ["Moyen à élevé", "Medium to high"],
  high: ["Élevé", "High"],
  monthly: ["Chaque mois", "Monthly"],
  quarterly: ["Chaque trimestre", "Quarterly"],
  annually: ["Chaque année", "Annually"],
  semi_annually: ["Chaque semestre", "Semi-annually"],
};

export function useFundFormat() {
  const { language, pick } = useLocale();
  const nd = pick("N/D", "N/A");
  return {
    language, pick, nd, mer: pick("RFG", "MER"),
    label(value?: string) {
      if (!value) return nd;
      const pair = labels[value];
      return Array.isArray(pair) ? pick(...pair) : value;
    },
    pct: (n?: number | null) => Number.isFinite(n) ? percentOrNd(n, language) : nd,
    nav: (n: number | undefined, currency: string) => Number.isFinite(n) ? `${valueOrNd(n, 4, language)} ${currency}` : nd,
    money: (n: number | undefined, currency: string, compact = false) =>
      Number.isFinite(n) ? moneyOrNd(n, currency, compact, language) : nd,
  };
}

function secureUrl(value?: string | null): URL | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

export function webFundUrl(codes: string[], period?: FundWindow): string | null {
  const base = secureUrl(Constants.expoConfig?.extra?.webUrl);
  if (!base || !codes.length || codes.length > 5 || codes.some(code => !/^[A-Z0-9.-]{1,20}$/.test(code))) return null;
  const query = codes.length === 1 ? `view=analysis&code=${codes[0]}` : `view=compare&selected=${codes.join(",")}`;
  return `${base.origin}/etf?${query}${period ? "&window=" + encodeURIComponent(period) : ""}`;
}

export function FundLink({ url, label }: { url?: string | null; label: string }) {
  useMobileTheme();
  const { pick } = useLocale();
  const [failed, setFailed] = useState(false);
  const valid = secureUrl(url);
  if (!valid) return null;
  return <View>
    <Pressable accessibilityRole="link" accessibilityLabel={label} style={ui.link}
      onPress={() => { setFailed(false); void Linking.openURL(valid.href).catch(() => setFailed(true)); }}>
      <Text style={ui.linkText}>{label} ↗</Text>
    </Pressable>
    {failed && <Text accessibilityRole="alert" style={ui.warning}>{pick("Impossible d’ouvrir le lien.", "Unable to open link.")}</Text>}
  </View>;
}

export function AnalysisLink({ code, period }: { code: string; period?: FundWindow }) {
  const { pick } = useLocale();
  return <FundLink url={webFundUrl([code], period)} label={pick("Analyse complète sur le Web", "Full analysis on the web")} />;
}

export function FundSource({ fund }: { fund: Fund }) {
  useMobileTheme();
  const { pick } = useLocale();
  const label = fund.document_only ? pick("Document du fonds", "Fund document") + " · " + fund.code
    : pick("Source officielle", "Official source");
  return <>
    {fund.document_only && Object.values(fund.coverage ?? {}).some(field => field.status === "rights_pending") &&
      <Text style={ui.note}>{pick("Diffusion en attente d’autorisation", "Redistribution pending approval")}</Text>}
    {fund.kind === "mutual" && !secureUrl(fund.source_url)
      ? <Text selectable style={ui.note}>{pick(
        `Recherchez ${fund.code} sur le site de ${fund.manager}`,
        `Search for ${fund.code} on ${fund.manager}’s website`)}</Text>
      : <FundLink label={label} url={fund.source_url} />}
  </>;
}

export function FundStamp({ fund, field }: { fund: Fund; field: FundField }) {
  useMobileTheme();
  const { pick } = useLocale();
  const info = fund.coverage?.[field];
  if (info?.status === "unavailable") {
    return <Text style={ui.warning}>{pick("Source inaccessible", "Source unavailable")}</Text>;
  }
  if (info?.status === "rights_pending") {
    if (fund.document_only) return null;
    return <Text style={ui.note}>{pick("Diffusion en attente d’autorisation", "Redistribution pending approval")}</Text>;
  }
  if (info?.status === "not_supplied") {
    return <Text style={ui.note}>{pick("Non fourni", "Not supplied")}</Text>;
  }
  const date = info?.as_of ?? (field === "nav" ? fund.nav_date : field === "returns" ? fund.returns_date : undefined);
  if (!date) return null;
  const stale = info?.status === "stale";
  return <>
    <Text style={stale ? ui.warning : ui.note}>{date}{stale && pick(" · Périmé", " · Outdated")}</Text>
    {info?.source_url && info.source_url !== fund.source_url &&
      <FundLink url={info.source_url} label={pick("Source de la donnée", "Observation source") + " · " + date} />}
  </>;
}

const periods: Record<FundWindow, [string, string]> = {
  ytd: ["YTD", "YTD"], "1mo": ["1 mois", "1 month"], "3mo": ["3 mois", "3 months"],
  "6mo": ["6 mois", "6 months"], "1y": ["1 an", "1 year"], "3y": ["3 ans", "3 years"],
  "5y": ["5 ans", "5 years"], "10y": ["10 ans", "10 years"], max: ["MAX", "MAX"],
};

export function PeriodPicker({ period, onChange }: { period: FundWindow; onChange: (window: FundWindow) => void }) {
  const { pick } = useLocale();
  return <ScrollView horizontal showsHorizontalScrollIndicator={false}>
    {(Object.keys(periods) as FundWindow[]).map(key => <Chip key={key} active={key === period}
      label={pick(...periods[key])} onPress={() => onChange(key)} />)}
  </ScrollView>;
}

export function Chip({ active, label, onPress }: { active: boolean; label: string; onPress: () => void }) {
  useMobileTheme();
  return <Pressable accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress} style={[ui.chip, active && ui.active]}>
    <Text style={[ui.chipText, active && ui.activeText]}>{label}</Text>
  </Pressable>;
}

export function Fact({ label, value }: { label: string; value: string }) {
  useMobileTheme();
  return <View style={ui.line}>
    <Text style={ui.key}>{label}</Text><Text style={ui.value}>{value}</Text>
  </View>;
}

export const ui = createThemedStyles(colors => ({
  link: { minHeight: 44, justifyContent: "center", alignItems: "center", borderRadius: radius.md, backgroundColor: colors.primarySurface, padding: spacing.sm },
  linkText: { ...typography.body, color: colors.text, fontWeight: "700", textAlign: "center" },
  warning: { ...typography.body, color: colors.warning },
  chip: { minHeight: 44, justifyContent: "center", marginRight: spacing.sm, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: radius.pill, backgroundColor: colors.surface },
  active: { borderColor: colors.primary, backgroundColor: colors.primarySurface },
  chipText: { ...typography.label, color: colors.textMuted },
  activeText: { color: colors.text, fontWeight: "800" },
  line: { flexDirection: "row", gap: spacing.md, justifyContent: "space-between" },
  key: { ...typography.body, flexShrink: 1, color: colors.textMuted },
  value: { ...typography.body, flexShrink: 1, textAlign: "right", fontWeight: "700", fontVariant: ["tabular-nums"], color: colors.text },
  note: { ...typography.label, color: colors.textMuted },
  copy: { ...typography.body, color: colors.text },
  name: { ...typography.body, color: colors.text, fontWeight: "700" },
  accent: { ...typography.label, color: colors.primaryPressed },
}));
