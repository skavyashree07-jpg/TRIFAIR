import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";

import { changeOwnPassword } from "@/api";
import { useAuth } from "@/lib/auth";
import { getDashboardPath } from "@/lib/auth-session";

export const Route = createFileRoute("/change-password")({
  head: () => ({
    meta: [{ title: "Change temporary password | TRIFAIR" }],
  }),
  component: ChangePasswordPage,
});

export function ChangePasswordPage() {
  const navigate = useNavigate();
  const { session, isReady, setSession } = useAuth();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isReady) return;
    if (!session) {
      void navigate({ to: "/login" });
    } else if (!session.mustChangePassword) {
      void navigate({ to: getDashboardPath(session.role) });
    }
  }, [isReady, navigate, session]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!session?.mustChangePassword) return;
    if (newPassword !== confirmation) {
      setError("The new passwords do not match.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await changeOwnPassword({
        current_password: currentPassword,
        new_password: newPassword,
      });
      setSession({ ...session, mustChangePassword: false });
      await navigate({ to: getDashboardPath(session.role) });
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "The password could not be changed. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (!isReady || !session?.mustChangePassword) return null;

  return (
    <main className="mx-auto max-w-lg space-y-6">
      <section className="village-wall-card uneven-corners-lg space-y-3 p-6 sm:p-10">
        <h1 className="font-heading text-3xl text-foreground">Change your temporary password</h1>
        <p className="text-sm text-muted-foreground">
          Set a new password before using the NGO workspace. Your temporary password is not retained
          after this change.
        </p>
      </section>

      <form
        onSubmit={handleSubmit}
        className="village-wall-card uneven-corners space-y-5 p-6 sm:p-8"
      >
        <div className="space-y-2">
          <label htmlFor="temporary-password" className="text-sm font-semibold text-foreground">
            Temporary password
          </label>
          <input
            id="temporary-password"
            type="password"
            autoComplete="current-password"
            required
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
            className="tap w-full rounded-lg border border-input bg-background px-3 py-3 text-foreground"
          />
        </div>

        <div className="space-y-2">
          <label htmlFor="new-password" className="text-sm font-semibold text-foreground">
            New password
          </label>
          <input
            id="new-password"
            type="password"
            autoComplete="new-password"
            minLength={12}
            maxLength={200}
            required
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            className="tap w-full rounded-lg border border-input bg-background px-3 py-3 text-foreground"
          />
          <p className="text-xs text-muted-foreground">Use at least 12 characters.</p>
        </div>

        <div className="space-y-2">
          <label htmlFor="confirm-password" className="text-sm font-semibold text-foreground">
            Confirm new password
          </label>
          <input
            id="confirm-password"
            type="password"
            autoComplete="new-password"
            minLength={12}
            maxLength={200}
            required
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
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
          {submitting ? "Updating password…" : "Change password"}
        </button>
      </form>
    </main>
  );
}
