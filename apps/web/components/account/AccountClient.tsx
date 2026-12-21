"use client";

import { usePageCopy } from "@/components/workspace/PageCopy";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Cloud,
  CloudOff,
  Database,
  Download,
  KeyRound,
  Laptop,
  LockKeyhole,
  LogOut,
  RefreshCw,
  Save,
  ShieldCheck,
  Smartphone,
  Trash2,
  UserCog,
  UserRound,
} from "@/components/layout/AppIcons";

import { useAccount } from "@/components/providers/AccountProvider";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import { localeFor, pick, type AnatoleLanguage } from "@/lib/i18n";
import {
  changeAccountPassword,
  exportAccountData,
  getRegistrationPolicy,
  type AccountRegistrationPolicy,
  updateAccountProfile,
} from "@/lib/account";
import { readLocalWorkspace } from "@/lib/workspace-sync";
import { ANATOLE_VERSION_LABEL } from "@/lib/version";

import styles from "./Account.module.css";

type Mode = "login" | "register";

function dateLabel(value: string | null, language: AnatoleLanguage): string {
  if (!value) return pick(language, "Jamais", "Never");
  return new Intl.DateTimeFormat(localeFor(language), {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function downloadJson(filename: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function AccountClient({ embedded = false }: { embedded?: boolean }) {
  const account = useAccount();
  const { preferences } = usePreferences();
  const language = preferences.language;
  const words = usePageCopy("AccountClient", language);
  const deleteKeyword = words.delete;
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [acceptedPrivacy, setAcceptedPrivacy] = useState(false);
  const [registrationPolicy, setRegistrationPolicy] =
    useState<AccountRegistrationPolicy | null>(null);
  const [registrationPolicyError, setRegistrationPolicyError] =
    useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [profileName, setProfileName] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [accountMessage, setAccountMessage] = useState<string | null>(null);
  const [accountError, setAccountError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(
      () => setProfileName(account.user?.display_name ?? ""),
      0,
    );
    return () => window.clearTimeout(timer);
  }, [account.user?.display_name]);

  useEffect(() => {
    let cancelled = false;

    void getRegistrationPolicy()
      .then((policy) => {
        if (!cancelled) {
          setRegistrationPolicy(policy);
          setRegistrationPolicyError(null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRegistrationPolicy(null);
          setRegistrationPolicyError(
            words.the_registration_policy,
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [language, words.the_registration_policy]);

  const localData = account.hydrated ? readLocalWorkspace().data : null;
  const counts = localData ? {
    watchlist: localData.watchlist.length,
    portfolio: localData.portfolio.length,
    alerts: localData.alerts.length,
    comparator: localData.comparator_symbols.length,
  } : null;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setFormError(null);
    try {
      if (mode === "register") {
        if (!registrationPolicy?.enabled) {
          throw new Error(
            registrationPolicyError ?? words.new_registrations_are,
          );
        }
        await account.register(
          email,
          password,
          displayName || undefined,
          {
            inviteCode: inviteCode || undefined,
            acceptedTerms,
            acceptedPrivacy,
          },
        );
      } else {
        await account.signIn(email, password);
      }
      setPassword("");
    } catch (reason) {
      setFormError(language === "fr" && reason instanceof Error ? reason.message : words.unable_to_complete);
    } finally {
      setSubmitting(false);
    }
  };

  const runAction = async (name: string, action: () => Promise<void>) => {
    setBusyAction(name);
    setAccountError(null);
    setAccountMessage(null);
    try {
      await action();
    } catch (reason) {
      setAccountError(language === "fr" && reason instanceof Error ? reason.message : words.unable_to_complete);
    } finally {
      setBusyAction(null);
    }
  };

  if (!account.hydrated) {
    return (
      <section className={styles.loading}>
        <RefreshCw size={22} className="is-spinning" />
        <div><strong>{words.preparing_account}</strong><span>{words.reading_data_from}</span></div>
      </section>
    );
  }

  if (!account.user) {
    return (
      <div className={`${styles.page} ${embedded ? styles.embedded : ""}`}>
        <header className={styles.hero}>
          <div>
            <span className={styles.eyebrow}>ANATOLE {ANATOLE_VERSION_LABEL}</span>
            <h1>{words.access_your_workspace}</h1>
            <p>{words.watchlist_portfolio_alerts}</p>
          </div>
          <div className={styles.heroIcon}><Cloud size={42} /></div>
        </header>

        <section className={styles.authGrid}>
          <form className={styles.authCard} onSubmit={submit}>
            <div className={styles.modeSwitch}>
              <button type="button" className={mode === "login" ? styles.active : ""} onClick={() => setMode("login")}>{words.sign_in}</button>
              <button type="button" className={mode === "register" ? styles.active : ""} onClick={() => setMode("register")}>{words.create_account}</button>
            </div>

            <div className={styles.formHeading}>
              <UserRound size={22} />
              <div>
                <h2>{mode === "login" ? words.open_my_workspace : words.create_my_anatole}</h2>
                <p>{mode === "login" ? words.your_local_data : words.data_on_this}</p>
              </div>
            </div>

            {mode === "register" ? (
              <label>
                <span>{words.first_name_or}</span>
                <input value={displayName} onChange={(event) => setDisplayName(event.target.value)} autoComplete="name" placeholder={words.optional} />
              </label>
            ) : null}
            <label>
              <span>{words.email}</span>
              <input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" placeholder="toi@exemple.com" />
            </label>
            <label>
              <span>{words.password}</span>
              <input type="password" required minLength={10} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={mode === "register" ? "new-password" : "current-password"} placeholder={words.v10_characters_one} />
            </label>

            {mode === "register" && registrationPolicy?.invite_required ? (
              <label>
                <span>{words.invitation_code}</span>
                <input
                  required
                  value={inviteCode}
                  onChange={(event) => setInviteCode(event.target.value)}
                  autoComplete="off"
                  placeholder="ANATOLE-BETA-…"
                />
              </label>
            ) : null}

            {mode === "register" ? (
              <div className={styles.legalChecks}>
                <label className={styles.legalCheck}>
                  <input
                    type="checkbox"
                    checked={acceptedTerms}
                    onChange={(event) => setAcceptedTerms(event.target.checked)}
                    required
                  />
                  <span>
                    {words.i_accept_the} <a href="/conditions" target="_blank" rel="noreferrer">{words.terms_of_use}</a>.
                  </span>
                </label>
                <label className={styles.legalCheck}>
                  <input
                    type="checkbox"
                    checked={acceptedPrivacy}
                    onChange={(event) => setAcceptedPrivacy(event.target.checked)}
                    required
                  />
                  <span>
                    {words.i_have_read} <a href="/confidentialite" target="_blank" rel="noreferrer">{words.privacy_policy}</a> {words.and_the}<a href="/avis-financier" target="_blank" rel="noreferrer">{words.financial_notice}</a>.
                  </span>
                </label>
              </div>
            ) : null}

            {mode === "register" && registrationPolicy && !registrationPolicy.enabled ? (
              <div className={styles.policyNotice}>
                {words.new_registrations_are}
              </div>
            ) : null}

            {mode === "register" && registrationPolicyError ? (
              <div className={styles.policyNotice} role="alert">
                {registrationPolicyError}
              </div>
            ) : null}

            {formError || account.error ? <div className={styles.error}>{formError ?? (language === "fr" ? account.error : "The account service is temporarily unavailable.")}</div> : null}
            <button
              className={styles.primaryButton}
              type="submit"
              disabled={
                submitting ||
                (mode === "register" &&
                  (!registrationPolicy ||
                    registrationPolicy.enabled === false))
              }
            >
              {submitting ? <RefreshCw size={18} className="is-spinning" /> : <LockKeyhole size={18} />}
              {mode === "login" ? words.sign_in_1 : words.create_and_sync}
            </button>
          </form>

          <aside className={styles.explainer}>
            <article><Laptop size={22} /><div><strong>{words.continue_without_an}</strong><p>{words.anatole_always_keeps}</p></div></article>
            <article><Smartphone size={22} /><div><strong>{words.move_between_devices}</strong><p>{words.changes_are_merged}</p></div></article>
            <article><ShieldCheck size={22} /><div><strong>{words.no_banking_credentials}</strong><p>{words.the_account_requests}</p></div></article>
            <article><Database size={22} /><div><strong>{words.synchronized_data}</strong><p>{words.watchlist_tracking_positions}</p></div></article>
          </aside>
        </section>
      </div>
    );
  }

  return (
    <div className={`${styles.page} ${embedded ? styles.embedded : ""}`}>
      <header className={styles.hero}>
        <div>
          <span className={styles.eyebrow}>{words.my_anatole_workspace} · {ANATOLE_VERSION_LABEL}</span>
          <h1>{account.user.display_name ? pick(language, `Bonjour ${account.user.display_name}`, `Hello ${account.user.display_name}`) : words.account_synchronized}</h1>
          <p>{account.user.email}</p>
        </div>
        <div className={`${styles.syncOrb} ${
          account.syncState === "synced"
            ? styles.synced
            : account.syncState === "offline"
              ? styles.offline
              : account.syncState === "error"
                ? styles.errorState
                : ""
        }`}>
          {account.syncState === "offline" || account.syncState === "error" ? <CloudOff size={38} /> : <Cloud size={38} />}
        </div>
      </header>

      <section className={styles.statusGrid}>
        <article><span>{words.status}</span><strong>{account.syncState === "synced" ? words.up_to_date : account.syncState === "offline" ? words.offline : account.syncState === "error" ? words.needs_attention : words.synchronizing}</strong><small>{account.syncState === "offline" ? words.changes_will_be : words.automatic_synchronization_enabled}</small></article>
        <article><span>{words.last_synchronization}</span><strong>{dateLabel(account.lastSyncedAt, language)}</strong><small>{words.revision} {account.workspaceRevision}</small></article>
        <article><span>{words.control}</span><strong>{words.user}</strong><small>{words.profile_password_export}</small></article>
      </section>

      <nav className={styles.accountTools} aria-label={words.account_management}>
        <a href="#profil-compte">
          <UserCog size={20} />
          <span><strong>{words.edit_my_name}</strong><small>{words.account_profile}</small></span>
        </a>
        <a href="#mot-de-passe">
          <KeyRound size={20} />
          <span><strong>{words.change_password}</strong><small>{words.secure_access}</small></span>
        </a>
        <a href="#donnees-compte">
          <Download size={20} />
          <span><strong>{words.export_my_data}</strong><small>{words.download_a_copy}</small></span>
        </a>
        <a href="#supprimer-compte" className={styles.dangerTool}>
          <Trash2 size={20} />
          <span><strong>{words.delete_account}</strong><small>{words.permanent_action}</small></span>
        </a>
      </nav>

      <section className={styles.controlGrid}>
        <form
          id="profil-compte"
          className={styles.controlCard}
          onSubmit={(event) => {
            event.preventDefault();
            void runAction("profile", async () => {
              await updateAccountProfile(profileName.trim() || null);
              await account.refreshAccount();
              setAccountMessage(words.display_name_updated);
            });
          }}
        >
          <div className={styles.cardHeading}><UserCog size={22} /><div><h2>{words.profile}</h2><p>{words.email_remains_the}</p></div></div>
          <label><span>{words.display_name}</span><input value={profileName} maxLength={60} onChange={(event) => setProfileName(event.target.value)} placeholder={words.display_name} /></label>
          <button type="submit" disabled={busyAction === "profile"}><Save size={17} /> {words.save}</button>
        </form>

        <form
          id="mot-de-passe"
          className={styles.controlCard}
          onSubmit={(event) => {
            event.preventDefault();
            if (newPassword !== confirmPassword) {
              setAccountError(words.the_two_new);
              return;
            }
            void runAction("password", async () => {
              await changeAccountPassword({
                current_password: currentPassword,
                new_password: newPassword,
              });
              setCurrentPassword("");
              setNewPassword("");
              setConfirmPassword("");
              setAccountMessage(words.password_changed_other);
            });
          }}
        >
          <div className={styles.cardHeading}><KeyRound size={22} /><div><h2>{words.password}</h2><p>{words.changing_it_signs}</p></div></div>
          <label><span>{words.current_password}</span><input type="password" required minLength={10} autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} /></label>
          <label><span>{words.new_password}</span><input type="password" required minLength={10} autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /></label>
          <label><span>{words.confirm}</span><input type="password" required minLength={10} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} /></label>
          <button type="submit" disabled={busyAction === "password"}><LockKeyhole size={17} /> {words.change_password}</button>
        </form>
      </section>

      <section id="donnees-compte" className={styles.securityCard}>
        <div><ShieldCheck size={23} /><div><h2>{words.sessions_and_data}</h2><p>{words.export_a_copy}</p></div></div>
        <div className={styles.securityActions}>
          <button
            type="button"
            disabled={busyAction === "export"}
            onClick={() => void runAction("export", async () => {
              const exported = await exportAccountData();
              downloadJson(`anatole-export-${new Date().toISOString().slice(0, 10)}.json`, exported);
              setAccountMessage(words.export_downloaded_to);
            })}
          ><Download size={17} /> {words.export_my_data}</button>
          <button type="button" onClick={() => void account.signOut()}><LogOut size={17} /> {words.sign_out_here}</button>
          <button type="button" onClick={() => void account.signOutEverywhere()}><LockKeyhole size={17} /> {words.close_all_sessions}</button>
        </div>
      </section>

      <section className={styles.dataCard}>
        <div className={styles.sectionHeading}>
          <div><span className={styles.eyebrow}>{words.synchronized_content}</span><h2>{words.your_current_workspace}</h2></div>
          <button type="button" onClick={() => void account.syncNow()} disabled={account.syncState === "syncing"}>
            <RefreshCw size={17} className={account.syncState === "syncing" ? "is-spinning" : ""} /> {words.synchronize_now}
          </button>
        </div>
        <div className={styles.countGrid}>
          <article><strong>{counts?.watchlist ?? 0}</strong><span>{words.tracked_securities}</span></article>
          <article><strong>{counts?.portfolio ?? 0}</strong><span>Positions</span></article>
          <article><strong>{counts?.alerts ?? 0}</strong><span>{words.alerts}</span></article>
          <article><strong>{counts?.comparator ?? 0}</strong><span>{words.compared_securities}</span></article>
        </div>
        <div className={styles.confirmation}><CheckCircle2 size={18} /><span>{words.local_changes_are}</span></div>
        {account.error ? <div className={styles.error}>{language === "fr" ? account.error : "Account synchronization is temporarily unavailable."}</div> : null}
      </section>

      <section id="supprimer-compte" className={styles.dangerZone}>
        <div className={styles.cardHeading}><Trash2 size={23} /><div><h2>{words.delete_account}</h2><p>{words.this_action_deletes}</p></div></div>
        <div className={styles.deleteGrid}>
          <label><span>{words.password}</span><input type="password" minLength={10} value={deletePassword} onChange={(event) => setDeletePassword(event.target.value)} autoComplete="current-password" /></label>
          <label><span>{words.type_delete}</span><input value={deleteConfirmation} onChange={(event) => setDeleteConfirmation(event.target.value.toUpperCase())} placeholder={deleteKeyword} /></label>
          <button
            type="button"
            className={styles.deleteButton}
            disabled={deleteConfirmation !== deleteKeyword || deletePassword.length < 10 || busyAction === "delete"}
            onClick={() => void runAction("delete", async () => {
              await account.deleteMyAccount(deletePassword);
            })}
          ><Trash2 size={17} /> {words.delete_permanently}</button>
        </div>
      </section>

      {accountMessage ? <div className={styles.successMessage}>{accountMessage}</div> : null}
      {accountError ? <div className={styles.error}>{accountError}</div> : null}
    </div>
  );
}
