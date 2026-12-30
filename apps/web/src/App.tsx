import { LogOut } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes, useNavigate } from "react-router-dom";
import type { Account } from "@synccanvas/shared";
import { api, ApiError, errorMessage, useResource } from "./api.js";
import { AuthPage } from "./AuthPage.js";
import { BoardPage } from "./BoardPage.js";
import { Dashboard } from "./Dashboard.js";
import { ServiceStatusPage } from "./ServiceStatus.js";
import { Brand, Notice } from "./ui.js";
import { invalidateOfflineAccess } from "./collab/offlineAccess.js";

function WorkspaceApp() {
  const session = useResource<{ user: Account }>("/auth/me");
  const [local, setLocal] = useState<Account | null | undefined>();
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState("");
  const navigate = useNavigate();
  const user = local === undefined ? session.data?.user ?? null : local;
  const sessionError = session.error && !(session.error instanceof ApiError && session.error.status === 401);

  async function logout() {
    setError("");
    setSigningOut(true);
    try {
      await api<void>("/auth/logout", { method: "POST" });
      invalidateOfflineAccess();
      setLocal(null);
      navigate("/login", { replace: true });
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setSigningOut(false);
    }
  }

  function afterSession(children: ReactNode) {
    if (local === undefined && session.loading) return <p role="status" className="center-page">Loading session…</p>;
    return children;
  }

  const header = user ? (
    <header className="topbar">
      <Brand />
      <div className="account-bar">
        <span className="avatar" aria-hidden="true">{user.name.slice(0, 1).toUpperCase()}</span>
        <span className="account-name">{user.name}</span>
        <button type="button" className="icon-button" onClick={logout} disabled={signingOut} aria-label="Sign out" title="Sign out">
          <LogOut size={17} aria-hidden="true" />
        </button>
      </div>
    </header>
  ) : null;

  return (
    <>
      <Notice>{error || (sessionError && local === undefined && navigator.onLine ? errorMessage(session.error) : "")}</Notice>
      <Routes>
        <Route path="/" element={afterSession(user ? <>{header}<Dashboard /></> : <Navigate to="/login" replace />)} />
        <Route path="/login" element={afterSession(<AuthPage key="login" mode="login" user={user} setUser={setLocal} />)} />
        <Route path="/register" element={afterSession(<AuthPage key="register" mode="register" user={user} setUser={setLocal} />)} />
        <Route path="/boards/:id" element={afterSession(<>{header}<BoardPage user={user} /></>)} />
        <Route path="/status" element={<ServiceStatusPage />} />
        <Route path="*" element={<main className="center-page"><h1>Page not found</h1><Link to="/">Back to SyncCanvas</Link></main>} />
      </Routes>
    </>
  );
}

export function App() {
  return <BrowserRouter><WorkspaceApp /></BrowserRouter>;
}
