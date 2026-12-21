import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

import {
  approveAdminTarget,
  archiveAdminArtisanRecords,
  ForbiddenApiError,
  getAdminArtisanRemovalPreview,
  getAdminAudit,
  getAdminOverview,
  getAdminQueue,
  getAdminScanAlerts,
  getArtisans,
  getCrafts,
  formatPrice,
  linkAdminArtisanAccount,
  provisionAdminNgoAccount,
  reconcileAdminProductArtisan,
  revokeAdminTarget,
  verifyAdminAudit,
} from "@/api";
import { CraftQrTag } from "@/components/shop/CraftQrTag";
import { RequireRole } from "@/lib/RequireRole";
import type {
  AdminAuditRow,
  AdminArtisanRemovalPreview,
  AdminOverview,
  AdminProductRecord,
  AdminQueue,
  Artisan,
  Craft,
  ScanAlert,
} from "@/types";
import { PortalFeedback, PortalLayout, PortalPageHeader, PortalStats } from "./PortalLayout";

type AdminPage = "overview" | "artisans" | "ngos" | "products" | "audit";
type AdminPath =
  "/admin/dashboard" | "/admin/artisans" | "/admin/ngos" | "/admin/products" | "/admin/audit";

const activePaths: Record<AdminPage, AdminPath> = {
  overview: "/admin/dashboard",
  artisans: "/admin/artisans",
  ngos: "/admin/ngos",
  products: "/admin/products",
  audit: "/admin/audit",
};

const emptyChecklist = {
  craft_claim: false,
  evidence: false,
  price: false,
  consent: false,
};

function messageOf(error: unknown): string {
  if (error instanceof ForbiddenApiError) return "Admin access is required.";
  return error instanceof Error ? error.message : "Admin data could not be loaded.";
}

function Status({ value }: { value: string }) {
  const labels: Record<string, string> = {
    ACTIVE: "Active",
    ARCHIVED: "Archived",
    DISABLED: "Disabled",
    PENDING: "Pending",
    VERIFIED: "Approved",
    REJECTED: "Rejected",
    REVOKED: "Rejected / revoked",
    SUSPENDED: "Suspended",
  };
  return (
    <span className="portal-status" data-status={value}>
      {labels[value] ?? value.replaceAll("_", " ")}
    </span>
  );
}

function formatAdminPrice(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value)
    ? formatPrice(value, "en")
    : "Not available";
}

function formatLabourInputs(product: AdminProductRecord): string {
  if (
    typeof product.hours !== "number" ||
    !Number.isFinite(product.hours) ||
    typeof product.rate !== "number" ||
    !Number.isFinite(product.rate)
  ) {
    return "Not available";
  }
  return `${product.hours} hours × ${formatAdminPrice(product.rate)} per hour`;
}

