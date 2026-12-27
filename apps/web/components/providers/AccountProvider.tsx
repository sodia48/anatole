"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  type AccountSession,
  type AccountUser,
  type WorkspaceSnapshot,
  WorkspaceConflict,
  getAccountStatus,
  MissingSession,
  getRemoteWorkspace,
  loginAccount,
  logoutAccount,
  logoutAllAccounts,
  putRemoteWorkspace,
  registerAccount,
  deleteAccount,
} from "@/lib/account";
import {
  type SyncedWorkspaceData,
  mergeWorkspace,
  readLocalWorkspace,
  workspaceFingerprint,
  writeLocalWorkspace,
  switchPortfolio,
} from "@/lib/workspace-sync";

export type AccountSyncState =
  | "anonymous"
  | "connecting"
  | "syncing"
  | "synced"
  | "offline"
  | "error";

type AccountContextValue = {
  user: AccountUser | null;
  hydrated: boolean;
  syncState: AccountSyncState;
  workspaceRevision: number;
  lastSyncedAt: string | null;
  error: string | null;
  signIn: (email: string, password: string) => Promise<void>;
  register: (
    email: string,
    password: string,
    displayName: string | undefined,
    options: {
      inviteCode?: string;
      acceptedTerms: boolean;
      acceptedPrivacy: boolean;
    },
  ) => Promise<void>;
  signOut: () => Promise<void>;
  signOutEverywhere: () => Promise<void>;
  syncNow: () => Promise<void>;
  refreshAccount: () => Promise<void>;
  deleteMyAccount: (password: string) => Promise<void>;
};

const AccountContext = createContext<AccountContextValue | null>(null);

