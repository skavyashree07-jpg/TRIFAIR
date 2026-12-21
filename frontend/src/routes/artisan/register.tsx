import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { UserRoundPlus } from "lucide-react";

import { getCrafts, registerArtisanAccount } from "@/api";
import type { Craft } from "@/types";
import { TriangleMotifBand } from "@/components/art/TriangleMotifBand";

export const Route = createFileRoute("/artisan/register")({
  head: () => ({ meta: [{ title: "Artisan Account Request | TRIFAIR" }] }),
  component: ArtisanRegistrationPage,
});

export function ArtisanRegistrationPage() {
  const [mode, setMode] = useState<"independent" | "linked">("independent");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [village, setVillage] = useState("");
  const [craftId, setCraftId] = useState("");
  const [existingArtisanId, setExistingArtisanId] = useState("");
  const [crafts, setCrafts] = useState<Craft[]>([]);
  const [craftError, setCraftError] = useState<string | null>(null);
  const [loadingCrafts, setLoadingCrafts] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingMessage, setPendingMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void getCrafts()
      .then((items) => {
        if (!active) return;
        setCrafts(items);
        setCraftId(items[0]?.id ?? "");
        setCraftError(null);
      })
      .catch(() => {
        if (active) setCraftError("Craft options could not be loaded.");
      })
      .finally(() => {
        if (active) setLoadingCrafts(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    setPendingMessage(null);
    try {
      const response = await registerArtisanAccount(
        mode === "linked"
          ? {
              username,
              password,
              existing_artisan_id: existingArtisanId.trim(),
            }
          : {
              username,
              password,
              display_name: displayName.trim(),
              village: village.trim(),
              craft_id: craftId,
            },
      );
      setPendingMessage(response.message);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Account request could not be submitted.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-8">
      <section className="village-wall-card uneven-corners-lg p-6 sm:p-10 space-y-4">
        <div className="size-12 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
          <UserRoundPlus className="size-6" aria-hidden="true" />
        </div>
        <h1 className="font-heading text-4xl sm:text-5xl text-foreground">
          Artisan account request
        </h1>
        <p className="text-base text-muted-foreground">
          Request account access for a new profile or link to an existing NGO-managed Artisan profile.
          An administrator must review and approve every request.
        </p>
      </section>

      <TriangleMotifBand height={12} variant="alternating" />

      <form
        onSubmit={handleSubmit}
        className="village-wall-card uneven-corners p-6 sm:p-8 space-y-6"
      >
        <fieldset className="space-y-3">
          <legend className="font-heading text-xl font-semibold text-foreground">
            Choose the profile type
          </legend>
          <label className="flex items-start gap-3 rounded-lg border border-border p-3">
            <input
              type="radio"
              name="profile-mode"
              value="independent"
              checked={mode === "independent"}
              onChange={() => setMode("independent")}
            />
            <span>
              <strong className="block text-foreground">New independent profile</strong>
              <span className="text-sm text-muted-foreground">
                Create a pending profile for administrator review.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-3 rounded-lg border border-border p-3">
            <input
              type="radio"
              name="profile-mode"
              value="linked"
              checked={mode === "linked"}
              onChange={() => setMode("linked")}
            />
            <span>
              <strong className="block text-foreground">Existing NGO-managed profile</strong>
              <span className="text-sm text-muted-foreground">
                Use the profile ID provided by your NGO. This request will not create another Artisan profile.
              </span>
            </span>
          </label>
        </fieldset>

        {mode === "independent" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <label htmlFor="artisan-display-name" className="text-sm font-semibold text-foreground">
                Display name
              </label>
              <input
                id="artisan-display-name"
                required
                maxLength={120}
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                className="tap w-full rounded-lg border border-input bg-background px-3 py-3 text-foreground"
              />
            </div>
            <div className="space-y-2">
              <label htmlFor="artisan-village" className="text-sm font-semibold text-foreground">
                Village
              </label>
              <input
                id="artisan-village"
                required
                maxLength={120}
                value={village}
                onChange={(event) => setVillage(event.target.value)}
                className="tap w-full rounded-lg border border-input bg-background px-3 py-3 text-foreground"
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <label htmlFor="artisan-craft" className="text-sm font-semibold text-foreground">
                Craft
              </label>
              <select
                id="artisan-craft"
                required
                disabled={loadingCrafts || crafts.length === 0}
                value={craftId}
                onChange={(event) => setCraftId(event.target.value)}
                className="tap w-full rounded-lg border border-input bg-background px-3 py-3 text-foreground"
              >
                {crafts.map((craft) => (
                  <option key={craft.id} value={craft.id}>
                    {craft.name}
                  </option>
                ))}
              </select>
              {craftError && <p role="alert" className="text-sm text-danger-text">{craftError}</p>}
            </div>
            <p className="text-sm text-muted-foreground sm:col-span-2">
              Public consent remains pending until it is recorded through the appropriate review.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            <label htmlFor="existing-artisan-id" className="text-sm font-semibold text-foreground">
              Artisan profile ID
            </label>
            <input
              id="existing-artisan-id"
              required
              maxLength={40}
              value={existingArtisanId}
              onChange={(event) => setExistingArtisanId(event.target.value)}
              className="tap w-full rounded-lg border border-input bg-background px-3 py-3 font-mono text-foreground"
            />
            <p className="text-sm text-muted-foreground">
              Ask your NGO for the profile ID. Account access stays locked until an administrator verifies the request.
            </p>
          </div>
        )}

        <div className="space-y-2">
          <label htmlFor="artisan-username" className="text-sm font-semibold text-foreground">
            Username
          </label>
          <input
            id="artisan-username"
            required
            minLength={3}
            maxLength={60}
            autoComplete="username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            className="tap w-full rounded-lg border border-input bg-background px-3 py-3 text-foreground"
          />
        </div>
        <div className="space-y-2">
          <label htmlFor="artisan-password" className="text-sm font-semibold text-foreground">
            Password
          </label>
          <input
            id="artisan-password"
            required
            type="password"
            minLength={12}
            maxLength={200}
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="tap w-full rounded-lg border border-input bg-background px-3 py-3 text-foreground"
          />
          <p className="text-sm text-muted-foreground">Use at least 12 characters.</p>
        </div>

        {error && (
          <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-danger-text">
            {error}
          </div>
        )}
        {pendingMessage && (
          <div role="status" className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm text-foreground">
            {pendingMessage}
          </div>
        )}
        <button
          type="submit"
          disabled={submitting || !!pendingMessage || (mode === "independent" && (loadingCrafts || crafts.length === 0))}
          className="tap inline-flex w-full items-center justify-center rounded-lg bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? "Submitting request…" : "Submit account request"}
        </button>
        <p className="text-center text-sm text-muted-foreground">
          Already have an account?{" "}
          <Link to="/login" className="font-semibold text-primary underline underline-offset-4">
            Sign in
          </Link>
        </p>
      </form>
    </div>
  );
}