function AdminPortalContent({ page }: { page: AdminPage }) {
  const [queue, setQueue] = useState<AdminQueue | null>(null);
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [audit, setAudit] = useState<AdminAuditRow[]>([]);
  const [auditVerified, setAuditVerified] = useState<{
    ok: boolean;
    first_bad_id: number | null;
  } | null>(null);
  const [alerts, setAlerts] = useState<ScanAlert[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [crafts, setCrafts] = useState<Craft[]>([]);
  const [artisans, setArtisans] = useState<Artisan[]>([]);
  const [selectedQr, setSelectedQr] = useState<string | null>(null);
  const [reviewProductId, setReviewProductId] = useState<string | null>(null);
  const [checklist, setChecklist] = useState(emptyChecklist);
  const [priceReason, setPriceReason] = useState("");
  const [removalPreview, setRemovalPreview] = useState<AdminArtisanRemovalPreview | null>(null);
  const [removalPhrase, setRemovalPhrase] = useState("");
  const [removalReason, setRemovalReason] = useState("");
  const [removalReviewed, setRemovalReviewed] = useState(false);
  const [ngoAccountFormId, setNgoAccountFormId] = useState<string | null>(null);
  const [ngoAccountUsername, setNgoAccountUsername] = useState("");
  const [ngoTemporaryPassword, setNgoTemporaryPassword] = useState("");
  const [ngoTemporaryPasswordConfirmation, setNgoTemporaryPasswordConfirmation] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (page === "overview") {
        const [nextOverview, recentAudit] = await Promise.all([
          getAdminOverview(),
          getAdminAudit(8, 0),
        ]);
        setOverview(nextOverview);
        setAudit(recentAudit);
      } else if (page === "artisans" || page === "ngos") {
        setQueue(await getAdminQueue());
      } else if (page === "products") {
        setRemovalPreview(null);
        setRemovalReviewed(false);
        const [nextQueue, nextCrafts, nextArtisans, nextRemovalPreview] = await Promise.all([
          getAdminQueue(),
          getCrafts(),
          getArtisans(),
          getAdminArtisanRemovalPreview(),
        ]);
        setQueue(nextQueue);
        setCrafts(nextCrafts);
        setArtisans(nextArtisans);
        setRemovalPreview(nextRemovalPreview);
      } else {
        const [recentAudit, verification, scanAlerts] = await Promise.all([
          getAdminAudit(100, 0),
          verifyAdminAudit(),
          getAdminScanAlerts(1),
        ]);
        setAudit(recentAudit);
        setAuditVerified(verification);
        setAlerts(scanAlerts);
      }
      return true;
    } catch (loadError) {
      setError(messageOf(loadError));
      return false;
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    void load();
  }, [load]);

  const runAction = async (action: () => Promise<unknown>, message: string): Promise<boolean> => {
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await action();
      const refreshed = await load();
      setSuccess(
        refreshed
          ? message
          : `${message} The change was saved, but this page could not be refreshed.`,
      );
      return true;
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "The requested action failed.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const provisionNgoAccount = async (event: FormEvent<HTMLFormElement>, ngoId: string) => {
    event.preventDefault();
    if (ngoTemporaryPassword !== ngoTemporaryPasswordConfirmation) {
      setError("Temporary passwords do not match.");
      setSuccess(null);
      return;
    }

    const succeeded = await runAction(
      () =>
        provisionAdminNgoAccount(ngoId, {
          username: ngoAccountUsername,
          temporary_password: ngoTemporaryPassword,
        }),
      "NGO login account created. Share the temporary password through a secure channel; TRIFAIR does not email it.",
    );
    if (succeeded) {
      setNgoAccountFormId(null);
      setNgoAccountUsername("");
      setNgoTemporaryPassword("");
      setNgoTemporaryPasswordConfirmation("");
    }
  };

  const openNgoAccountForm = (ngoId: string) => {
    setError(null);
    setSuccess(null);
    setNgoAccountFormId(ngoId);
    setNgoAccountUsername("");
    setNgoTemporaryPassword("");
    setNgoTemporaryPasswordConfirmation("");
  };

  const approveArtisanAccount = (id: string) => {
    if (
      !window.confirm(
        "Approve this Artisan account? This grants the account access to its linked profile.",
      )
    )
      return;
    void runAction(
      () => approveAdminTarget(id, { type: "artisan_account" }),
      "Artisan account approved.",
    );
  };

  const reconcileArtisanLink = (account: AdminQueue["artisan_accounts"][number]) => {
    const artisanId = window.prompt(
      "Enter the exact Artisan profile ID after verifying the Artisan's identity out of band.",
    );
    if (!artisanId?.trim()) return;
    const reason = window.prompt("Record how the Artisan confirmed this profile (at least 10 characters).");
    if (!reason?.trim() || reason.trim().length < 10) return;
    if (
      !window.confirm(
        `Confirm that you verified profile ${artisanId.trim()} directly with this Artisan? This changes the account link only; it does not change consent.`,
      )
    ) {
      return;
    }
    void runAction(
      () =>
        linkAdminArtisanAccount(account.id, {
          artisan_id: artisanId.trim(),
          expected_artisan_id: account.artisan_id,
          artisan_confirmed: true,
          reason: reason.trim(),
        }),
      "Artisan profile link reconciled. Existing consent was not changed.",
    );
  };

  const reconcileProductArtisan = (product: AdminProductRecord) => {
    const artisanId = window.prompt(
      "Enter the exact active Artisan profile ID. First verify the original NGO submission and confirm the Artisan's identity and active NGO management grant.",
    );
    if (!artisanId?.trim()) return;
    const reason = window.prompt(
      "Record the evidence used to verify this correction (at least 20 characters).",
    );
    if (!reason?.trim() || reason.trim().length < 20) return;
    if (
      !window.confirm(
        `Correct ${product.id} from ${product.artisan_id ?? "no Artisan profile"} to ${artisanId.trim()}? This does not change consent or approve the product.`,
      )
    ) {
      return;
    }
    void runAction(
      () =>
        reconcileAdminProductArtisan(product.id, {
          expected_artisan_id: product.artisan_id ?? "",
          artisan_id: artisanId.trim(),
          original_submission_verified: true,
          artisan_identity_verified: true,
          reason: reason.trim(),
        }),
      "Product Artisan link corrected. Consent and approval status were not changed.",
    );
  };

  const submitArtisanRemoval = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (
      !removalPreview?.can_archive ||
      !removalReviewed ||
      removalPhrase !== removalPreview.confirmation_phrase ||
      removalReason.trim().length < 20
    ) {
      return;
    }
    void runAction(
      () =>
        archiveAdminArtisanRecords({
          artisan_ids: removalPreview.artisan_ids,
          account_ids: removalPreview.accounts.map((account) => account.id),
          product_ids: removalPreview.products.map((product) => product.id),
          preview_fingerprint: removalPreview.preview_fingerprint,
          confirmation_phrase: removalPhrase,
          reason: removalReason.trim(),
        }),
      "The verified Artisan accounts and records were archived; historical records were preserved.",
    );
  };

  const approveNgo = (id: string) => {
    if (!window.confirm("Approve this NGO account?")) return;
    void runAction(() => approveAdminTarget(id, { type: "ngo" }), "NGO approved.");
  };

  const decline = (id: string, type: "artisan_account" | "product" | "ngo") => {
    const reason = window.prompt("Enter a reason (at least 5 characters).");
    if (!reason?.trim() || reason.trim().length < 5) return;
    const targetName =
      type === "artisan_account"
        ? "Artisan account request"
        : type === "product"
          ? "Product verification"
          : "NGO account";
    if (
      !window.confirm(`Decline this ${targetName.toLowerCase()}? This action cannot be undone.`)
    ) {
      return;
    }
    void runAction(
      () => revokeAdminTarget(id, { type, reason: reason.trim() }),
      `${targetName} declined.`,
    );
  };

  const revoke = (id: string, type: "product" | "ngo") => {
    const reason = window.prompt("Enter a revocation reason (at least 5 characters).");
    if (!reason?.trim() || reason.trim().length < 5) return;
    if (
      !window.confirm(`Revoke this ${type === "product" ? "product verification" : "NGO account"}?`)
    )
      return;
    void runAction(
      () => revokeAdminTarget(id, { type, reason: reason.trim() }),
      `${type === "product" ? "Product verification" : "NGO account"} revoked.`,
    );
  };

  const products = useMemo(
    () =>
      queue
        ? Array.from(
            new Map(
              [...queue.products_all, ...queue.products].map(
                (product) => [product.id, product] as const,
              ),
            ).values(),
          )
        : [],
    [queue],
  );

  const approveProduct = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const product = products.find((item) => item.id === reviewProductId);
    if (!product || !Object.values(checklist).every(Boolean)) return;
    if (product.price_review === "PENDING" && priceReason.trim().length < 10) return;
    if (!window.confirm("Approve this product based on the completed review checklist?")) return;

    void runAction(
      () =>
        approveAdminTarget(product.id, {
          type: "product",
          checklist,
          ...(product.price_review === "PENDING" ? { reason: priceReason.trim() } : {}),
        }),
      "Product verified.",
    ).then((succeeded) => {
      if (!succeeded) return;
      setReviewProductId(null);
      setChecklist(emptyChecklist);
      setPriceReason("");
    });
  };

  const pageTitles: Record<AdminPage, { title: string; description: string }> = {
    overview: {
      title: "Platform overview",
      description: "Current platform totals and recent administrative activity.",
    },
    artisans: {
      title: "Artisan management",
      description: "Review account requests and safely verify claims against existing profiles.",
    },
    ngos: {
      title: "NGO management",
      description: "Review NGO account statuses and supported access decisions.",
    },
    products: {
      title: "Product verification",
      description: "Review consent, evidence, pricing, craft claims, and QR verification records.",
    },
    audit: {
      title: "Audit & security",
      description: "Monitor administrative decisions, audit-chain integrity, and QR scan alerts.",
    },
  };

  return (
    <>
      <PortalPageHeader
        title={pageTitles[page].title}
        description={pageTitles[page].description}
        action={
          <button
            className="btn"
            disabled={loading || busy}
            onClick={() => void load()}
            type="button"
          >
            Refresh data
          </button>
        }
      />
      <PortalFeedback error={error} loading={loading} onRetry={() => void load()} />
      {success && (
        <p className="notice" role="status">
          {success}
        </p>
      )}

      {page === "overview" && overview && (
        <>
          <PortalStats
            items={[
              {
                label: "Artisans",
                value: overview.artisans.total,
                detail: `${overview.artisans.active ?? 0} active`,
              },
              {
                label: "NGOs",
                value: overview.ngos.total,
                detail: `${overview.ngos.pending ?? 0} awaiting approval`,
              },
              {
                label: "Products",
                value: overview.products.total,
                detail: `${overview.products.pending ?? 0} awaiting review`,
              },
              {
                label: "Artisan accounts",
                value: overview.artisan_accounts.total,
                detail: `${overview.artisan_accounts.pending ?? 0} awaiting approval`,
              },
            ]}
          />
          <section aria-labelledby="admin-pending-title">
            <h2 id="admin-pending-title">Pending approvals</h2>
            <div className="card">
              <p>
                <a href="/admin/artisans">
                  Artisan account requests ({overview.artisan_accounts.pending ?? 0})
                </a>
              </p>
              <p>
                <a href="/admin/ngos">
                  NGO accounts awaiting review ({overview.ngos.pending ?? 0})
                </a>
              </p>
              <p>
                <a href="/admin/products">
                  Products awaiting review ({overview.products.pending ?? 0})
                </a>
              </p>
            </div>
          </section>
          <section aria-labelledby="admin-activity-title">
            <h2 id="admin-activity-title">Recent activity</h2>
            <AuditTable rows={audit} emptyMessage="No audit records are available." limit={8} />
          </section>
        </>
      )}

      {page === "artisans" && queue && (
        <section aria-labelledby="admin-artisans-title">
          <h2 id="admin-artisans-title">Artisan account requests</h2>
          {queue.artisan_accounts.length === 0 ? (
            <p className="notice">No Artisan account records are available.</p>
          ) : (
            <div className="card">
              <table>
                <thead>
                  <tr>
                    <th>Username</th>
                    <th>Artisan profile</th>
                    <th>Craft and affiliation</th>
                    <th>Profile status</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {queue.artisan_accounts.map((account) => (
                    <tr key={account.id}>
                      <td>{account.username}</td>
                      <td>
                        {account.display_name
                          ? `${account.display_name} (${account.profile_type ?? "profile"})`
                          : "No linked profile"}
                        {account.artisan_id && (
                          <small>Profile ID: {account.artisan_id}</small>
                        )}
                        {account.village && (
                          <small>Village: {account.village}</small>
                        )}
                      </td>
                      <td>
                        {account.craft_name || account.craft_id || "Craft not available"}
                        {account.ngo_name && (
                          <small>NGO: {account.ngo_name}</small>
                        )}
                      </td>
                      <td>
                        <Status value={account.profile_status ?? "UNKNOWN"} />
                        <small>Consent: {account.consent_status ?? "not recorded"}</small>
                        {account.consent_updated_at && (
                          <small>Decision recorded: {account.consent_updated_at}</small>
                        )}
                      </td>
                      <td>
                        <Status value={account.status} />
                      </td>
                      <td>
                        {account.status === "PENDING" ? (
                          <>
                            <button
                              className="btn primary"
                              disabled={busy || !account.artisan_id}
                              onClick={() => approveArtisanAccount(account.id)}
                              type="button"
                            >
                              Approve
                            </button>
                            <button
                              className="btn danger"
                              disabled={busy}
                              onClick={() => decline(account.id, "artisan_account")}
                              type="button"
                            >
                              Reject
                            </button>
                            <button
                              className="btn"
                              disabled={busy}
                              onClick={() => reconcileArtisanLink(account)}
                              type="button"
                            >
                              Reconcile profile link
                            </button>
                          </>
                        ) : (
                          <button
                            className="btn"
                            disabled={busy}
                            onClick={() => reconcileArtisanLink(account)}
                            type="button"
                          >
                            Reconcile profile link
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="notice">
            Verify the exact profile ID with the Artisan and its NGO before approval or link
            reconciliation. Link reconciliation is audited and never changes the profile's
            existing consent decision. Account approval does not grant consent for public display.
          </p>
        </section>
      )}

      {page === "ngos" && queue && (
        <section aria-labelledby="admin-ngos-title">
          <h2 id="admin-ngos-title">NGO accounts</h2>
          {queue.ngo_accounts.length === 0 ? (
            <p className="notice">No NGO accounts are recorded.</p>
          ) : (
            <div className="card">
              <table>
                <thead>
                  <tr>
                    <th>NGO</th>
                    <th>Region</th>
                    <th>Status</th>
                    <th>Login account</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {queue.ngo_accounts.map((ngo) => (
                    <tr key={ngo.id}>
                      <td>{ngo.name}</td>
                      <td>{ngo.region}</td>
                      <td>
                        <Status value={ngo.status} />
                      </td>
                      <td>
                        {ngo.login_account ? (
                          <span>
                            {ngo.login_account.username} ({ngo.login_account.role})
                          </span>
                        ) : ngo.status === "ACTIVE" ? (
                          <div className="space-y-3">
                            <button
                              className="btn"
                              disabled={busy}
                              onClick={() => openNgoAccountForm(ngo.id)}
                              type="button"
                            >
                              Create login account
                            </button>
                            {ngoAccountFormId === ngo.id && (
                              <form
                                className="min-w-64 space-y-3"
                                onSubmit={(event) => void provisionNgoAccount(event, ngo.id)}
                              >
                                <div className="space-y-1">
                                  <label
                                    htmlFor={`ngo-login-username-${ngo.id}`}
                                    className="text-sm font-semibold"
                                  >
                                    Username
                                  </label>
                                  <input
                                    id={`ngo-login-username-${ngo.id}`}
                                    type="text"
                                    autoComplete="username"
                                    minLength={3}
                                    maxLength={60}
                                    pattern="[A-Za-z0-9._-]+"
                                    required
                                    value={ngoAccountUsername}
                                    onChange={(event) => setNgoAccountUsername(event.target.value)}
                                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-foreground"
                                  />
                                </div>
                                <div className="space-y-1">
                                  <label
                                    htmlFor={`ngo-login-temporary-password-${ngo.id}`}
                                    className="text-sm font-semibold"
                                  >
                                    Temporary password
                                  </label>
                                  <input
                                    id={`ngo-login-temporary-password-${ngo.id}`}
                                    type="password"
                                    autoComplete="off"
                                    minLength={12}
                                    maxLength={200}
                                    required
                                    value={ngoTemporaryPassword}
                                    onChange={(event) =>
                                      setNgoTemporaryPassword(event.target.value)
                                    }
                                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-foreground"
                                  />
                                </div>
                                <div className="space-y-1">
                                  <label
                                    htmlFor={`ngo-login-confirm-password-${ngo.id}`}
                                    className="text-sm font-semibold"
                                  >
                                    Confirm temporary password
                                  </label>
                                  <input
                                    id={`ngo-login-confirm-password-${ngo.id}`}
                                    type="password"
                                    autoComplete="off"
                                    minLength={12}
                                    maxLength={200}
                                    required
                                    value={ngoTemporaryPasswordConfirmation}
                                    onChange={(event) =>
                                      setNgoTemporaryPasswordConfirmation(event.target.value)
                                    }
                                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-foreground"
                                  />
                                </div>
                                <p className="text-xs text-muted-foreground">
                                  The NGO must change this password at first sign-in. It will not be
                                  emailed.
                                </p>
                                <div className="flex flex-wrap gap-2">
                                  <button className="btn primary" disabled={busy} type="submit">
                                    Create account
                                  </button>
                                  <button
                                    className="btn"
                                    disabled={busy}
                                    onClick={() => setNgoAccountFormId(null)}
                                    type="button"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </form>
                            )}
                          </div>
                        ) : (
                          "Available after NGO approval"
                        )}
                      </td>
                      <td>
                        {ngo.status === "PENDING" && (
                          <>
                            <button
                              className="btn primary"
                              disabled={busy}
                              onClick={() => approveNgo(ngo.id)}
                              type="button"
                            >
                              Approve
                            </button>
                            <button
                              className="btn danger"
                              disabled={busy}
                              onClick={() => decline(ngo.id, "ngo")}
                              type="button"
                            >
                              Reject
                            </button>
                          </>
                        )}
                        {ngo.status === "ACTIVE" && (
                          <button
                            className="btn danger"
                            disabled={busy}
                            onClick={() => revoke(ngo.id, "ngo")}
                            type="button"
                          >
                            Revoke
                          </button>
                        )}
                        {ngo.status !== "PENDING" &&
                          ngo.status !== "ACTIVE" &&
                          "No available action"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {page === "products" && queue && (
        <section aria-labelledby="admin-products-title">
          <h2 id="admin-products-title">Products under review and verified products</h2>
          <section className="card form" aria-labelledby="artisan-removal-title">
            <h3 id="artisan-removal-title">Restricted Artisan archival preview</h3>
            <p>
              This Admin-only operation archives only the exact profiles and associated products
              shown below. It disables linked accounts, invalidates QR codes, and never hard
              deletes history or transfers product ownership.
            </p>
            {!removalPreview ? (
              <p className="notice" role="status">Loading verified removal preview…</p>
            ) : (
              <>
                <h4>Artisan profiles and verified account links</h4>
                <ul>
                  {removalPreview.profiles.map((profile) => (
                    <li key={profile.id}>
                      <strong>{profile.display_name}</strong> · Profile {profile.id} ·{" "}
                      {profile.status} · consent {profile.consent_status}
                      {profile.consent_updated_at && (
                        <> recorded {profile.consent_updated_at}</>
                      )}
                      {profile.linked_accounts.length > 0 ? (
                        <ul>
                          {profile.linked_accounts.map((account) => (
                            <li key={account.id}>
                              Login account {account.id} ({account.username}, {account.role}) ·{" "}
                              {account.account_status}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p>
                          No login account is linked by profile ID. No account will be inferred or
                          disabled for this profile.
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
                <h4>Products and QR tokens</h4>
                <ul>
                  {removalPreview.products.map((product) => (
                    <li key={product.id}>
                      {product.title} · Product {product.id} · Artisan {product.artisan_id} ·{" "}
                      {product.status} · owner NGO {product.owner_ngo_id ?? "none"} · active QR{" "}
                      {product.qr_active ? "yes" : "no"}
                    </li>
                  ))}
                </ul>
                <h4>Records that will be retained</h4>
                <ul>
                  <li>
                    Orders: {removalPreview.related_records.orders.length}
                    {removalPreview.related_records.orders.map((order) => (
                      <span key={order.id}>
                        {" "}· {order.id} ({order.status}, payment {order.payment_status}, total{" "}
                        {formatAdminPrice(order.total)})
                      </span>
                    ))}
                  </li>
                  <li>
                    Payout records: {removalPreview.related_records.payouts.length}
                    {removalPreview.related_records.payouts.map((payout) => (
                      <span key={payout.id}>
                        {" "}· {payout.id} ({payout.kind}, {payout.status},{" "}
                        {formatAdminPrice(payout.amount)})
                      </span>
                    ))}
                  </li>
                  <li>
                    Payment events: {removalPreview.related_records.payment_events.length}
                    {removalPreview.related_records.payment_events.map((payment, index) => (
                      <span key={`${payment.order_id}-${payment.processed_at}-${index}`}>
                        {" "}· {payment.order_id} ({payment.status})
                      </span>
                    ))}
                  </li>
                  <li>
                    Existing QR scan records:{" "}
                    {removalPreview.related_records.scan_logs.reduce(
                      (sum, scan) => sum + scan.count,
                      0,
                    )}
                  </li>
                  <li>
                    NGO relationships:{" "}
                    {removalPreview.related_records.ngo_relationships.length} (active grants will
                    be revoked; history retained)
                    {removalPreview.related_records.ngo_relationships.map((relationship) => (
                      <span key={`${relationship.artisan_id}-${relationship.ngo_id}`}>
                        {" "}· {relationship.artisan_id} → {relationship.ngo_id} (
                        {relationship.status})
                      </span>
                    ))}
                  </li>
                </ul>
                <p>{removalPreview.related_records.disputes.note}</p>
                <p>{removalPreview.related_records.hard_deletion}</p>
                <p>
                  Audit chain: {removalPreview.audit_chain.ok ? "valid" : "INVALID"} · head row{" "}
                  {removalPreview.audit_head_id ?? "none"}
                </p>
                {removalPreview.blockers.length > 0 && (
                  <ul className="notice" role="alert">
                    {removalPreview.blockers.map((blocker) => (
                      <li key={blocker}>{blocker}</li>
                    ))}
                  </ul>
                )}
                {removalPreview.can_archive && (
                  <form className="form" onSubmit={submitArtisanRemoval}>
                    <label className="check-row">
                      <input
                        checked={removalReviewed}
                        onChange={(event) => setRemovalReviewed(event.target.checked)}
                        type="checkbox"
                      />
                      I reviewed the exact profile, account, product, and retained-record list above.
                    </label>
                    <label>
                      Type the exact confirmation phrase
                      <code>{removalPreview.confirmation_phrase}</code>
                      <input
                        autoComplete="off"
                        value={removalPhrase}
                        onChange={(event) => setRemovalPhrase(event.target.value)}
                      />
                    </label>
                    <label>
                      Administrative reason
                      <textarea
                        minLength={20}
                        maxLength={1000}
                        required
                        value={removalReason}
                        onChange={(event) => setRemovalReason(event.target.value)}
                      />
                    </label>
                    <button
                      className="btn danger"
                      disabled={
                        busy ||
                        !removalReviewed ||
                        removalPhrase !== removalPreview.confirmation_phrase ||
                        removalReason.trim().length < 20
                      }
                      type="submit"
                    >
                      Archive reviewed records
                    </button>
                  </form>
                )}
              </>
            )}
          </section>
          {products.length === 0 ? (
            <p className="notice">No products are available for review.</p>
          ) : (
            <div className="card">
              <table>
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>Artisan / craft</th>
                    <th>Status</th>
                    <th>Price review</th>
                    <th>Actions</th>
                    <th>QR</th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((product) => {
                    const artisan = artisans.find((item) => item.id === product.artisan_id);
                    const craft = crafts.find((item) => item.id === product.craft_id);
                    const productTitle = product.title?.trim() || "Untitled product";
                    const image =
                      typeof product.images?.[0] === "string" && product.images[0].trim()
                        ? product.images[0]
                        : null;
                    const priceComponents = product.price?.components;
                    return (
                      <tr key={product.id}>
                        <td>
                          {productTitle}
                          <small>{product.id}</small>
                          <details className="admin-product-review-details">
                            <summary>Product details and pricing</summary>
                            <div className="admin-product-review-content">
                              {image ? (
                                <img
                                  alt={productTitle}
                                  className="admin-product-review-image"
                                  src={image}
                                />
                              ) : (
                                <p>No product image provided.</p>
                              )}
                              <p>{product.description || "No product description provided."}</p>
                              <dl>
                                <div>
                                  <dt>Materials</dt>
                                  <dd>{formatAdminPrice(priceComponents?.materials)}</dd>
                                </div>
                                <div>
                                  <dt>Labour inputs</dt>
                                  <dd>{formatLabourInputs(product)}</dd>
                                </div>
                                <div>
                                  <dt>Labour</dt>
                                  <dd>{formatAdminPrice(priceComponents?.labour)}</dd>
                                </div>
                                <div>
                                  <dt>NGO and other costs</dt>
                                  <dd>{formatAdminPrice(priceComponents?.ngo)}</dd>
                                </div>
                                <div>
                                  <dt>Transportation</dt>
                                  <dd>{formatAdminPrice(priceComponents?.shipping)}</dd>
                                </div>
                                <div>
                                  <dt>Platform fee</dt>
                                  <dd>{formatAdminPrice(priceComponents?.fee)}</dd>
                                </div>
                                <div>
                                  <dt>Calculated fair price</dt>
                                  <dd>{formatAdminPrice(product.price?.total)}</dd>
                                </div>
                                {typeof product.listed_price === "number" && (
                                  <div>
                                    <dt>Requested listed price</dt>
                                    <dd>{formatAdminPrice(product.listed_price)}</dd>
                                  </div>
                                )}
                              </dl>
                            </div>
                          </details>
                        </td>
                        <td>
                          {artisan?.display_name || product.artisan_id || "Not available"}
                          <small>{craft?.name || product.craft_id || "Craft not available"}</small>
                        </td>
                        <td>
                          <Status value={product.status} />
                        </td>
                        <td>{product.price_review ?? "Not available"}</td>
                        <td>
                          {product.status === "PENDING" && (
                            <>
                              <button
                                className="btn primary"
                                disabled={busy}
                                onClick={() => {
                                  setReviewProductId(product.id);
                                  setChecklist(emptyChecklist);
                                  setPriceReason("");
                                }}
                                type="button"
                              >
                                Review &amp; approve
                              </button>
                              <button
                                className="btn danger"
                                disabled={busy}
                                onClick={() => decline(product.id, "product")}
                                type="button"
                              >
                                Reject
                              </button>
                              <button
                                className="btn"
                                disabled={busy}
                                onClick={() => reconcileProductArtisan(product)}
                                type="button"
                              >
                                Correct Artisan link
                              </button>
                            </>
                          )}
                          {product.status === "VERIFIED" && (
                            <button
                              className="btn danger"
                              disabled={busy}
                              onClick={() => revoke(product.id, "product")}
                              type="button"
                            >
                              Revoke verification
                            </button>
                          )}
                          {product.status === "REVOKED" && "No available action"}
                        </td>
                        <td>
                          <button
                            className="btn"
                            disabled={!product.qr_token || product.status === "REVOKED"}
                            onClick={() =>
                              setSelectedQr(selectedQr === product.id ? null : product.id)
                            }
                            type="button"
                          >
                            {selectedQr === product.id ? "Close tag" : "View QR tag"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {reviewProductId &&
                (() => {
                  const product = products.find((item) => item.id === reviewProductId);
                  if (!product) return null;
                  return (
                    <form className="card form" onSubmit={approveProduct}>
                      <h3>Review {product.title || "Untitled product"}</h3>
                      <p className="notice">
                        Confirm each item only after reviewing the supporting record. The product
                        remains pending until every item is confirmed.
                      </p>
                      <div className="checks">
                        {(
                          [
                            ["craft_claim", "Craft claim checked"],
                            ["evidence", "Product evidence checked"],
                            ["price", "Price checked"],
                            ["consent", "Required consent confirmed"],
                          ] as const
                        ).map(([key, label]) => (
                          <label key={key}>
                            <input
                              checked={checklist[key]}
                              onChange={(event) =>
                                setChecklist((current) => ({
                                  ...current,
                                  [key]: event.target.checked,
                                }))
                              }
                              type="checkbox"
                            />
                            {label}
                          </label>
                        ))}
                      </div>
                      {product.price_review === "PENDING" && (
                        <label>
                          Price override reason (at least 10 characters)
                          <textarea
                            value={priceReason}
                            onChange={(event) => setPriceReason(event.target.value)}
                          />
                        </label>
                      )}
                      <button
                        className="btn primary"
                        type="submit"
                        disabled={
                          busy ||
                          !Object.values(checklist).every(Boolean) ||
                          (product.price_review === "PENDING" && priceReason.trim().length < 10)
                        }
                      >
                        Approve verification
                      </button>
                      <button
                        className="btn"
                        type="button"
                        disabled={busy}
                        onClick={() => setReviewProductId(null)}
                      >
                        Cancel
                      </button>
                    </form>
                  );
                })()}
            </div>
          )}
          {selectedQr &&
            (() => {
              const product = products.find((item) => item.id === selectedQr);
              if (!product) return null;
              const artisan = artisans.find((item) => item.id === product.artisan_id);
              const craft = crafts.find((item) => item.id === product.craft_id);
              return (
                <CraftQrTag
                  artisanName={artisan?.display_name || null}
                  craftName={craft?.name || null}
                  productId={product.id}
                  productName={product.title || "Untitled product"}
                  qrToken={product.qr_token ?? ""}
                  status={product.status}
                />
              );
            })()}
        </section>
      )}

      {page === "audit" && (
        <>
          <section aria-labelledby="admin-chain-title">
            <h2 id="admin-chain-title">Audit-chain integrity</h2>
            <div className="card">
              {auditVerified ? (
                <p>
                  Audit chain:{" "}
                  <strong className={auditVerified.ok ? "green" : "red"}>
                    {auditVerified.ok
                      ? "Valid"
                      : `Check failed${auditVerified.first_bad_id ? ` at record ${auditVerified.first_bad_id}` : ""}`}
                  </strong>
                </p>
              ) : (
                <p className="notice">Audit-chain verification is unavailable.</p>
              )}
            </div>
          </section>
          <section aria-labelledby="admin-scans-title">
            <h2 id="admin-scans-title">QR scan alerts</h2>
            {alerts.length === 0 ? (
              <p className="notice">No unusual QR scan activity in the selected window.</p>
            ) : (
              <div className="card">
                <table>
                  <thead>
                    <tr>
                      <th>Product ID</th>
                      <th>Scans</th>
                      <th>Window</th>
                      <th>Alert threshold</th>
                    </tr>
                  </thead>
                  <tbody>
                    {alerts.map((alert) => (
                      <tr key={alert.product_id}>
                        <td>{alert.product_id}</td>
                        <td>{alert.scans}</td>
                        <td>{alert.window_hours} hour(s)</td>
                        <td>{alert.threshold}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <section aria-labelledby="admin-audit-title">
            <h2 id="admin-audit-title">Audit records</h2>
            <AuditTable rows={audit} emptyMessage="No audit records are available." />
          </section>
        </>
      )}
    </>
  );
}

function AuditTable({
  rows,
  emptyMessage,
  limit,
}: {
  rows: AdminAuditRow[];
  emptyMessage: string;
  limit?: number;
}) {
  const visibleRows = limit ? rows.slice(0, limit) : rows;
  if (visibleRows.length === 0) return <p className="notice">{emptyMessage}</p>;
  return (
    <div className="card">
      <table>
        <thead>
          <tr>
            <th>Timestamp</th>
            <th>Action</th>
            <th>Actor</th>
            <th>Target</th>
          </tr>
        </thead>
        <tbody>
          {visibleRows.map((row) => (
            <tr key={row.id}>
              <td>{row.ts}</td>
              <td>{row.action}</td>
              <td>
                {row.actor} ({row.actor_role})
              </td>
              <td>
                {row.target_type}: {row.target_id}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AdminDashboardContent() {
  return <AdminPortalContent page="overview" />;
}

export function AdminProductVerificationContent() {
  return <AdminPortalContent page="products" />;
}

export function AdminArtisanApprovalContent() {
  return <AdminPortalContent page="artisans" />;
}

export function AdminNgoAccountManagementContent() {
  return <AdminPortalContent page="ngos" />;
}

export function AdminPortalRoute({ page }: { page: AdminPage }) {
  return (
    <RequireRole allowedRoles={["admin"]}>
      <PortalLayout role="admin" activePath={activePaths[page]}>
        <AdminPortalContent page={page} />
      </PortalLayout>
    </RequireRole>
  );
}
