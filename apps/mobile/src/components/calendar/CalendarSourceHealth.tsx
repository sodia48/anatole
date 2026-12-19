import { useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import type { FeedStatus } from "@/src/lib/api/types";
import { useLocale } from "@/src/lib/i18n";
import { radius, spacing, typography } from "@/src/theme/tokens";
import { sourceHealthLabel } from "@/src/components/news/model";
import { createThemedStyles } from "@/src/theme/palettes";
import { useMobileTheme } from "@/src/providers/MobileThemeProvider";

export function CalendarSourceHealth({ statuses }: { statuses: readonly FeedStatus[] }) {
  useMobileTheme();
  const { language, pick } = useLocale();
  const [open, setOpen] = useState(false);
  if (!statuses.length) return null;
  return <View style={styles.panel} testID="calendar-source-health"><Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen((value) => !value)} style={styles.toggle}><Text style={styles.title}>{pick("SOURCES DU CALENDRIER", "CALENDAR SOURCES")}</Text><Text style={styles.arrow}>{open ? "−" : "+"}</Text></Pressable>{open ? statuses.map((status) => {
    const bank = /^(Banque du Canada|Bank of Canada)/.test(status.source);
    const link = status.source_url && /^https:\/\/www\.ban(kofcanada|queducanada)\.ca\//.test(status.source_url)
      ? status.source_url : pick("https://www.banqueducanada.ca/medias/evenements-a-venir/", "https://www.bankofcanada.ca/press/upcoming-events/");
    return <View key={status.source + status.status}>
      <View style={styles.row}>
        <Text style={styles.source}>{bank ? pick("Banque du Canada", "Bank of Canada") : status.source}</Text>
        <Text style={styles.status}>{sourceHealthLabel(status, language)}</Text>
      </View>
      {bank && <View style={styles.note}>
        {status.last_success_at && Number.isFinite(Date.parse(status.last_success_at)) && <Text style={styles.source}>
          {pick("Mis à jour", "Updated")} · {new Date(status.last_success_at).toLocaleString(language === "fr" ? "fr-CA" : "en-CA",
            {timeZone:"America/Toronto",dateStyle:"medium",timeStyle:"short"})} {pick("HE","ET")}
        </Text>}
        <Pressable accessibilityRole="link" style={styles.link} onPress={() => void Linking.openURL(link)}>
          <Text style={styles.title}>{pick("Calendrier adapté · source officielle gratuite","Adapted schedule · free official source")} ↗</Text>
        </Pressable>
      </View>}
    </View>;
  }) : null}</View>;
}

const styles = createThemedStyles((colors) => ({ note: { paddingHorizontal: spacing.md }, link: { minHeight: 44, justifyContent: "center" }, panel: { marginTop: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }, toggle: { minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: spacing.md }, title: { ...typography.label, color: colors.text }, arrow: { fontSize: 22, color: colors.primary }, row: { minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm, paddingHorizontal: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }, source: { ...typography.caption, color: colors.text, flex: 1 }, status: { ...typography.caption, color: colors.textMuted, textAlign: "right" } }));
