import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { LogIn } from "lucide-react";

import { AuthApiError, login as loginApi } from "@/api";
import { createAuthSession, getDashboardPath } from "@/lib/auth-session";
import { useAuth } from "@/lib/auth";
import { TriangleMotifBand } from "@/components/art/TriangleMotifBand";

export const Route = createFileRoute("/login")({
  head: () => ({
    meta: [{ title: "Sign in | TRIFAIR" }],
  }),
  component: LoginPage,
});

export function LoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { session, setSession } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (session) {
      void navigate({
        to: getDashboardPath(session.role, session.mustChangePassword),
      });
    }
  }, [session, navigate]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);

    try {
      const response = await loginApi({ username, password });
      if (response.role !== "admin" && response.role !== "ngo" && response.role !== "artisan") {
        setError("This account type cannot access the dashboard.");
        return;
      }
      setSession(createAuthSession(response));
      await navigate({
        to: getDashboardPath(response.role, response.must_change_password),
      });
    } catch (err) {
      if (err instanceof AuthApiError) {
        setError(
          err.status === 401
            ? "Invalid username or password."
            : err.detail ?? "Sign-in failed. Please try again.",
        );
      } else {
        setError("Sign-in failed. Please check your connection.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-lg space-y-8">
      <section className="village-wall-card uneven-corners-lg p-6 sm:p-10 space-y-3">
        <div className="size-12 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
          <LogIn className="size-6" aria-hidden="true" />
        </div>
        <h1 className="font-heading text-4xl sm:text-5xl text-foreground">
          {t("auth.loginTitle", "Sign in")}
        </h1>
        <p className="text-base text-muted-foreground">
          {t("auth.loginBody", "          Sign in to your Artisan, NGO or Admin workspace.")}
        </p>
      </section>

      <TriangleMotifBand height={12} variant="alternating" />

      <form
        onSubmit={handleSubmit}
        className="village-wall-card uneven-corners p-6 sm:p-8 space-y-6"
      >
        <div className="space-y-2">
          <label htmlFor="login-username" className="text-sm font-semibold text-foreground">
            Username
          </label>
          <input
            id="login-username"
            type="text"
            autoComplete="username"
            required
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            className="tap w-full rounded-lg border border-input bg-background px-3 py-3 text-foreground"
          />
        </div>

        <div className="space-y-2">
          <label htmlFor="login-password" className="text-sm font-semibold text-foreground">
            Password
          </label>
          <input
            id="login-password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="tap w-full rounded-lg border border-input bg-background px-3 py-3 text-foreground"
          />
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-danger-text"
          >
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="tap inline-flex w-full items-center justify-center rounded-lg bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? "Signing in…" : "Sign in"}
        </button>
        <p className="text-center text-sm text-muted-foreground">
          New Artisan?{" "}
          <Link to="/artisan/register" className="font-semibold text-primary underline underline-offset-4">
            Request an account
          </Link>
        </p>
      </form>
    </div>
  );
}
