"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { pick, type AnatoleLanguage } from "@/lib/i18n";

export function CanadaRatesCard({ language }: { language: AnatoleLanguage }) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = panel.current;
    if (!root) return;
    root.dataset.cycle = language;
    if (!document.querySelector('script[src="/eco-pulse.mjs"]')) {
      const script = document.createElement("script");
      script.type = "module";
      script.src = "/eco-pulse.mjs";
      document.head.append(script);
    }
  }, [language]);

  return <section className="panel canada-rates-card" aria-label={pick(language, "Taux Canada", "Canada rates")}>
    <div className="canada-rates-heading">
      <div><span className="eyebrow">{pick(language, "TAUX CANADA", "CANADA RATES")}</span>
        <h2>{pick(language, "Courbe fédérale", "Federal yield curve")}</h2></div>
      <Link href="/taux-obligations">{pick(language, "Voir Taux & Obligations →", "Explore Rates & Bonds →")}</Link>
    </div>
    <div key={language} ref={panel} aria-live="polite">{pick(language, "Lecture des taux…", "Loading yields…")}</div>
  </section>;
}
