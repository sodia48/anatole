import AsyncStorage from "@react-native-async-storage/async-storage";

import type { AlertEvaluation, AlertRule } from "./api/types";
import { checkedAlerts } from "./api/checkedAlerts";
import { ALERT_STATE_KEY, evaluateAlertTransitions, loadAlertStates, persistAlertStates } from "./alertState";

const thresholdRule: AlertRule = { id: "threshold", symbol: "RY", enabled: true, kind: "threshold", metric: "price", operator: "above", threshold: 100, cooldown_minutes: 5 };
const threshold = (triggered: boolean): AlertEvaluation => ({ id: "threshold", symbol: "RY", status: triggered ? "triggered" : "monitoring", message: "price", current_value: triggered ? 101 : 99, triggered });
const eventRule = (id: string, event_type: NonNullable<AlertRule["event_type"]>): AlertRule => ({ id, symbol: "RY", enabled: true, kind: "event", event_type, cooldown_minutes: 5 });
const event = (id: string, event_type: NonNullable<AlertRule["event_type"]>, fingerprint: string | null, value: string | null, triggered = true): AlertEvaluation => ({ id, symbol: "RY", event_type, event_fingerprint: fingerprint, event_value: value, status: triggered ? "triggered" : "monitoring", message: value ?? "none", triggered });

beforeEach(async () => AsyncStorage.clear());

describe("persistent alert transitions", () => {
  it("never fires or rearms a threshold on contradictory data quality", () => {
    const as_of = "2026-12-22T16:00:00Z";
    const now = new Date(as_of);
    const quality = { availability: "available", session: "open", freshness: "fresh", currency: "CAD",
      as_of, checked_at: as_of, provenance: "provider", fallback: false } as const;
    const fx = { kind: "spot", eligible: true, source: "Yahoo", as_of, fallback: false, freshness: "fresh" };
    const good = { ...threshold(true), quality };
    expect(evaluateAlertTransitions([thresholdRule], [good], {}, now).triggered).toHaveLength(1);
    const spot = { ...good, quality: { ...quality, provenance: "derived", fx } };
    expect(evaluateAlertTransitions([thresholdRule], [spot], {}, now).triggered).toHaveLength(1);
    for (const bad of [{ currency: "USD" }, { currency: null }, { reason: "missing_exchange" }, { fallback: true },
      { session: "closed" }, { freshness: "stale" }, { provenance: "demo" }, { as_of: null }, { provenance: "derived" },
      { fx: { ...fx, kind: "reference", source: "BoC", as_of: "2026-12-21" } },
      { fx: { ...fx, fallback: true } }, { fx: { ...fx, freshness: "stale" } }] as const) {
      const item = { ...good, quality: { ...quality, ...bad } };
      const safe = checkedAlerts({ items: [item], triggered_count: 1, monitored_count: 0, unavailable_count: 0 });
      expect(safe.items[0]).toMatchObject({ status: "unavailable", current_value: null, triggered: false });
      expect(safe.triggered_count).toBe(0);
      expect(evaluateAlertTransitions([thresholdRule], [item], {}, now).triggered).toHaveLength(0);
      const active = evaluateAlertTransitions([thresholdRule], [good], {}, now).states;
      expect(evaluateAlertTransitions([thresholdRule], [{ ...item, triggered: false }], active, now).states).toEqual(active);
    }
  });

  it("triggers threshold only on false-to-true and honors cooldown after rearming", () => {
    const start = new Date("2026-09-04T12:00:00Z");
    let result = evaluateAlertTransitions([thresholdRule], [threshold(false)], {}, start);
    expect(result.triggered).toHaveLength(0);
    result = evaluateAlertTransitions([thresholdRule], [threshold(true)], result.states, start);
    expect(result.triggered).toHaveLength(1);
    result = evaluateAlertTransitions([thresholdRule], [threshold(true)], result.states, new Date("2026-09-04T12:01:00Z"));
    expect(result.triggered).toHaveLength(0);
    result = evaluateAlertTransitions([thresholdRule], [threshold(false)], result.states, new Date("2026-09-04T12:02:00Z"));
    result = evaluateAlertTransitions([thresholdRule], [threshold(true)], result.states, new Date("2026-09-04T12:03:00Z"));
    expect(result.triggered).toHaveLength(0);
    result = evaluateAlertTransitions([thresholdRule], [threshold(true)], result.states, new Date("2026-09-04T12:05:00Z"));
    expect(result.triggered).toHaveLength(1);
  });

  it("uses the first terminal regime as baseline and only triggers a real change", () => {
    const rule = eventRule("regime", "terminal_regime");
    let result = evaluateAlertTransitions([rule], [event("regime", "terminal_regime", "terminal-regime:Constructif", "Constructif", false)], {}, new Date("2026-09-04T12:00:00Z"));
    expect(result.triggered).toHaveLength(0);
    result = evaluateAlertTransitions([rule], [event("regime", "terminal_regime", "terminal-regime:Neutre", "Neutre", false)], result.states, new Date("2026-09-04T12:01:00Z"));
    expect(result.triggered[0]?.message).toContain("Constructif → Neutre");
    result = evaluateAlertTransitions([rule], [event("regime", "terminal_regime", "terminal-regime:Neutre", "Neutre", false)], result.states, new Date("2026-09-04T12:02:00Z"));
    expect(result.triggered).toHaveLength(0);
  });

  it.each([
    ["earnings", "earnings_upcoming", "RY:earnings:2026-09-05T12:00:00Z"],
    ["insider", "insider_unusual", "RY:insider:trade-1"],
    ["news", "company_news", "RY:news:article-1"],
  ] as const)("does not repeat the same %s event", (id, type, fingerprint) => {
    const rule = eventRule(id, type);
    const evaluation = event(id, type, fingerprint, fingerprint);
    const first = evaluateAlertTransitions([rule], [evaluation], {}, new Date("2026-09-04T12:00:00Z"));
    expect(first.triggered).toHaveLength(1);
    const second = evaluateAlertTransitions([rule], [evaluation], first.states, new Date("2026-09-04T12:01:00Z"));
    expect(second.triggered).toHaveLength(0);
  });

  it("persists only versioned trigger state fields", async () => {
    const states = evaluateAlertTransitions([thresholdRule], [threshold(true)], {}, new Date("2026-09-04T12:00:00Z")).states;
    await persistAlertStates(states);
    expect(await loadAlertStates()).toEqual(states);
    expect(await AsyncStorage.getItem(ALERT_STATE_KEY)).not.toContain("token");
  });

  it("honors the chosen frequency and never repeats a fundamental filing", () => {
    const rule = { ...eventRule("fundamental", "fundamental_results"), cooldown_minutes: 60 };
    const first = evaluateAlertTransitions([rule], [event("fundamental", "fundamental_results", "filing-1", "2025")], {}, new Date("2026-09-04T12:00:00Z"));
    expect(first.triggered).toHaveLength(1);
    const second = evaluateAlertTransitions([rule], [event("fundamental", "fundamental_results", "filing-2", "2026")], first.states, new Date("2026-09-04T12:10:00Z"));
    expect(second.triggered).toHaveLength(0);
    const third = evaluateAlertTransitions([rule], [event("fundamental", "fundamental_results", "filing-2", "2026")], second.states, new Date("2026-09-04T13:00:00Z"));
    expect(third.triggered).toHaveLength(1);
    const repeated = evaluateAlertTransitions([rule], [event("fundamental", "fundamental_results", "filing-2", "2026")], third.states, new Date("2026-09-05T13:00:00Z"));
    expect(repeated.triggered).toHaveLength(0);
  });
});
