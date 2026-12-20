import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

import {
  decideVaultLicence,
  getManagedVaultDesigns,
  getPublicVaultDesigns,
  getVaultLicences,
  registerVaultDesign,
  requestVaultLicence,
} from "@/api";
import type {
  VaultConsentStatus,
  VaultDesign,
  VaultLicence,
  VaultLicencePolicy,
  VaultVisibility,
} from "@/types";

type VaultPage = "register" | "passport" | "licences";
type VaultRole = "admin" | "ngo";

interface DesignForm {
  title: string;
  community: string;
  meaning: string;
  consent_status: VaultConsentStatus;
  licence_policy: VaultLicencePolicy;
  visibility: VaultVisibility;
  file: File | null;
}

const emptyDesignForm: DesignForm = {
  title: "",
  community: "",
  meaning: "",
  consent_status: "pending",
  licence_policy: "NOT_AVAILABLE",
  visibility: "view_only",
  file: null,
};

async function hashFile(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function pageHeader(eyebrow: string, title: string, description: string) {
  return (
    <div className="heading">
      <div>
        <small className="eyebrow">{eyebrow}</small>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
    </div>
  );
}

export function DesignVault({ page, role }: { page: VaultPage; role: VaultRole }) {
  const [designs, setDesigns] = useState<VaultDesign[]>([]);
  const [publicDesigns, setPublicDesigns] = useState<VaultDesign[]>([]);
  const [licences, setLicences] = useState<VaultLicence[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [designForm, setDesignForm] = useState<DesignForm>(emptyDesignForm);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [selectedDesignId, setSelectedDesignId] = useState("");
  const [requester, setRequester] = useState("");
  const [purpose, setPurpose] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [fees, setFees] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [managed, published, requests] = await Promise.all([
        getManagedVaultDesigns(),
        getPublicVaultDesigns(),
        getVaultLicences(),
      ]);
      setDesigns(managed);
      setPublicDesigns(published);
      setLicences(requests);
      return true;
    } catch (loadError) {
      setError(messageOf(loadError, "Design Vault data could not be loaded."));
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const eligibleDesigns = useMemo(
    () =>
      publicDesigns.filter(
        (design) =>
          design.licence_policy !== "NOT_AVAILABLE" &&
          design.visibility !== "view_only",
      ),
    [publicDesigns],
  );
  const selectedEligibleDesignId = eligibleDesigns.some(
    (design) => design.id === selectedDesignId,
  )
    ? selectedDesignId
    : eligibleDesigns[0]?.id ?? "";
  const designTitles = useMemo(
    () => new Map(designs.map((design) => [design.id, design.title])),
    [designs],
  );

  const register = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (role !== "ngo") {
      setError("Only NGO accounts can register designs.");
      return;
    }
    if (!designForm.file) {
      setError("Choose an image file to calculate its SHA-256 fingerprint.");
      return;
    }

    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const fileHash = await hashFile(designForm.file);
      await registerVaultDesign({
        title: designForm.title.trim(),
        community: designForm.community.trim(),
        meaning: designForm.meaning.trim(),
        file_hash: fileHash,
        consent_status: designForm.consent_status,
        licence_policy: designForm.licence_policy,
        visibility: designForm.visibility,
      });
      setDesignForm(emptyDesignForm);
      setFileInputKey((key) => key + 1);
      const refreshed = await load();
      setSuccess(
        refreshed
          ? "Design registered in the backend vault."
          : "Design registered, but the vault list could not be refreshed.",
      );
    } catch (submitError) {
      setError(messageOf(submitError, "Design could not be registered."));
    } finally {
      setBusy(false);
    }
  };

  const request = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await requestVaultLicence({
        design_id: selectedEligibleDesignId,
        requester: requester.trim(),
        purpose: purpose.trim(),
        quantity,
      });
      setRequester("");
      setPurpose("");
      setQuantity(1);
      const refreshed = await load();
      setSuccess(
        refreshed
          ? "Licence request submitted."
          : "Licence request submitted, but the vault list could not be refreshed.",
      );
    } catch (submitError) {
      setError(messageOf(submitError, "Licence request could not be submitted."));
    } finally {
      setBusy(false);
    }
  };

  const decide = async (
    licence: VaultLicence,
    status: "APPROVED" | "DECLINED",
  ) => {
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const fee = Number(fees[licence.id] ?? licence.fee ?? 0);
      await decideVaultLicence(
        licence.id,
        status === "APPROVED" ? { status, fee } : { status },
      );
      const refreshed = await load();
      setSuccess(
        refreshed
          ? `Licence ${status.toLowerCase()}.`
          : `Licence ${status.toLowerCase()}, but the vault list could not be refreshed.`,
      );
    } catch (decisionError) {
      setError(messageOf(decisionError, "Licence decision could not be saved."));
    } finally {
      setBusy(false);
    }
  };

  const alerts = (
    <>
      {error && (
        <div className="notice" role="alert">
          {error}{" "}
          <button className="btn" type="button" disabled={loading} onClick={() => void load()}>
            Retry
          </button>
        </div>
      )}
      {success && <p className="notice" role="status">{success}</p>}
      {loading && <p className="notice" role="status">Loading Design Vault data…</p>}
    </>
  );

  if (page === "register") {
    return (
      <div className="page">
        {pageHeader(
          "COMMUNITY DESIGN VAULT",
          "Register a design",
          "Create a dated record and licensing route, not a legal claim of ownership.",
        )}
        {alerts}
        {role === "ngo" ? (
          <>
            <form className="card form" onSubmit={(event) => void register(event)}>
              <div className="fields">
                <label>
                  Design title
                  <input
                    required
                    maxLength={160}
                    value={designForm.title}
                    onChange={(event) =>
                      setDesignForm((form) => ({ ...form, title: event.target.value }))
                    }
                  />
                </label>
                <label>
                  Community
                  <input
                    required
                    maxLength={160}
                    value={designForm.community}
                    onChange={(event) =>
                      setDesignForm((form) => ({ ...form, community: event.target.value }))
                    }
                  />
                </label>
                <label>
                  Meaning / description
                  <textarea
                    required
                    maxLength={4000}
                    value={designForm.meaning}
                    onChange={(event) =>
                      setDesignForm((form) => ({ ...form, meaning: event.target.value }))
                    }
                  />
                </label>
                <label>
                  Image file
                  <input
                    key={fileInputKey}
                    required
                    type="file"
                    accept="image/*"
                    onChange={(event) =>
                      setDesignForm((form) => ({
                        ...form,
                        file: event.target.files?.[0] ?? null,
                      }))
                    }
                  />
                  <small>SHA-256 is calculated in this browser.</small>
                </label>
                <label>
                  Consent status
                  <select
                    value={designForm.consent_status}
                    onChange={(event) =>
                      setDesignForm((form) => ({
                        ...form,
                        consent_status: event.target.value as VaultConsentStatus,
                      }))
                    }
                  >
                    <option value="pending">Pending</option>
                    <option value="consented">Consented</option>
                    <option value="withdrawn">Withdrawn</option>
                  </select>
                </label>
                <label>
                  Licence policy
                  <select
                    value={designForm.licence_policy}
                    onChange={(event) =>
                      setDesignForm((form) => ({
                        ...form,
                        licence_policy: event.target.value as VaultLicencePolicy,
                      }))
                    }
                  >
                    <option value="NOT_AVAILABLE">Not available</option>
                    <option value="NON_COMMERCIAL">Non-commercial</option>
                    <option value="COMMERCIAL">Commercial</option>
                  </select>
                </label>
                <label>
                  Visibility
                  <select
                    value={designForm.visibility}
                    onChange={(event) =>
                      setDesignForm((form) => ({
                        ...form,
                        visibility: event.target.value as VaultVisibility,
                      }))
                    }
                  >
                    <option value="view_only">View only</option>
                    <option value="public">Public</option>
                    <option value="private">Private</option>
                  </select>
                </label>
              </div>
              <p className="notice">
                Only consented records can be public. The API stores design metadata
                and the file hash, not the image itself. Hashing does not prove authorship.
              </p>
              <button className="btn primary" type="submit" disabled={busy || loading}>
                {busy ? "Registering…" : "Register design"}
              </button>
            </form>

            <section aria-labelledby="registered-vault-designs">
              <h2 id="registered-vault-designs">Your registered designs</h2>
              {designs.length === 0 && !loading ? (
                <p className="notice">No designs are registered to this NGO yet.</p>
              ) : (
                <div className="licences">
                  {designs.map((design) => (
                    <article className="card" key={design.id}>
                      <small>{design.id} · {design.consent_status.toUpperCase()}</small>
                      <h2>{design.title}</h2>
                      <p>{design.community}</p>
                      <p>{design.meaning}</p>
                      <dl>
                        <dt>Registered</dt><dd>{design.registered_on}</dd>
                        <dt>SHA-256</dt><dd className="hash">{design.file_hash}</dd>
                        <dt>Licence policy</dt><dd>{design.licence_policy}</dd>
                        <dt>Visibility</dt><dd>{design.visibility}</dd>
                      </dl>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </>
        ) : (
          <p className="notice">Design registration is restricted to authorized NGO accounts.</p>
        )}
      </div>
    );
  }

  if (page === "passport") {
    return (
      <div className="page">
        {pageHeader(
          "COMMUNITY DESIGN VAULT",
          "Public Design Passports",
          "Public view filters out designs without consent or with private visibility.",
        )}
        {alerts}
        {publicDesigns.length === 0 && !loading ? (
          <p className="notice">No consented public design passports are available.</p>
        ) : (
          <div className="passports">
            {publicDesigns.map((design) => (
              <article className="card" key={design.id}>
                <small>{design.id} · {design.consent_status.toUpperCase()}</small>
                <h2>{design.title}</h2>
                <p>{design.community}</p>
                <p>{design.meaning}</p>
                <dl>
                  <dt>Registered</dt><dd>{design.registered_on}</dd>
                  <dt>{design.hash_algorithm}</dt><dd className="hash">{design.file_hash}</dd>
                  <dt>Licence policy</dt><dd>{design.licence_policy}</dd>
                  <dt>Terms</dt><dd>{design.licence_terms}</dd>
                </dl>
                <p className="notice">{design.note}</p>
              </article>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="page">
      {pageHeader(
        "COMMUNITY DESIGN VAULT",
        "Licence desk",
        "Requests are reviewed by the design-owning NGO or an administrator.",
      )}
      {alerts}
      <form className="card form" onSubmit={(event) => void request(event)}>
        <h2>Request a licence</h2>
        {eligibleDesigns.length === 0 ? (
          <p className="notice">No public designs are currently available for licensing.</p>
        ) : (
          <div className="fields">
            <label>
              Design
              <select
                required
                value={selectedEligibleDesignId}
                onChange={(event) => setSelectedDesignId(event.target.value)}
              >
                {eligibleDesigns.map((design) => (
                  <option value={design.id} key={design.id}>{design.title}</option>
                ))}
              </select>
            </label>
            <label>
              Requester
              <input
                required
                maxLength={120}
                value={requester}
                onChange={(event) => setRequester(event.target.value)}
              />
            </label>
            <label>
              Purpose
              <textarea
                required
                minLength={3}
                maxLength={2000}
                value={purpose}
                onChange={(event) => setPurpose(event.target.value)}
              />
            </label>
            <label>
              Quantity
              <input
                type="number"
                required
                min={1}
                max={1_000_000}
                value={quantity}
                onChange={(event) => setQuantity(Number(event.target.value))}
              />
            </label>
          </div>
        )}
        <button
          className="btn primary"
          type="submit"
          disabled={busy || loading || eligibleDesigns.length === 0}
        >
          {busy ? "Submitting…" : "Submit request"}
        </button>
      </form>

      <section aria-labelledby="licence-requests">
        <h2 id="licence-requests">Licence requests</h2>
        {licences.length === 0 && !loading ? (
          <p className="notice">No licence requests are available.</p>
        ) : (
          <div className="licences">
            {licences.map((licence) => (
              <article className="card" key={licence.id}>
                <small>{licence.id} · {licence.status}</small>
                <h2>{designTitles.get(licence.design_id) ?? licence.design_id}</h2>
                <p>{licence.requester} · quantity {licence.quantity}</p>
                <p>{licence.purpose}</p>
                {licence.status === "REQUESTED" ? (
                  <>
                    <label>
                      Fee (₹)
                      <input
                        type="number"
                        min={0}
                        max={10_000_000}
                        value={fees[licence.id] ?? ""}
                        onChange={(event) =>
                          setFees((current) => ({
                            ...current,
                            [licence.id]: event.target.value,
                          }))
                        }
                      />
                    </label>
                    <button
                      className="btn primary"
                      type="button"
                      disabled={busy || loading}
                      onClick={() => void decide(licence, "APPROVED")}
                    >
                      Approve
                    </button>
                    <button
                      className="btn"
                      type="button"
                      disabled={busy || loading}
                      onClick={() => void decide(licence, "DECLINED")}
                    >
                      Decline
                    </button>
                  </>
                ) : (
                  <p className={licence.status === "APPROVED" ? "green" : "red"}>
                    {licence.status === "APPROVED"
                      ? licence.fee && licence.fee > 0
                        ? `Approved. Royalty fee: ₹${licence.fee.toLocaleString("en-IN")}`
                        : "Approved. No royalty fee is due."
                      : "Declined"}
                  </p>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
