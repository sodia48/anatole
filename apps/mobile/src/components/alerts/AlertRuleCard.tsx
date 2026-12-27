import { Pressable, StyleSheet, Switch, Text, View } from "react-native";
import type { AlertRule, AlertSnapshot } from "@/src/lib/api/types";
import { useLocale } from "@/src/lib/i18n";
import { spacing, typography } from "@/src/theme/tokens";
import { observationStamp, qualityLabel } from "../focus/liveStatus";
import { alertLabel } from "./model";
import { createThemedStyles } from "@/src/theme/palettes";
import { useMobileTheme } from "@/src/providers/MobileThemeProvider";

export function AlertRuleCard({ rule, evaluation, lastTriggeredAt, onToggle, onRemove }: { rule: AlertRule; evaluation?: AlertSnapshot["items"][number]; lastTriggeredAt?: string | null; onToggle: (enabled: boolean) => void; onRemove: () => void }) {
  useMobileTheme();
  const { language, pick } = useLocale();
  const q = evaluation?.quality;
  const stamp = observationStamp(q, pick);
  const reason = evaluation?.status === "unavailable" && q ? qualityLabel(q, pick) : null;
  return <View style={styles.card}><View style={styles.body}><Text style={styles.title}>{rule.symbol} · {alertLabel(rule, language)}</Text><Text style={[styles.status, evaluation?.triggered && styles.triggered]}>{rule.enabled ? reason ?? evaluation?.message ?? pick("Évaluation en attente", "Evaluation pending") : pick("Désactivée", "Disabled")}</Text><Text style={styles.meta}>{stamp ? stamp + "\n" : ""}{evaluation?.source ?? pick("Source en attente", "Source pending")} · {pick("Évaluation", "Evaluation")} {evaluation?.evaluated_at ? new Date(evaluation.evaluated_at).toLocaleString() : "N/D"}</Text>{lastTriggeredAt ? <Text style={styles.meta}>{pick("Dernier déclenchement", "Last triggered")} · {new Date(lastTriggeredAt).toLocaleString()}</Text> : null}</View><Switch accessibilityLabel={pick("Activer l’alerte", "Enable alert")} onValueChange={onToggle} value={rule.enabled} /><Pressable accessibilityRole="button" onPress={onRemove} style={styles.remove}><Text style={styles.removeText}>{pick("Retirer", "Remove")}</Text></Pressable></View>;
}
const styles = createThemedStyles((colors) => ({ card: { minHeight: 80, flexDirection: "row", alignItems: "center", gap: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }, body: { flex: 1, gap: spacing.xs }, title: { ...typography.body, color: colors.text, fontWeight: "800" }, status: { ...typography.caption, color: colors.textMuted }, triggered: { color: colors.warning }, meta: { ...typography.caption, color: colors.textSubtle }, remove: { minHeight: 44, justifyContent: "center" }, removeText: { ...typography.caption, color: colors.negative } }));