function online(): boolean {
  return typeof navigator === "undefined" || navigator.onLine;
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

function isMissingSession(reason: unknown): boolean {
  const message = reason instanceof Error ? reason.message : "";
  return reason instanceof MissingSession || message.includes("Connexion requise");
}

function fullyPresent(data: SyncedWorkspaceData) {
  return {
    data,
    present: {
      watchlist: true,
      portfolio: true,
      alerts: true,
      preferences: true,
      advisor_profile: true,
      advisor_workspace: true,
      cockpit_universe: true,
      pro_cockpit: true,
      comparator_symbols: true,
      focus_layouts: true,
      focus_scripts: true,
      terminal_presets: true,
    },
  } as const;
}

export function AccountProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AccountUser | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [syncState, setSyncState] = useState<AccountSyncState>("anonymous");
  const [workspaceRevision, setWorkspaceRevision] = useState(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const revisionRef = useRef(0);
  const lastFingerprintRef = useRef("");
  const syncingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const rememberWorkspace = useCallback((workspace: WorkspaceSnapshot) => {
    revisionRef.current = workspace.revision;
    if (!mountedRef.current) return;
    setWorkspaceRevision(workspace.revision);
    setLastSyncedAt(workspace.updated_at ?? new Date().toISOString());
    lastFingerprintRef.current = workspaceFingerprint(workspace.data);
  }, []);

  const saveWorkspace = useCallback(async (
    expectedRevision: number,
    data: SyncedWorkspaceData,
    owner: string,
  ): Promise<WorkspaceSnapshot> => {
    try {
      return await putRemoteWorkspace(expectedRevision, data);
    } catch (reason) {
      if (!(reason instanceof WorkspaceConflict)) throw reason;
      const remote = await getRemoteWorkspace();
      const merged = mergeWorkspace(remote.data, fullyPresent(data));
      writeLocalWorkspace(merged, owner);
      return await putRemoteWorkspace(remote.revision, merged);
    }
  }, []);

  const pushLocal = useCallback(async () => {
    if (syncingRef.current || !user) return;
    syncingRef.current = true;
    setSyncState("syncing");
    setError(null);

    try {
      const local = readLocalWorkspace(user.id);
      const saved = await saveWorkspace(revisionRef.current, local.data, user.id);
      rememberWorkspace(saved);
      setSyncState("synced");
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Synchronisation indisponible.";
      setError(message);
      setSyncState(online() ? "error" : "offline");
      throw reason;
    } finally {
      syncingRef.current = false;
    }
  }, [rememberWorkspace, saveWorkspace, user]);

  const activateSession = useCallback(async (session: AccountSession) => {
    switchPortfolio(session.user.id);
    setUser(session.user);
    revisionRef.current = session.workspace.revision;
    setWorkspaceRevision(session.workspace.revision);

    const local = readLocalWorkspace(session.user.id);
    const merged = mergeWorkspace(session.workspace.data, local);
    writeLocalWorkspace(merged, session.user.id);
    setLastSyncedAt(session.workspace.updated_at);

    if (workspaceFingerprint(merged) === workspaceFingerprint(session.workspace.data)) {
      rememberWorkspace(session.workspace);
      setSyncState("synced");
      return;
    }

    setSyncState("syncing");
    try {
      const saved = await saveWorkspace(session.workspace.revision, merged, session.user.id);
      rememberWorkspace(saved);
      setSyncState("synced");
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Compte connecté, synchronisation en attente.";
      setError(message);
      setSyncState(online() ? "error" : "offline");
    }
  }, [rememberWorkspace, saveWorkspace]);

  useEffect(() => {
    let cancelled = false;

    const restore = async () => {
      setSyncState("connecting");
      try {
        let status;
        let lastStatusError: unknown = null;

        for (let attempt = 0; attempt < 4; attempt += 1) {
          try {
            status = await getAccountStatus();
            break;
          } catch (reason) {
            lastStatusError = reason;
            if (cancelled) return;

            if (isMissingSession(reason)) {
              switchPortfolio();
              setUser(null);
              setWorkspaceRevision(0);
              setLastSyncedAt(null);
              setError(null);
              setSyncState("anonymous");
              return;
            }

            if (attempt < 3) {
              setSyncState(online() ? "connecting" : "offline");
              await wait(600 * (attempt + 1));
            }
          }
        }

        if (!status) {
          if (cancelled) return;
          const message = lastStatusError instanceof Error
            ? lastStatusError.message
            : "Session temporairement impossible à vérifier.";
          setError(message || "Session temporairement impossible à vérifier.");
          setSyncState(online() ? "error" : "offline");
          return;
        }

        if (cancelled) return;
        switchPortfolio(status.user.id);
        setUser(status.user);
        setError(null);

        // La session est déjà authentifiée. Ne bloque pas l'interface privée
        // pendant la récupération/synchronisation du workspace, qui peut être
        // plus lente ou momentanément indisponible pendant un déploiement.
        setHydrated(true);

        try {
          const remote = await getRemoteWorkspace();
          if (cancelled || localStorage.getItem("anatole:portfolio:owner") !== status.user.id) return;
          revisionRef.current = remote.revision;
          setWorkspaceRevision(remote.revision);

          const local = readLocalWorkspace(status.user.id);
          const merged = mergeWorkspace(remote.data, local);
          writeLocalWorkspace(merged, status.user.id);
          const saved = workspaceFingerprint(merged) === workspaceFingerprint(remote.data)
            ? remote
            : await saveWorkspace(remote.revision, merged, status.user.id);
          if (cancelled) return;
          rememberWorkspace(saved);
          setSyncState("synced");
        } catch (reason) {
          if (cancelled) return;
          const message = reason instanceof Error
            ? reason.message
            : "Compte connecté, synchronisation indisponible.";
          setError(message);
          setSyncState(online() ? "error" : "offline");
        }
      } finally {
        if (!cancelled) setHydrated(true);
      }
    };

    void restore();
    return () => {
      cancelled = true;
    };
  }, [rememberWorkspace, saveWorkspace]);

  useEffect(() => {
    if (!user) return;

    const checkLocalChanges = () => {
      if (syncingRef.current || !online()) return;
      const current = readLocalWorkspace(user.id).data;
      if (workspaceFingerprint(current) !== lastFingerprintRef.current) {
        void pushLocal().catch(() => undefined);
      }
    };

    const pullRemote = async () => {
      if (syncingRef.current || !online()) return;
      const current = readLocalWorkspace(user.id).data;
      if (workspaceFingerprint(current) !== lastFingerprintRef.current) return;
      try {
        const remote = await getRemoteWorkspace();
        if (remote.revision > revisionRef.current &&
            workspaceFingerprint(readLocalWorkspace(user.id).data) === lastFingerprintRef.current) {
          writeLocalWorkspace(remote.data, user.id);
          rememberWorkspace(remote);
          setSyncState("synced");
        }
      } catch {
        setSyncState(online() ? "error" : "offline");
      }
    };

    const localTimer = window.setInterval(checkLocalChanges, 5_000);
    const remoteTimer = window.setInterval(() => void pullRemote(), 45_000);
    const onStorage = () => checkLocalChanges();
    const onOnline = () => {
      setSyncState("syncing");
      checkLocalChanges();
      void pullRemote();
    };
    const onOffline = () => setSyncState("offline");

    window.addEventListener("storage", onStorage);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.clearInterval(localTimer);
      window.clearInterval(remoteTimer);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [pushLocal, rememberWorkspace, user]);

  const clearAccountState = useCallback(() => {
    switchPortfolio();
    setUser(null);
    setWorkspaceRevision(0);
    setLastSyncedAt(null);
    setError(null);
    setSyncState("anonymous");
    revisionRef.current = 0;
    lastFingerprintRef.current = "";
  }, []);

  const value = useMemo<AccountContextValue>(() => ({
    user,
    hydrated,
    syncState,
    workspaceRevision,
    lastSyncedAt,
    error,
    signIn: async (email, password) => {
      setSyncState("connecting");
      setError(null);
      try {
        await activateSession(await loginAccount({ email, password }));
      } catch (reason) {
        const message = reason instanceof Error ? reason.message : "Connexion impossible.";
        setError(message);
        setSyncState("error");
        throw reason;
      }
    },
    register: async (email, password, displayName, options) => {
      setSyncState("connecting");
      setError(null);
      try {
        await activateSession(await registerAccount({
          email,
          password,
          display_name: displayName,
          invite_code: options.inviteCode,
          accepted_terms: options.acceptedTerms,
          accepted_privacy: options.acceptedPrivacy,
        }));
      } catch (reason) {
        const message = reason instanceof Error ? reason.message : "Création du compte impossible.";
        setError(message);
        setSyncState("error");
        throw reason;
      }
    },
    signOut: async () => {
      clearAccountState();
      await logoutAccount().catch(() => undefined);
    },
    signOutEverywhere: async () => {
      await logoutAllAccounts().catch(() => undefined);
      clearAccountState();
    },
    syncNow: async () => {
      await pushLocal();
    },
    refreshAccount: async () => {
      const status = await getAccountStatus();
      setUser(status.user);
    },
    deleteMyAccount: async (password) => {
      await deleteAccount({ password, confirmation: "SUPPRIMER" });
      clearAccountState();
    },
  }), [
    activateSession,
    clearAccountState,
    error,
    hydrated,
    lastSyncedAt,
    pushLocal,
    syncState,
    user,
    workspaceRevision,
  ]);

  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}

export function useAccount(): AccountContextValue {
  const value = useContext(AccountContext);
  if (!value) throw new Error("useAccount doit être utilisé dans AccountProvider");
  return value;
}
