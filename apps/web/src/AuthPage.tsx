import { ArrowRight, Boxes, LayoutGrid, ShieldCheck } from "lucide-react";
import { useState } from "react";
import type { FormEvent } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { z } from "zod";
import { LoginInputSchema, RegisterInputSchema } from "@synccanvas/shared";
import type { Account } from "@synccanvas/shared";
import { api, ApiError, errorMessage } from "./api.js";
import { Brand, Notice } from "./ui.js";
import { invalidateOfflineAccess } from "./collab/offlineAccess.js";

type AuthPageProps = { mode: "login" | "register"; user: Account | null; setUser: (user: Account) => void };

export function AuthPage({ mode, user, setUser }: AuthPageProps) {
  const [query] = useSearchParams();
  const navigate = useNavigate();
  const next = query.get("next") ?? "/";
  const destination = /^\/boards\/[\w-]+(?:\?[^#]*)?$/.test(next) ? next : "/";
  const isRegister = mode === "register";
  const [fields, setFields] = useState<Record<string, string[] | undefined>>({});
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  if (user) return <Navigate to={destination} replace />;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFields({});
    setError("");
    const form = new FormData(event.currentTarget);
    const credentials = { email: form.get("email"), password: form.get("password") };
    const result = isRegister
      ? RegisterInputSchema.safeParse({ ...credentials, name: form.get("name") })
      : LoginInputSchema.safeParse(credentials);
    if (!result.success) {
      setFields(z.flattenError(result.error).fieldErrors);
      return;
    }
    setPending(true);
    try {
      const resultUser = await api<{ user: Account }>(`/auth/${mode}`, { method: "POST", body: result.data });
      invalidateOfflineAccess();
      setUser(resultUser.user);
      navigate(destination, { replace: true });
    } catch (failure) {
      if (failure instanceof ApiError && failure.fields) setFields(failure.fields);
      else setError(errorMessage(failure));
    } finally {
      setPending(false);
    }
  }

  const alternate = isRegister ? "/login" : "/register";
  const alternateLink = destination === "/" ? alternate : `${alternate}?next=${encodeURIComponent(destination)}`;

  return (
    <main className="auth-layout">
      <section className="auth-form-shell">
        <Brand />
        <div className="auth-content">
          <h1>{isRegister ? "Create your account" : "Sign in to SyncCanvas"}</h1>
          <p className="muted">{destination === "/" ? "Access your workspaces and boards." : "Sign in to continue to the shared board."}</p>
          <form className="stack" onSubmit={submit} noValidate>
            {isRegister && (
              <label className="field">
                Name
                <input name="name" autoComplete="name" aria-invalid={Boolean(fields.name)} aria-describedby={fields.name ? "name-error" : undefined} />
                {fields.name && <span className="field-error" id="name-error">{fields.name[0]}</span>}
              </label>
            )}
            <label className="field">
              Email address
              <input name="email" type="email" autoComplete="email" aria-invalid={Boolean(fields.email)} aria-describedby={fields.email ? "email-error" : undefined} />
              {fields.email && <span className="field-error" id="email-error">{fields.email[0]}</span>}
            </label>
            <label className="field">
              Password
              <input name="password" type="password" autoComplete={isRegister ? "new-password" : "current-password"}
                aria-invalid={Boolean(fields.password)} aria-describedby={fields.password ? "password-error" : undefined} />
              {fields.password && <span className="field-error" id="password-error">{fields.password[0]}</span>}
            </label>
            <Notice>{error}</Notice>
            <button className="button primary" disabled={pending}>
              {pending ? "Please wait…" : isRegister ? "Create account" : "Sign in"}
              <ArrowRight size={16} aria-hidden="true" />
            </button>
          </form>
          <p className="auth-switch muted">{isRegister ? "Already have an account?" : "New to SyncCanvas?"}{" "}
            <Link to={alternateLink}>{isRegister ? "Sign in" : "Create an account"}</Link>
          </p>
        </div>
        <Link to="/status" className="status-link">Service status</Link>
      </section>
      <div className="auth-visual blueprint" aria-hidden="true">
        <div className="auth-orbit">
          <div className="auth-tile tile-one"><Boxes size={28} /></div>
          <div className="auth-tile tile-two"><LayoutGrid size={43} /></div>
          <div className="auth-tile tile-three"><ShieldCheck size={25} /></div>
        </div>
      </div>
    </main>
  );
}
