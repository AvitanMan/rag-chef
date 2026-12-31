"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppSessionContext, kitchenFetch, type AppSession } from "../lib/app-session";
import { accountStoragePrefix, browserScope, clearAccountStorage, scopedStorage } from "../lib/private-storage";

export function AppSessionGate({ hosted, children }: { hosted: boolean; children: ReactNode }) {
  const [session, setSession] = useState<AppSession | null>(hosted ? null : { mode: "local", authenticated: true });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("Our kitchen");
  const [timezone, setTimezone] = useState("");
  const [locked, setLocked] = useState(false);
  const [backupNotice, setBackupNotice] = useState("");
  const current = useRef(session);
  const identity = locked ? "locked" : session?.mode === "local" ? "local"
    : session?.user ? JSON.stringify([session.user.id, session.household?.id]) : "anonymous";
  const lifetime = useMemo(() => browserScope(identity), [identity]);
  const sessionRequest = useRef(0);
  const checkingBackup = useRef(false);
  useEffect(() => {
    if (!hosted) return;
    // Hosted pages require a current session, including before sign-in. Remove
    // an older local shell as soon as the gate mounts, rather than after login.
    void (async () => {
      try {
        if (!("serviceWorker" in navigator)) return;
        const rows = await navigator.serviceWorker.getRegistrations();
        await Promise.all(rows.filter(row => [row.active, row.waiting, row.installing].some(worker => worker?.scriptURL.endsWith("/kitchen-sw.js"))).map(row => row.unregister()));
      } catch { /* A blocked browser store must not prevent sign-in. */ }
    })();
    void (async () => {
      try {
        if (!("caches" in window)) return;
        const keys = await caches.keys();
        await Promise.all(keys.filter(key => key.startsWith("rag-chef-shell-")).map(key => caches.delete(key)));
      } catch { /* The server also marks hosted responses no-store. */ }
    })();
  }, [hosted]);
  const clearPrivate = useCallback((userId?: string): boolean => {
    if (!userId) return true;
    let cleared = true;
    // Browser storage can be blocked independently. Cleanup failure must never
    // leave a signed-out account mounted or prevent the next session replacing it.
    try { clearAccountStorage(window.localStorage, userId); } catch { cleared = false; }
    try { clearAccountStorage(window.sessionStorage, userId); } catch { cleared = false; }
    try { window.history.replaceState(null, "", window.location.pathname); } catch { cleared = false; }
    return cleared;
  }, []);
  const checkSession = useCallback(async (expected?: AppSession) => {
    if (!hosted) return true;
    if (expected && (!lifetime.isActive() || !expected.user || !expected.household)) return false;
    // A newer focus check may supersede an action. Require that check to
    // hide private views on failure too, without ever replaying the action.
    if (expected) checkingBackup.current = true;
    const requestId = ++sessionRequest.current;
    try {
      const response = await fetch("/api/session", { cache: "no-store", signal: AbortSignal.timeout(8_000) });
      if (!response.ok) throw new Error("Sign-in is temporarily unavailable. Retry to reconnect.");
      const next = await response.json() as AppSession;
      if (next.mode !== "hosted" || typeof next.authenticated !== "boolean" || next.authenticated && !next.user?.id) throw new Error("The server returned an invalid session. Retry to reconnect.");
      if (requestId !== sessionRequest.current || !lifetime.isActive()) return false;
      const previous = current.current;
      let cleared = true;
      if (previous?.user && (previous.user.id !== next.user?.id || previous.household?.id !== next.household?.id)) {
        lifetime.revoke();
        cleared = clearPrivate(previous.user.id);
      }
      const matches = !expected || (next.authenticated && next.user?.id === expected.user?.id
        && next.household?.id === expected.household?.id && next.household?.name === expected.household?.name
        && next.household?.role === expected.household?.role);
      if (!matches) setBackupNotice("Your access changed. Check the signed-in account and reopen Settings to try again.");
      else if (expected) setBackupNotice("");
      checkingBackup.current = false;
      setLocked(false);
      current.current = next;
      setSession(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next); setError(cleared ? "" : "Your account changed. Browser storage cleanup was blocked; clear this site’s data on shared computers.");
      return matches;
    } catch (cause) {
      if (requestId === sessionRequest.current && lifetime.isActive()) {
        if (checkingBackup.current) {
          // Unmount private views, but retain scoped drafts until we know whose session this is.
          lifetime.revoke();
          setLocked(true);
        }
        setError(cause instanceof Error ? cause.message : "Could not check your session.");
      }
      return false;
    }
  }, [clearPrivate, hosted, lifetime]);
  const refreshSession = useCallback(async () => { await checkSession(); }, [checkSession]);
  const revalidateBackup = useCallback(() => checkSession(session ?? undefined), [checkSession, session]);
  useEffect(() => {
    lifetime.activate();
    if (locked) return () => lifetime.revoke();
    const timer = window.setTimeout(() => { setTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone); void refreshSession(); }, 0);
    const check = () => { if (document.visibilityState === "visible") void refreshSession(); };
    const interval = hosted ? window.setInterval(check, 30_000) : undefined;
    window.addEventListener("focus", check); window.addEventListener("rag-chef-session-check", check);
    return () => { lifetime.revoke(); clearTimeout(timer); clearInterval(interval); window.removeEventListener("focus", check); window.removeEventListener("rag-chef-session-check", check); };
  }, [hosted, lifetime, locked, refreshSession]);
  const signOut = useCallback(async () => {
    sessionRequest.current++;
    checkingBackup.current = false;
    setBusy(true);
    try {
      const response = await fetch("/api/auth/sign-out", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (!response.ok) throw new Error("Sign-out failed. Retry while connected.");
      lifetime.revoke(); const cleared = clearPrivate(current.current?.user?.id);
      sessionRequest.current++;
      current.current = { mode: "hosted", authenticated: false }; setSession(current.current);
      if (!cleared) setError("You are signed out. Browser storage cleanup was blocked; clear this site’s data on shared computers.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not sign out."); }
    finally { setBusy(false); }
  }, [clearPrivate, lifetime]);
  const prefix = session?.mode === "hosted" && session.user && session.household ? accountStoragePrefix(session.user.id, session.household.id) : "";
  const storage = useMemo(() => ({
    local: scopedStorage(() => window.localStorage, prefix, () => lifetime.isActive()),
    tab: scopedStorage(() => window.sessionStorage, prefix, () => lifetime.isActive()),
    storageKey: (key: string) => prefix + key,
  }), [lifetime, prefix]);
  const context = useMemo(() => ({ session: session ?? { mode: "hosted" as const, authenticated: false }, ...storage, refreshSession, revalidateBackup, signOut,
    fetch: (input: RequestInfo | URL, init?: RequestInit) => {
      if (!lifetime.isActive()) return Promise.reject(new Error("Your sign-in changed. Refresh the kitchen before continuing."));
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      if (session?.mode === "hosted" && session.user && session.household) {
        headers.set("X-Rag-Chef-Actor", session.user.id); headers.set("X-Rag-Chef-Household", session.household.id);
      }
      return kitchenFetch(input, { ...init, headers });
    },
  }), [session, storage, refreshSession, revalidateBackup, signOut, lifetime]);

  async function signIn() {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/auth/sign-in/social", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: "google", callbackURL: window.location.href }) });
      const result = await response.json() as { url?: string; error?: { message?: string } };
      if (!response.ok || typeof result.url !== "string") throw new Error("Google sign-in is not configured or unavailable. Please retry later.");
      window.location.assign(result.url);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Sign-in failed."); setBusy(false); }
  }
  async function joinOrCreate() {
    setBusy(true); setError("");
    try {
      const invitationId = new URL(window.location.href).searchParams.get("invitation");
      const response = await fetch(invitationId ? "/api/household/invitations/accept" : "/api/household", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(invitationId ? { invitationId } : { name, timezone }) });
      const result = await response.json() as { url?: string; error?: { message?: string } };
      if (!response.ok) throw new Error(result.error?.message ?? "Could not join this kitchen.");
      window.history.replaceState(null, "", "/"); await refreshSession();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not join this kitchen."); }
    finally { setBusy(false); }
  }
  if (locked) return <main className="account-gate"><section className="panel account-panel">
    <h1>Check your household</h1>
    <p role="alert">We couldn’t verify your access. Reconnect and retry, then open Settings to start the backup action again.</p>
    <button className="primary-button" disabled={busy} onClick={async () => {
      setBusy(true);
      await refreshSession();
      setBusy(false);
    }}>{busy ? "Checking…" : "Retry sign-in status"}</button>
  </section></main>;
  const notice = backupNotice && <div className="session-notice" role="status">{backupNotice}<button onClick={() => setBackupNotice("")}>Dismiss</button></div>;
  if (session && (session.mode === "local" || session.authenticated && session.household)) {
    return <AppSessionContext.Provider value={context}><div key={identity}>{notice}{error && <div className="session-notice" role="status">{error}<button onClick={() => void refreshSession()}>Retry connection</button></div>}{children}</div></AppSessionContext.Provider>;
  }
  return <main className="account-gate"><section className="panel account-panel"><h1>Your kitchen, together</h1>{notice}
    {!session ? <p role="status">Checking your sign-in…</p> : !session.authenticated ? <><p>Sign in to your family’s RAG Chef pantry, dinners, and shopping list.</p><button className="primary-button" disabled={busy} onClick={() => void signIn()}>Continue with Google</button></> : <>
      <p>Signed in as {session.user?.email}.</p>
      {typeof window !== "undefined" && new URL(window.location.href).searchParams.has("invitation") ? <><p>Accept this invitation to share the family kitchen.</p><button className="primary-button" disabled={busy} onClick={() => void joinOrCreate()}>Accept kitchen invitation</button></> : session.canCreateHousehold ? <><label>Kitchen name<input value={name} maxLength={80} onChange={event => setName(event.target.value)} /></label><label>Household timezone<input value={timezone} onChange={event => setTimezone(event.target.value)} /></label><button className="primary-button" disabled={busy || !name.trim() || !timezone} onClick={() => void joinOrCreate()}>Create family kitchen</button></> : <p>An invitation is needed. Open the link shared by your kitchen owner, or ask the beta administrator for access.</p>}
      <button className="text-button" disabled={busy} onClick={() => void signOut()}>Sign out</button></>}
    {error && <p role="alert">{error}</p>}<button className="text-button" disabled={busy} onClick={() => void refreshSession()}>Retry sign-in status</button>
  </section></main>;
}
