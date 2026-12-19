"use client";

import { usePreferences } from "@/components/providers/PreferencesProvider";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Search, Settings2 } from "@/components/layout/AppIcons";
import { ApiStatus } from "@/components/status/ApiStatus";

const titles: Array<[string, string]> = [
  ["/cockpit", "Cockpit marché"],
  ["/focus", "Focus"],
  ["/screener", "Screener TSX 60"],
  ["/actualites", "Actualités officielles"],
  ["/calendrier", "Calendrier économique"],
  ["/etf", "Fonds"],
  ["/psychologie", "Psychologie du marché"],
  ["/comparateur", "Comparateur"],
  ["/terminal", "Terminal Pro"],
  ["/watchlist", "Watchlist"],
  ["/parametres", "Compte & paramètres"],
  ["/roadmap", "Migration Anatole"],
];

export function AppTopbar({ onOpenSearch }: { onOpenSearch: () => void }) {
  const pathname = usePathname();
  const { preferences } = usePreferences();
  const title = pathname.startsWith("/etf") && preferences.language === "en" ? "Funds" : titles.find(([prefix]) => pathname.startsWith(prefix))?.[1] ?? "Anatole";

  return (
    <header className="app-topbar">
      <div className="topbar-context">
        <span className="topbar-product">ANATOLE</span>
        <strong>{title}</strong>
      </div>
      <div className="topbar-actions">
        <ApiStatus />
        <span className="universe-pill">{pathname.startsWith("/cockpit") ? "TSX 60 / Composite" : "TSX 60"}</span>
        <button className="search-trigger" type="button" onClick={onOpenSearch}>
          <Search size={17} />
          <span>Rechercher un titre ou une section</span>
          <kbd>Ctrl K</kbd>
        </button>
        <Link href="/parametres?section=preferences" className="topbar-icon-button" aria-label="Compte et paramètres">
          <Settings2 size={18} />
        </Link>
      </div>
    </header>
  );
}
