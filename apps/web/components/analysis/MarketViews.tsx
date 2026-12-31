"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { localeFor, type AnatoleLanguage } from "@/lib/i18n";
import "./market-views.css";

export function MarketViews({ language, terminal = false }: { language: AnatoleLanguage; terminal?: boolean }) {
  const fr = language === "fr";
  const section = (hash: string, title: string) => terminal
    ? <a href={hash}>{title}</a>
    : <Link prefetch={false} href={"/terminal" + hash}>{title}</Link>;
  return (
    <nav className="market-views" aria-label={fr ? "Psychologie & Terminal Pro" : "Psychology & Terminal Pro"}>
      <Link prefetch={false} aria-current={terminal ? undefined : "page"} href="/psychologie">Sentiment</Link>
      <Link prefetch={false} aria-current={terminal ? "page" : undefined} href="/terminal" onNavigate={event => {
        // Clear a same-page fragment without remounting Terminal or loading its data twice.
        if (terminal && !location.search) {
          event.preventDefault();
          if (location.hash) window.history.pushState(null, "", "/terminal");
          window.scrollTo(0, 0);
        }
      }}>Terminal Pro</Link>
      {section("#rotation", "Rotation")}
      {section("#terminal-radar", "Radar")}
    </nav>
  );
}

// Calendar keys keep their reported trading day. Only instants shift with DST.
function readingTime(value: string | null | undefined, session: boolean) {
  if (!value || !/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d))?$/.test(value)) return NaN;
  const day = value.slice(0, 10);
  const stamp = Date.parse(value);
  if (!Number.isFinite(stamp) || new Date(day).toISOString().slice(0, 10) !== day) return NaN;
  return session ? Date.parse(day) : day === value ? NaN : stamp;
}

export function readingDate(value: string | null | undefined, language: AnatoleLanguage, session = false) {
  const stamp = readingTime(value, session);
  if (!Number.isFinite(stamp)) return language === "fr" ? "N/D" : "N/A";
  const date = new Date(stamp);
  if (session) return date.toLocaleDateString(localeFor(language), { dateStyle: "medium", timeZone: "UTC" });
  return date.toLocaleString(localeFor(language), {
    dateStyle: "medium", timeStyle: "short", timeZone: "America/Toronto",
  }) + (language === "fr" ? " HE" : " ET");
}

export function metric(value: number | null, language: AnatoleLanguage, signed = false) {
  if (value == null || !Number.isFinite(value)) return language === "fr" ? "N/D" : "N/A";
  const tiny = value !== 0 && Math.abs(value) < .005;
  const prefix = value < 0 ? "−" : signed && value > 0 ? "+" : "";
  return prefix + (tiny ? "<" : "") + (tiny ? .01 : Math.abs(value)).toLocaleString(localeFor(language), { maximumFractionDigits: 2 });
}

type Reading = { generated_at: string; refresh_after_seconds: number; stale?: boolean };

// One owner per mounted route. A suspended tab cannot keep refreshing or
// publish a cancelled result. Bound retention by generation, not arrival.
export function useReading<T extends Reading>(read: (signal: AbortSignal) => Promise<T | null>, seconds: number, requireExpiry = false) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const retry = useRef<() => void>(() => {});
  useEffect(() => {
    let current: AbortController | undefined;
    let timer: number;
    let expiry: number;
    let validUntil = 0;
    let due = 0;
    let stopped = false;
    const expire = () => {
      setData(null);
      setFailed(true);
    };
    const load = async () => {
      if (document.hidden || current || stopped) return;
      window.clearTimeout(timer);
      const request = new AbortController();
      due = 0;
      current = request;
      setLoading(true);
      let delay = seconds;
      try {
        const value = await read(request.signal);
        if (request.signal.aborted) return;
        // A disabled basket carries no observation. Stop polling, including on refocus.
        if (value === null && requireExpiry) {
          stopped = true;
          window.clearTimeout(expiry);
          setData(null);
          setFailed(false);
          return;
        }
        if (!value) throw Error();
        const now = Date.now();
        const age = now - readingTime(value.generated_at, false);
        if (!Number.isFinite(age) || age < -60_000 || age >= 1_800_000) throw Error();
        validUntil = now + Math.min(1_800_000, 1_800_000 - age);
        if (requireExpiry) {
          validUntil = Math.min(now + 90_000 - age, readingTime((value as Reading & { expires_at?: string }).expires_at, false));
          if (!(validUntil > now)) throw Error();
        }
        window.clearTimeout(expiry);
        expiry = window.setTimeout(expire, validUntil - Date.now());
        setData(value);
        setFailed(false);
        delay = Math.max(seconds, value.refresh_after_seconds || 0);
      } catch {
        if (!request.signal.aborted) expire();
      } finally {
        if (!request.signal.aborted) {
          current = undefined;
          setLoading(false);
          due = Date.now() + delay * 1000;
          if (!stopped) timer = window.setTimeout(load, delay * 1000);
        }
      }
    };
    const pause = () => {
      window.clearTimeout(timer);
      current?.abort();
      current = undefined;
    };
    const visibility = () => {
      pause();
      if (document.hidden || stopped) return;
      if (validUntil && Date.now() >= validUntil) expire();
      timer = window.setTimeout(load, Math.max(0, Math.min(validUntil, due) - Date.now()));
    };
    retry.current = load;
    timer = window.setTimeout(load, 0);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      pause();
      window.clearTimeout(expiry);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [read, seconds, requireExpiry]);
  return { data, loading, failed, retry: () => retry.current() };
}
