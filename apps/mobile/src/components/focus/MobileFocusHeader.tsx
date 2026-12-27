import { Pressable, Text, View } from "react-native";
import type { Quote } from "@/src/lib/api/types";
import { useLocale } from "@/src/lib/i18n";
import { colors, radius, spacing, typography } from "@/src/theme/tokens";
import { compactSessionVolume, observationStamp, quoteStatus, type LiveQuoteState } from "./liveStatus";
import { createThemedStyles } from "@/src/theme/palettes";
import { useMobileTheme } from "@/src/providers/MobileThemeProvider";

export function MobileFocusHeader({ quote, company, followed, liveState, onFollow }: { quote: Quote; company: string; followed: boolean; liveState: LiveQuoteState; onFollow: () => void }) {
  useMobileTheme();
  const { language, pick } = useLocale();
  const positive = quote.change_percent >= 0;
  const status = quoteStatus(quote, liveState, pick);
  const unknown = pick("N/D", "N/A");
  return <View style={styles.shell}>
    <View style={styles.instrument}><View style={styles.badge}><Text style={styles.badgeText}>{quote.symbol}</Text></View><View style={styles.copy}><Text numberOfLines={1} style={styles.company}>{company}</Text><Text style={styles.meta}>{quote.exchange || unknown} · {quote.currency || unknown}</Text></View><Pressable onPress={onFollow} style={[styles.follow, followed && styles.followed]}><Text style={styles.followText}>{followed ? "★" : "☆"}</Text></Pressable></View>
    <View style={styles.quote}><Text style={styles.price}>{quote.price.toLocaleString(language === "fr" ? "fr-CA" : "en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {quote.currency || unknown}</Text><Text style={[styles.change, { color: positive ? colors.positive : colors.negative }]}>{positive ? "+" : ""}{quote.change.toFixed(2)} ({positive ? "+" : ""}{quote.change_percent.toFixed(2)} %)</Text></View>
    <View style={styles.status}><Text style={[styles.live, status === "LIVE" ? styles.liveOn : liveState === "offline" ? styles.liveOff : undefined]}>{status}</Text><Text style={styles.meta}>{pick("Volume", "Volume")} {compactSessionVolume(quote.volume, language)}</Text></View>
    {quote.quality ? <Text style={styles.meta}>{observationStamp(quote.quality, pick)}{quote.native_price != null && quote.native_currency && quote.native_currency !== quote.currency ? " · " + quote.native_price + " " + quote.native_currency : ""}</Text> : null}
  </View>;
}

const styles = createThemedStyles((colors) => ({
  shell: { gap: spacing.md, padding: spacing.lg, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, backgroundColor: colors.surface },
  instrument: { flexDirection: "row", alignItems: "center", gap: spacing.sm }, badge: { minWidth: 54, padding: spacing.sm, borderRadius: radius.sm, backgroundColor: colors.primarySurface }, badgeText: { ...typography.label, color: colors.primary, textAlign: "center" }, copy: { flex: 1 }, company: { ...typography.body, color: colors.text, fontWeight: "700" }, meta: { ...typography.caption, color: colors.textMuted }, follow: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.md }, followed: { backgroundColor: colors.primarySurface }, followText: { fontSize: 24, color: colors.text },
  quote: { flexDirection: "row", alignItems: "baseline", flexWrap: "wrap", gap: spacing.md }, price: { ...typography.hero, color: colors.text }, change: { ...typography.label }, status: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: spacing.sm }, live: { ...typography.caption, paddingHorizontal: spacing.sm, paddingVertical: 5, borderRadius: 999, borderWidth: 1, borderColor: colors.warning, color: colors.warning }, liveOn: { borderColor: colors.positive, color: colors.positive }, liveOff: { borderColor: colors.negative, color: colors.negative },
}));
