"use client";

import type { QualityCopy } from "@/app/parametres/quality-copy";
import {
  ChevronRight,
  Cloud,
  CloudOff,
  DatabaseZap,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  UserRound,
} from "@/components/layout/AppIcons";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo } from "react";

import { AccountClient } from "@/components/account/AccountClient";
import { useAccount } from "@/components/providers/AccountProvider";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import { PreferencesForm } from "@/components/settings/PreferencesForm";
import { usePageCopy } from "@/components/workspace/PageCopy";
import { ANATOLE_VERSION_LABEL } from "@/lib/version";
import { DataQualityClient } from "@/components/workspace/DataQualityClient";

import styles from "./SettingsHub.module.css";

type SettingsSection = "account" | "preferences" | "quality";

type SectionDefinition = {
  id: SettingsSection;
  label: string;
  title: string;
  description: string;
  icon: typeof UserRound;
};

function settingsSections(
  words: ReturnType<typeof usePageCopy<"SettingsHub">>,
): SectionDefinition[] {
  return [
    {
      id: "account",
      label: words.account,
      title: words.account_title,
      description: words.account_info,
      icon: UserRound,
    },
    {
      id: "preferences",
      label: words.preferences,
      title: words.preferences_title,
      description: words.preferences_info,
      icon: SlidersHorizontal,
    },
    {
      id: "quality",
      label: words.quality,
      title: words.quality_title,
      description: words.quality_info,
      icon: ShieldCheck,
    },
  ];
}


function normalizeSection(value: string | null): SettingsSection {
  if (value === "preferences" || value === "quality") {
    return value;
  }

  return "account";
}

export function SettingsHubClient({ qualityCopy }: { qualityCopy: QualityCopy }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const account = useAccount();
  const { preferences } = usePreferences();
  const words = usePageCopy("SettingsHub", preferences.language);
  const sections = useMemo(
    () => settingsSections(words),
    [words],
  );
  const activeSection = normalizeSection(searchParams.get("section"));
  const activeDefinition = sections.find((item) => item.id === activeSection) ?? sections[0];

  const accountStatus = useMemo(() => {
    if (!account.hydrated) return words.loading;
    if (!account.user) return words.local;
    if (account.syncState === "offline") return words.offline;
    if (account.syncState === "error") return words.check;
    if (account.syncState === "syncing" || account.syncState === "connecting") {
      return words.syncing;
    }
    return words.synced;
  }, [account.hydrated, account.syncState, account.user, words]);

  function selectSection(section: SettingsSection): void {
    router.replace(`/parametres?section=${section}`, { scroll: false });
  }

  const HeaderIcon = activeDefinition.icon;
  const SyncIcon =
    account.syncState === "offline" || account.syncState === "error"
      ? CloudOff
      : Cloud;

  return (
    <div className={styles.page}>
      <header className={styles.hero}>
        <div className={styles.heroCopy}>
          <span className={styles.eyebrow}>{words.center} · {ANATOLE_VERSION_LABEL}</span>
          <h1>{words.title}</h1>
          <p>
            {words.intro}
          </p>
        </div>
        <div className={styles.heroStatus}>
          <span className={styles.statusIcon}>
            <SyncIcon size={22} />
          </span>
          <div>
            <small>{words.account_status}</small>
            <strong>{accountStatus}</strong>
            <span>{account.user?.email ?? words.device}</span>
          </div>
        </div>
      </header>

      <div className={styles.shell}>
        <aside className={styles.navigation} aria-label={words.settings_label}>
          <div className={styles.navigationHeading}>
            <span className={styles.navigationMark}>
              <Settings2 size={20} />
            </span>
            <div>
              <strong>{words.settings}</strong>
              <small>{words.management}</small>
            </div>
          </div>

          <nav className={styles.navigationList}>
            {sections.map((section) => {
              const Icon = section.icon;
              const active = section.id === activeSection;

              return (
                <button
                  key={section.id}
                  type="button"
                  className={active ? styles.activeNavigationItem : styles.navigationItem}
                  aria-current={active ? "page" : undefined}
                  onClick={() => selectSection(section.id)}
                >
                  <span className={styles.navigationIcon}>
                    <Icon size={19} />
                  </span>
                  <span className={styles.navigationText}>
                    <strong>{section.label}</strong>
                    <small>{section.description}</small>
                  </span>
                  <ChevronRight size={17} className={styles.navigationArrow} />
                </button>
              );
            })}
          </nav>

          <div className={styles.navigationSummary}>
            <DatabaseZap size={18} />
            <div>
              <strong>{preferences.defaultUniverse === "composite" ? "TSX Composite" : preferences.defaultUniverse === "tsxv" ? "TSX Venture" : "TSX 60"}</strong>
              <span>
                {preferences.theme === "blue" ? words.blue : words.dark} · {preferences.density === "compact" ? "Compact" : words.comfortable} · {preferences.language === "en" ? "EN" : "FR"}
              </span>
            </div>
          </div>
        </aside>

        <main className={styles.content}>
          <div className={styles.contentHeader}>
            <span className={styles.contentIcon}>
              <HeaderIcon size={24} />
            </span>
            <div>
              <span className={styles.eyebrow}>{activeDefinition.label.toUpperCase()}</span>
              <h2>{activeDefinition.title}</h2>
              <p>{activeDefinition.description}</p>
            </div>
          </div>

          <div className={styles.contentBody}>
            {activeSection === "account" ? <AccountClient embedded /> : null}
            {activeSection === "preferences" ? <PreferencesForm /> : null}
            {activeSection === "quality" ? <DataQualityClient embedded copy={qualityCopy} /> : null}
          </div>
        </main>
      </div>
    </div>
  );
}
