import { router } from "expo-router";
import { Pressable, Text, View } from "react-native";
import { useLocale } from "@/src/lib/i18n";
import { useMobileTheme } from "@/src/providers/MobileThemeProvider";
import { createThemedStyles } from "@/src/theme/palettes";
import { radius, spacing, typography } from "@/src/theme/tokens";

type Reading = "psychology" | "terminal" | "radar";

function openReading(active: Reading, view: Reading) {
  if (view === active) return;
  if (view === "psychology") return router.navigate("/psychology");
  // Switching modes inside Terminal keeps the same screen, query and deep-link filters.
  if (active !== "psychology") return router.setParams({ view: view === "radar" ? "radar" : "overview" });
  if (view === "radar") return router.navigate({ pathname: "/terminal", params: { view: "radar" } });
  return router.navigate("/terminal");
}

export function ReadingTabs({ active }: { active: Reading }) {
  useMobileTheme();
  const { pick } = useLocale();
  return <View accessibilityRole="tablist" style={styles.tabs}>
    {(["psychology", "terminal", "radar"] as const).map((view) => {
      const selected = active === view;
      return <Pressable key={view} accessibilityRole="tab" accessibilityState={{ selected }}
        onPress={() => openReading(active, view)}
        testID={selected ? view + "-selected" : active + "-open-" + view}
        style={[styles.tab, selected && styles.active]}>
        <Text style={[styles.label, selected && styles.selected]}>{view === "psychology" ? pick("Psychologie", "Psychology") : view === "radar" ? "Radar" : "Terminal Pro"}</Text>
      </Pressable>;
    })}
  </View>;
}

const styles = createThemedStyles((colors) => ({
  tabs: { flexDirection: "row", gap: spacing.xs, padding: spacing.xs, backgroundColor: colors.surfaceRaised, borderRadius: radius.md },
  tab: { flex: 1, minWidth: 0, minHeight: 44, justifyContent: "center", paddingHorizontal: spacing.xs, borderRadius: radius.sm },
  active: { backgroundColor: colors.surface, borderColor: colors.primary, borderWidth: 1 },
  label: { ...typography.label, color: colors.textMuted, textAlign: "center" },
  selected: { color: colors.text, fontWeight: "800" },
}));
