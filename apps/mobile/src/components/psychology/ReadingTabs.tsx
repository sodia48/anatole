import { router, type Href } from "expo-router";
import { Pressable, Text, View } from "react-native";
import { useLocale } from "@/src/lib/i18n";
import { useMobileTheme } from "@/src/providers/MobileThemeProvider";
import { createThemedStyles } from "@/src/theme/palettes";
import { radius, spacing, typography } from "@/src/theme/tokens";

export function ReadingTabs({ active }: { active: "psychology" | "terminal" }) {
  useMobileTheme();
  const { pick } = useLocale();
  return <View accessibilityRole="tablist" style={styles.tabs}>
    {(["psychology", "terminal"] as const).map((view) => {
      const selected = active === view;
      return <Pressable key={view} accessibilityRole="tab" accessibilityState={{ selected }}
        onPress={() => { if (!selected) router.navigate(("/" + view) as Href); }}
        testID={selected ? view + "-selected" : active + "-open-" + view}
        style={[styles.tab, selected && styles.active]}>
        <Text style={[styles.label, selected && styles.selected]}>{view === "psychology" ? pick("Psychologie", "Psychology") : "Terminal Pro"}</Text>
      </Pressable>;
    })}
  </View>;
}

const styles = createThemedStyles((colors) => ({
  tabs: { flexDirection: "row", gap: spacing.xs, padding: spacing.xs, backgroundColor: colors.surfaceRaised, borderRadius: radius.md },
  tab: { flex: 1, minHeight: 44, justifyContent: "center", paddingHorizontal: spacing.xs, borderRadius: radius.sm },
  active: { backgroundColor: colors.surface, borderColor: colors.primary, borderWidth: 1 },
  label: { ...typography.label, color: colors.textMuted, textAlign: "center" },
  selected: { color: colors.text, fontWeight: "800" },
}));
