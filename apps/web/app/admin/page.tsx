"use client";

import "./admin.css";

import {
  FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";

import { ANATOLE_VERSION_LABEL } from "@/lib/version";
import { resilientFetch } from "@/lib/resilient-fetch";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import { localeFor, pick, type AnatoleLanguage } from "@/lib/i18n";

type AdminTab =
  | "overview"
  | "users"
  | "invites"
  | "reports";

type Overview = {
  total_users: number;
  new_users_7d: number;
  active_users_7d: number;
  active_sessions: number;
  synced_accounts: number;
  total_workspace_revisions: number;
  active_invites: number;
  open_reports: number;
  reliability: {
    status: "healthy" | "degraded" | "critical";
    uptime_seconds: number;
    total_5xx: number;
    p95_duration_ms: number;
    slow_requests: number;
  };
  upstream_metrics: Record<string, number | string | null>;
};

type AdminUser = {
  id: string;
  email: string;
  display_name: string | null;
  is_admin: boolean;
  created_at: string;
  last_login_at: string | null;
  active_sessions: number;
  workspace_revision: number;
  watchlist_count: number;
  portfolio_count: number;
};

type Invite = {
  id: string;
  label: string;
  code_hint: string;
  max_uses: number;
  uses: number;
  active: boolean;
  disabled: boolean;
  expires_at: string | null;
  code?: string;
};

type ReportStatus = "new" | "reviewing" | "resolved";

type Report = {
  report_id: string;
  category: string;
  message: string;
  route: string;
  request_id: string | null;
  app_version: string | null;
  status: ReportStatus;
  created_at: string;
};

type UsersResponse = {
  total: number;
  users: AdminUser[];
};

type InvitesResponse = {
  invites: Invite[];
};

type ReportsResponse = {
  reports: Report[];
};

async function adminRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");

  if (options.body) {
    headers.set("Content-Type", "application/json");
  }

  const response = await resilientFetch(`/api/admin${path}`, {
    ...options,
    headers,
    credentials: "same-origin",
    cache: "no-store",
    timeoutMs: 25_000,
    retries: options.method && options.method !== "GET" ? 0 : 1,
    allowStale: false,
  });

  if (!response.ok) {
    let message = `Erreur administrateur ${response.status}`;

    try {
      const body = (await response.json()) as {
        detail?: string;
      };
      if (body.detail) message = body.detail;
    } catch {
      // Réponse non JSON.
    }

    throw new Error(message);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

function formatDate(value: string | null, language: AnatoleLanguage): string {
  if (!value) return pick(language, "Jamais", "Never");

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";

  return new Intl.DateTimeFormat(localeFor(language), {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function formatUptime(seconds: number, language: AnatoleLanguage): string {
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor(
    (seconds % 86_400) / 3_600,
  );

  if (days > 0) return pick(language, `${days} j ${hours} h`, `${days}d ${hours}h`);
  return pick(language, `${hours} h`, `${hours}h`);
}

export default function AdminPage() {
  const { preferences } = usePreferences();
  const language = preferences.language;
  const [tab, setTab] =
    useState<AdminTab>("overview");
  const [overview, setOverview] =
    useState<Overview | null>(null);
  const [users, setUsers] =
    useState<AdminUser[]>([]);
  const [invites, setInvites] =
    useState<Invite[]>([]);
  const [reports, setReports] =
    useState<Report[]>([]);
  const [query, setQuery] = useState("");
  const [inviteLabel, setInviteLabel] =
    useState("Bêta Anatole");
  const [inviteUses, setInviteUses] =
    useState(1);
  const [inviteDays, setInviteDays] =
    useState(14);
  const [createdCode, setCreatedCode] =
    useState("");
  const [loading, setLoading] =
    useState(true);
  const [busy, setBusy] =
    useState(false);
  const [error, setError] =
    useState("");

  const load = useCallback(
    async (search = query) => {
      setLoading(true);
      setError("");

      try {
        const suffix = search.trim()
          ? `?query=${encodeURIComponent(
              search.trim(),
            )}`
          : "";

        const [
          overviewData,
          usersData,
          invitesData,
          reportsData,
        ] = await Promise.all([
          adminRequest<Overview>("/overview"),
          adminRequest<UsersResponse>(
            `/users${suffix}`,
          ),
          adminRequest<InvitesResponse>(
            "/invites",
          ),
          adminRequest<ReportsResponse>(
            "/reports",
          ),
        ]);

        setOverview(overviewData);
        setUsers(usersData.users);
        setInvites(invitesData.invites);
        setReports(reportsData.reports);
      } catch (reason) {
        setError(
          reason instanceof Error
            ? reason.message
            : pick(language, "La console administrateur est indisponible.", "The administrator console is unavailable."),
        );
      } finally {
        setLoading(false);
      }
    },
    [language, query],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => void load(""), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const openReports = useMemo(
    () =>
      reports.filter(
        (report) => report.status !== "resolved",
      ).length,
    [reports],
  );

  async function createInvite(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError("");
    setCreatedCode("");

    try {
      const created = await adminRequest<Invite>(
        "/invites",
        {
          method: "POST",
          body: JSON.stringify({
            label: inviteLabel.trim(),
            max_uses: Math.max(
              1,
              Math.min(100, inviteUses),
            ),
            expires_in_days: Math.max(
              1,
              Math.min(365, inviteDays),
            ),
          }),
        },
      );

      setCreatedCode(created.code ?? "");
      await load("");
      setTab("invites");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : pick(language, "Impossible de créer l’invitation.", "Unable to create the invitation."),
      );
    } finally {
      setBusy(false);
    }
  }

  async function revokeInvite(
    inviteId: string,
  ): Promise<void> {
    setBusy(true);
    setError("");

    try {
      await adminRequest<void>(
        `/invites/${encodeURIComponent(
          inviteId,
        )}/revoke`,
        { method: "POST" },
      );
      await load("");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : pick(language, "Impossible de révoquer l’invitation.", "Unable to revoke the invitation."),
      );
    } finally {
      setBusy(false);
    }
  }

  async function updateReport(
    reportId: string,
    status: ReportStatus,
  ): Promise<void> {
    setBusy(true);
    setError("");

    try {
      await adminRequest<void>(
        `/reports/${encodeURIComponent(
          reportId,
        )}`,
        {
          method: "PATCH",
          body: JSON.stringify({ status }),
        },
      );

      setReports((current) =>
        current.map((report) =>
          report.report_id === reportId
            ? { ...report, status }
            : report,
        ),
      );
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : pick(language, "Impossible de modifier le signalement.", "Unable to update the report."),
      );
    } finally {
      setBusy(false);
    }
  }

  const tabs: Array<{
    id: AdminTab;
    label: string;
    count?: number;
  }> = [
    { id: "overview", label: pick(language, "Vue d’ensemble", "Overview") },
    {
      id: "users",
      label: pick(language, "Bêta-testeurs", "Beta testers"),
      count: overview?.total_users,
    },
    {
      id: "invites",
      label: pick(language, "Invitations", "Invitations"),
      count: overview?.active_invites,
    },
    {
      id: "reports",
      label: pick(language, "Signalements", "Reports"),
      count: openReports,
    },
  ];

  return (
    <main className="adminPage">
      <header className="hero">
        <div>
          <span className="eyebrow">
            ANATOLE ADMIN · {ANATOLE_VERSION_LABEL}
          </span>
          <h1>{pick(language, "Console de bêta", "Beta console")}</h1>
          <p>
            {pick(language, "Comptes, invitations, signalements et santé opérationnelle dans un seul espace.", "Accounts, invitations, reports, and operational health in one workspace.")}
          </p>
        </div>

        <button
          type="button"
          className="refresh"
          disabled={loading || busy}
          onClick={() => void load("")}
        >
          ↻ {pick(language, "Actualiser", "Refresh")}
        </button>
      </header>

      <nav
        className="tabs"
        aria-label={pick(language, "Sections administrateur", "Administrator sections")}
      >
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            className={
              tab === item.id ? "active" : ""
            }
            onClick={() => setTab(item.id)}
          >
            <span>{item.label}</span>
            {typeof item.count === "number" ? (
              <strong>{item.count}</strong>
            ) : null}
          </button>
        ))}
      </nav>

      {error ? (
        <section className="error" role="alert">
          <strong>{pick(language, "Accès ou chargement impossible", "Unable to access or load")}</strong>
          <span>{language === "fr" ? error : "The administrator console could not be loaded."}</span>
          <small>
            {pick(language, "Vérifie que ton courriel figure exactement dans ACCOUNT_ADMIN_EMAILS, puis déconnecte-toi et reconnecte-toi.", "Verify that your email appears exactly in ACCOUNT_ADMIN_EMAILS, then sign out and sign in again.")}
          </small>
        </section>
      ) : null}

      {loading ? (
        <section className="loading">
          {pick(language, "Chargement de la console…", "Loading console…")}
        </section>
      ) : null}

      {!loading &&
      !error &&
      tab === "overview" &&
      overview ? (
        <>
          <section className="metrics">
            <article>
              <span>{pick(language, "Comptes", "Accounts")}</span>
              <strong>{overview.total_users}</strong>
              <small>
                +{overview.new_users_7d} {pick(language, "cette semaine", "this week")}
              </small>
            </article>
            <article>
              <span>{pick(language, "Actifs sur 7 jours", "Active over 7 days")}</span>
              <strong>
                {overview.active_users_7d}
              </strong>
              <small>
                {overview.active_sessions} sessions
              </small>
            </article>
            <article>
              <span>{pick(language, "Synchronisés", "Synchronized")}</span>
              <strong>
                {overview.synced_accounts}
              </strong>
              <small>
                {overview.total_workspace_revisions}{" "}
                {pick(language, "révisions", "revisions")}
              </small>
            </article>
            <article>
              <span>{pick(language, "Signalements ouverts", "Open reports")}</span>
              <strong>{overview.open_reports}</strong>
              <small>
                {overview.active_invites} invitations
                {pick(language, "actives", "active")}
              </small>
            </article>
          </section>

          <section className="columns">
            <article className="panel">
              <div className="panelTitle">
                <div>
                  <span className="eyebrow">
                    PLATEFORME
                  </span>
                  <h2>{pick(language, "Santé opérationnelle", "Operational health")}</h2>
                </div>
                <em
                  className={`health ${overview.reliability.status}`}
                >
                  {overview.reliability.status ===
                  "healthy"
                    ? pick(language, "Saine", "Healthy")
                    : overview.reliability.status ===
                        "degraded"
                      ? pick(language, "Dégradée", "Degraded")
                      : pick(language, "Critique", "Critical")}
                </em>
              </div>

              <dl>
                <div>
                  <dt>{pick(language, "Disponibilité", "Availability")}</dt>
                  <dd>
                    {formatUptime(
                      overview.reliability.uptime_seconds,
                      language,
                    )}
                  </dd>
                </div>
                <div>
                  <dt>{pick(language, "Latence p95", "p95 latency")}</dt>
                  <dd>
                    {overview.reliability
                      .p95_duration_ms.toFixed(0)}{" "}
                    ms
                  </dd>
                </div>
                <div>
                  <dt>{pick(language, "Erreurs 5xx", "5xx errors")}</dt>
                  <dd>
                    {overview.reliability.total_5xx}
                  </dd>
                </div>
                <div>
                  <dt>{pick(language, "Requêtes lentes", "Slow requests")}</dt>
                  <dd>
                    {
                      overview.reliability
                        .slow_requests
                    }
                  </dd>
                </div>
              </dl>
            </article>

            <article className="panel">
              <div className="panelTitle">
                <div>
                  <span className="eyebrow">{pick(language, "FOURNISSEURS", "PROVIDERS")}</span>
                  <h2>{pick(language, "Flux externes", "External flows")}</h2>
                </div>
                <em className="health healthy">
                  {pick(language, "Actif", "Active")}
                </em>
              </div>

              <dl>
                <div>
                  <dt>{pick(language, "Requêtes", "Requests")}</dt>
                  <dd>
                    {String(
                      overview.upstream_metrics
                        .requests ?? 0,
                    )}
                  </dd>
                </div>
                <div>
                  <dt>{pick(language, "Échecs", "Failures")}</dt>
                  <dd>
                    {String(
                      overview.upstream_metrics
                        .failures ?? 0,
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Retries</dt>
                  <dd>
                    {String(
                      overview.upstream_metrics
                        .retries ?? 0,
                    )}
                  </dd>
                </div>
                <div>
                  <dt>{pick(language, "Concurrence max.", "Max concurrency")}</dt>
                  <dd>
                    {String(
                      overview.upstream_metrics
                        .peak_active ?? 0,
                    )}
                  </dd>
                </div>
              </dl>
            </article>
          </section>
        </>
      ) : null}

      {!loading && !error && tab === "users" ? (
        <section className="panel">
          <div className="panelTitle wrap">
            <div>
              <span className="eyebrow">
                {pick(language, "BÊTA-TESTEURS", "BETA TESTERS")}
              </span>
              <h2>{pick(language, "Comptes inscrits", "Registered accounts")}</h2>
            </div>

            <form
              className="search"
              onSubmit={(event) => {
                event.preventDefault();
                void load(query);
              }}
            >
              <input
                value={query}
                placeholder={pick(language, "Nom ou courriel", "Name or email")}
                aria-label={pick(language, "Rechercher un compte", "Search accounts")}
                onChange={(event) =>
                  setQuery(event.target.value)
                }
              />
              <button type="submit">
                {pick(language, "Rechercher", "Search")}
              </button>
            </form>
          </div>

          <div className="list">
            {users.map((user) => (
              <article
                className="userCard"
                key={user.id}
              >
                <span className="avatar">
                  {(user.display_name || user.email)
                    .slice(0, 1)
                    .toUpperCase()}
                </span>
                <div className="identity">
                  <strong>
                    {user.display_name ||
                      pick(language, "Sans nom affiché", "No display name")}
                    {user.is_admin ? (
                      <em>ADMIN</em>
                    ) : null}
                  </strong>
                  <span>{user.email}</span>
                </div>
                <dl>
                  <div>
                    <dt>{pick(language, "Dernière activité", "Last activity")}</dt>
                    <dd>
                      {formatDate(
                        user.last_login_at,
                        language,
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Sessions</dt>
                    <dd>
                      {user.active_sessions}
                    </dd>
                  </div>
                  <div>
                    <dt>{pick(language, "Espace", "Workspace")}</dt>
                    <dd>
                      {pick(language, "Révision", "Revision")}{" "}
                      {user.workspace_revision}
                    </dd>
                  </div>
                  <div>
                    <dt>{pick(language, "Contenu", "Content")}</dt>
                    <dd>
                      {user.watchlist_count} {pick(language, "suivis", "tracked")} ·{" "}
                      {user.portfolio_count} positions
                    </dd>
                  </div>
                </dl>
              </article>
            ))}
            {!users.length ? (
              <p className="empty">
                {pick(language, "Aucun compte trouvé.", "No account found.")}
              </p>
            ) : null}
          </div>
        </section>
      ) : null}

      {!loading && !error && tab === "invites" ? (
        <section className="columns">
          <form
            className="panel"
            onSubmit={(event) =>
              void createInvite(event)
            }
          >
            <div className="panelTitle">
              <div>
                <span className="eyebrow">
                  {pick(language, "ACCÈS CONTRÔLÉ", "CONTROLLED ACCESS")}
                </span>
                <h2>{pick(language, "Créer une invitation", "Create an invitation")}</h2>
              </div>
            </div>

            <label>
              <span>{pick(language, "Libellé", "Label")}</span>
              <input
                value={inviteLabel}
                minLength={2}
                maxLength={80}
                required
                onChange={(event) =>
                  setInviteLabel(
                    event.target.value,
                  )
                }
              />
            </label>

            <div className="formGrid">
              <label>
                <span>{pick(language, "Utilisations", "Uses")}</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={inviteUses}
                  onChange={(event) =>
                    setInviteUses(
                      Number(event.target.value),
                    )
                  }
                />
              </label>

              <label>
                <span>{pick(language, "Expiration", "Expiration")}</span>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={inviteDays}
                  onChange={(event) =>
                    setInviteDays(
                      Number(event.target.value),
                    )
                  }
                />
              </label>
            </div>

            <button
              className="primary"
              type="submit"
              disabled={busy}
            >
              {pick(language, "Générer le code", "Generate code")}
            </button>

            {createdCode ? (
              <div className="createdCode">
                <span>
                  {pick(language, "Copie ce code maintenant. Il ne sera plus affiché en entier.", "Copy this code now. It will not be shown in full again.")}
                </span>
                <strong>{createdCode}</strong>
                <button
                  type="button"
                  onClick={() =>
                    void navigator.clipboard.writeText(
                      createdCode,
                    )
                  }
                >
                  {pick(language, "Copier", "Copy")}
                </button>
              </div>
            ) : null}
          </form>

          <section className="panel">
            <div className="panelTitle">
              <div>
                <span className="eyebrow">
                  INVITATIONS
                </span>
                <h2>{pick(language, "Codes existants", "Existing codes")}</h2>
              </div>
            </div>

            <div className="list compact">
              {invites.map((invite) => (
                <article
                  className="inviteCard"
                  key={invite.id}
                >
                  <div>
                    <strong>{invite.label}</strong>
                    <span>
                      {invite.code_hint} ·{" "}
                      {invite.uses}/{invite.max_uses}{" "}
                      {pick(language, "utilisations", "uses")}
                    </span>
                    <small>
                      {pick(language, "Expiration", "Expiration")}: {" "}
                      {formatDate(
                        invite.expires_at,
                        language,
                      )}
                    </small>
                  </div>
                  <button
                    type="button"
                    disabled={
                      busy || !invite.active
                    }
                    onClick={() =>
                      void revokeInvite(invite.id)
                    }
                  >
                    {invite.active
                      ? pick(language, "Révoquer", "Revoke")
                      : pick(language, "Inactive", "Inactive")}
                  </button>
                </article>
              ))}

              {!invites.length ? (
                <p className="empty">
                  {pick(language, "Aucune invitation administrée.", "No managed invitation.")}
                </p>
              ) : null}
            </div>
          </section>
        </section>
      ) : null}

      {!loading && !error && tab === "reports" ? (
        <section className="panel">
          <div className="panelTitle">
            <div>
              <span className="eyebrow">
                {pick(language, "RETOURS BÊTA", "BETA FEEDBACK")}
              </span>
              <h2>{pick(language, "Signalements utilisateurs", "User reports")}</h2>
            </div>
          </div>

          <div className="list">
            {reports.map((report) => (
              <article
                className="reportCard"
                key={report.report_id}
              >
                <div className="reportHead">
                  <div>
                    <strong>
                      {report.category}
                    </strong>
                    <span>
                      {formatDate(
                        report.created_at,
                        language,
                      )}{" "}
                      · {report.route}
                    </span>
                  </div>

                  <select
                    value={report.status}
                    disabled={busy}
                    onChange={(event) =>
                      void updateReport(
                        report.report_id,
                        event.target
                          .value as ReportStatus,
                      )
                    }
                  >
                    <option value="new">
                      {pick(language, "Nouveau", "New")}
                    </option>
                    <option value="reviewing">
                      {pick(language, "En analyse", "Reviewing")}
                    </option>
                    <option value="resolved">
                      {pick(language, "Résolu", "Resolved")}
                    </option>
                  </select>
                </div>

                <p>{report.message}</p>
                <small>
                  {pick(language, "Requête", "Request")}: {" "}
                  {report.request_id || pick(language, "Non fournie", "Not provided")} ·
                  Version :{" "}
                  {report.app_version || pick(language, "Non fournie", "Not provided")}
                </small>
              </article>
            ))}

            {!reports.length ? (
              <p className="empty">
                {pick(language, "Aucun signalement enregistré.", "No report recorded.")}
              </p>
            ) : null}
          </div>
        </section>
      ) : null}
    </main>
  );
}
