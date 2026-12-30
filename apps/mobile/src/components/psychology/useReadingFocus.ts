import { useQueryClient } from "@tanstack/react-query";
import { useNavigation } from "expo-router";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { readingInstant } from "./readingFormat";

// Stack screens and Today stay mounted behind the selected route.
export function useReadingFocus() {
  const navigation = useNavigation();
  const subscribe = useCallback((notify: () => void) => {
    const focus = navigation.addListener("focus", notify);
    const blur = navigation.addListener("blur", notify);
    return () => { focus(); blur(); };
  }, [navigation]);
  return useSyncExternalStore(subscribe, () => navigation.isFocused(), () => false);
}

export function useActiveReading(scope: "psychology" | "terminal") {
  const focused = useReadingFocus();
  const client = useQueryClient();
  const [foreground, setForeground] = useState(AppState.currentState === "active");
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      setForeground(state === "active");
      // A screen change alone must never cancel another observer's request.
      if (focused && state !== "active") void client.cancelQueries({ queryKey: [scope] });
    });
    return () => subscription.remove();
  }, [client, focused, scope]);
  return focused && foreground;
}

// Client cache retention is independent of the validity of the observation.
// Never restart this clock when a refresh fails or the screen regains focus.
export function useUnexpiredReading<T>(value: T, active: boolean, expiresAt?: string): T | undefined {
  const stamp = value && typeof value === "object" && "generated_at" in value && typeof value.generated_at === "string"
    ? readingInstant(value.generated_at) : NaN;
  const deadline = expiresAt === undefined
    ? stamp + 1_800_000 : Math.min(stamp + 90_000, readingInstant(expiresAt));
  // Expose a stable boolean snapshot of the external clock. React also checks
  // it when focus returns, even if the expiry timer was suspended in background.
  const isValid = useCallback(() => {
    const age = Date.now() - stamp;
    return age >= -60_000 && stamp + age < deadline;
  }, [stamp, deadline]);
  const subscribe = useCallback((notify: () => void) => {
    if (!active || !isValid()) return () => {};
    const left = deadline - Date.now();
    const timer = setTimeout(notify, Math.max(0, left));
    return () => clearTimeout(timer);
  }, [active, deadline, isValid]);
  return useSyncExternalStore(subscribe, isValid, () => false) ? value : undefined;
}
