import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Check, CircleAlert, EyeOff, ShieldCheck } from "lucide-react";

import { getArtisanConsent, updateArtisanConsent } from "@/api";
import type { ArtisanConsent, ArtisanConsentDecision } from "@/types";
import { RequireRole } from "@/lib/RequireRole";
import "@/operations/operations.css";

export const Route = createFileRoute("/artisan/consent")({
  head: () => ({ meta: [{ title: "Consent & Privacy | TRIFAIR Artisan Portal" }] }),
  component: ArtisanConsentPage,
});

const statusLabels: Record<ArtisanConsent["consent_status"], string> = {
  pending: "No decision recorded",
  consented: "Consent active",
  declined: "Declined",
  withdrawn: "Withdrawn",
};

function formatDecisionDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("en-IN", {
        dateStyle: "long",
        timeStyle: "short",
        timeZone: "UTC",
      }).format(date);
}

export function ArtisanConsentPage() {
  const [consent, setConsent] = useState<ArtisanConsent | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadConsent = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setConsent(await getArtisanConsent());
    } catch (loadError) {
      setError(
        loadError instanceof Error ? loadError.message : "Consent status could not be loaded.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConsent();
  }, [loadConsent]);

  const recordDecision = async (decision: ArtisanConsentDecision) => {
    if (
      decision === "withdraw" &&
      !window.confirm(
        "Withdraw your consent? Your artisan profile and associated products will no longer be publicly visible.",
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await updateArtisanConsent(decision);
      setConsent(updated);
      setNotice(
        decision === "accept"
          ? "Your consent has been recorded."
          : decision === "decline"
            ? "Your decision to decline has been recorded."
            : "Your consent has been withdrawn.",
      );
    } catch (decisionError) {
      setError(
        decisionError instanceof Error
          ? decisionError.message
          : "Your consent decision could not be saved.",
      );
    } finally {
      setBusy(false);
    }
  };

  const status = consent?.consent_status;

  return (
    <RequireRole allowedRoles={["artisan"]}>
      <div className="shell">
        <aside className="sidebar" aria-label="Artisan portal navigation">
          <Link className="brand" to="/artisan/dashboard">
            <span aria-hidden="true">T</span>
            <div>
              <b>TRIFAIR</b>
              <small>ARTISAN PORTAL</small>
            </div>
          </Link>
          <section>
            <small className="group">ARTISAN WORKSPACE</small>
            <Link className="nav" to="/artisan/dashboard">
              <ArrowLeft size={16} aria-hidden="true" />
              Dashboard
            </Link>
            <Link className="nav active" aria-current="page" to="/artisan/consent">
              <ShieldCheck size={16} aria-hidden="true" />
              Consent &amp; Privacy
            </Link>
          </section>
          <div className="side-note">
            <b>Your choice matters</b>
            <p>Consent is voluntary. You can withdraw it at any time.</p>
          </div>
        </aside>

        <main className="main">
          <header>
            <span>TRIFAIR / ARTISAN PORTAL / CONSENT &amp; PRIVACY</span>
            <Link className="btn" to="/artisan/dashboard">
              Dashboard
            </Link>
          </header>
          <div className="banner">
            Your profile is never made public because of account approval alone.
          </div>
          <div className="page">
            <div className="heading">
              <div>
                <small className="eyebrow">YOUR INFORMATION, YOUR DECISION</small>
                <h1>Consent &amp; Privacy</h1>
                <p>Review how TRIFAIR uses and shares your artisan information.</p>
              </div>
              <ShieldCheck aria-hidden="true" size={32} />
            </div>

            {loading && (
              <p className="notice" role="status" aria-busy="true">
                Loading your saved consent decision…
              </p>
            )}
            {error && (
              <div className="notice portal-error" role="alert">
                <span>{error}</span>
                {!loading && (
                  <button className="btn" type="button" onClick={() => void loadConsent()}>
                    Retry
                  </button>
                )}
              </div>
            )}
            {notice && (
              <p className="notice" role="status">
                {notice}
              </p>
            )}

            {!loading && consent && (
              <section className="card" aria-labelledby="consent-status-title">
                <div className="consent-status">
                  {status === "consented" ? (
                    <Check aria-hidden="true" />
                  ) : status === "pending" ? (
                    <CircleAlert aria-hidden="true" />
                  ) : (
                    <EyeOff aria-hidden="true" />
                  )}
                  <div>
                    <h2 id="consent-status-title">
                      Current status: {statusLabels[consent.consent_status]}
                    </h2>
                    <p>
                      {consent.consent_updated_at
                        ? `Last decision recorded ${formatDecisionDate(consent.consent_updated_at)} (UTC).`
                        : status === "pending"
                          ? "No consent decision has been recorded for your profile."
                          : "A decision exists, but its timestamp is not available for this existing record."}
                    </p>
                  </div>
                </div>
                <p className="notice">
                  {status === "consented"
                    ? "Your consent makes eligible artisan profile information public. Each product and its QR verification details still require approval. You may withdraw consent below."
                    : "Until you explicitly accept, your profile and associated products stay out of public listings and product approval remains blocked."}
                </p>
                <div className="consent-actions" aria-label="Consent choices">
                  {status === "consented" ? (
                    <button
                      className="btn danger"
                      type="button"
                      disabled={busy}
                      onClick={() => void recordDecision("withdraw")}
                    >
                      {busy ? "Saving…" : "Withdraw consent"}
                    </button>
                  ) : (
                    <>
                      <button
                        className="btn primary"
                        type="button"
                        disabled={busy}
                        onClick={() => void recordDecision("accept")}
                      >
                        {busy ? "Saving…" : "Accept consent"}
                      </button>
                      {status === "pending" && (
                        <button
                          className="btn"
                          type="button"
                          disabled={busy}
                          onClick={() => void recordDecision("decline")}
                        >
                          Decline consent
                        </button>
                      )}
                    </>
                  )}
                </div>
              </section>
            )}

            <section className="card">
              <h2>TRIFAIR artisan consent terms</h2>
              <p>
                Only artisans and communities who have given free, prior and informed consent are
                shown publicly. Consent is informed and voluntary; artisans and community elders
                have autonomy over how their stories and traditional symbols are represented.
                TRIFAIR facilitates direct NGO–artisan relationships and does not claim ownership of
                your story, identity or cultural heritage. You may decline or withdraw without
                changing your account login.
              </p>
            </section>

            <section className="card">
              <h2>What information is used and why</h2>
              <ul>
                <li>
                  Your account username and protected password credentials are used to secure
                  sign-in and connect you to your own Artisan profile.
                </li>
                <li>
                  Your chosen display name or alias, village name, craft and story are used to
                  describe your work and document its provenance.
                </li>
                <li>
                  Product titles, descriptions, images, craft details and pricing information are
                  used to manage listings, review products and support orders and payouts.
                </li>
                <li>
                  Your consent decision and its timestamp are stored with an append-only audit
                  record so TRIFAIR can enforce and verify your choice.
                </li>
              </ul>
              <p>
                TRIFAIR does not need your precise location, Aadhaar number, bank account number or
                buyer contact details for these portal functions.
              </p>
            </section>

            <section className="card">
              <h2>How product information is shared</h2>
              <p>
                If you accept, your eligible artisan profile may appear publicly with your display
                name, village, craft and story. Each product must also be approved before its title,
                description, images and provenance can appear in the public catalog or a QR
                verification result. The associated NGO and verification status may also be shown.
                Login credentials, private account data, order records and payout records are not
                published as part of the product page.
              </p>
              <p>
                Your NGO can manage its linked artisan and product records, and authorized
                administrators review product submissions. Only consented, active records can be
                publicly listed or identified by a verified QR result.
              </p>
            </section>

            <section className="notice" aria-label="Effect of declining or withdrawing consent">
              <strong>Declining or withdrawing consent</strong>
              <p>
                If you decline or later withdraw, your profile and associated products are removed
                from public catalog results. QR verification will not reveal your identity, and
                administrators cannot approve an associated product while consent is absent,
                declined or withdrawn. You can return here and explicitly accept later if you
                choose.
              </p>
            </section>
          </div>
        </main>
      </div>
    </RequireRole>
  );
}
