import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  LayoutDashboard,
  Package,
  ShoppingBag,
  Sparkles,
  UserRound,
  Wallet,
} from "lucide-react";
import "@/operations/operations.css";

import {
  getArtisanOrders,
  getArtisanPayouts,
  getArtisanProducts,
  getArtisanProfile,
  getArtisanEligibleNgos,
  getArtisanNgoRelationships,
  updateArtisanProfile,
  updateArtisanNgoRelationship,
  ForbiddenApiError,
} from "@/api";
import { AiCraftRecognition } from "@/components/ai/AiCraftRecognition";
import { AiListingAssistant } from "@/components/ai/AiListingAssistant";
import { RequireRole } from "@/lib/RequireRole";
import type {
  ArtisanEligibleNgo,
  ArtisanNgoRelationship,
  ArtisanOrder,
  ArtisanPayout,
  ArtisanProduct,
  ArtisanProfile,
} from "@/types";

export const Route = createFileRoute("/artisan/dashboard")({
  head: () => ({ meta: [{ title: "Artisan Dashboard | TRIFAIR" }] }),
  component: ArtisanDashboardPage,
});

type DashboardSection = "overview" | "profile" | "products" | "orders" | "earnings";

function formatAmount(amount: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(amount);
}

export function ArtisanDashboardPage() {
  const [profile, setProfile] = useState<ArtisanProfile | null>(null);
  const [products, setProducts] = useState<ArtisanProduct[]>([]);
  const [orders, setOrders] = useState<ArtisanOrder[]>([]);
  const [payouts, setPayouts] = useState<ArtisanPayout[]>([]);
  const [eligibleNgos, setEligibleNgos] = useState<ArtisanEligibleNgo[]>([]);
  const [ngoRelationships, setNgoRelationships] = useState<ArtisanNgoRelationship[]>([]);
  const [selectedNgoId, setSelectedNgoId] = useState("");
  const [section, setSection] = useState<DashboardSection>("overview");
  const [displayName, setDisplayName] = useState("");
  const [village, setVillage] = useState("");
  const [story, setStory] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [
        nextProfile,
        nextProducts,
        nextOrders,
        nextPayouts,
        nextEligibleNgos,
        nextNgoRelationships,
      ] = await Promise.all([
        getArtisanProfile(),
        getArtisanProducts(),
        getArtisanOrders(),
        getArtisanPayouts(),
        getArtisanEligibleNgos(),
        getArtisanNgoRelationships(),
      ]);
      setProfile(nextProfile);
      setDisplayName(nextProfile.display_name);
      setVillage(nextProfile.village);
      setStory(nextProfile.story);
      setProducts(nextProducts);
      setOrders(nextOrders);
      setPayouts(nextPayouts);
      setEligibleNgos(nextEligibleNgos);
      setNgoRelationships(nextNgoRelationships);
      setSelectedNgoId("");
    } catch (loadError) {
      setError(
        loadError instanceof ForbiddenApiError
          ? "This Artisan account does not have access to the requested records."
          : loadError instanceof Error
            ? loadError.message
            : "Artisan data could not be loaded.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const saveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await updateArtisanProfile({
        display_name: displayName.trim(),
        village: village.trim(),
        story,
      });
      setProfile(updated);
      setDisplayName(updated.display_name);
      setVillage(updated.village);
      setStory(updated.story);
      setNotice("Profile changes saved.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Profile could not be updated.");
    } finally {
      setBusy(false);
    }
  };

  const changeNgoRelationship = async (ngoId: string, decision: "grant" | "revoke") => {
    const ngoName =
      eligibleNgos.find((ngo) => ngo.id === ngoId)?.name ??
      ngoRelationships.find((relationship) => relationship.ngo_id === ngoId)?.ngo_name ??
      ngoId;
    const message =
      decision === "grant"
        ? `Allow ${ngoName} to manage products for your profile, including related orders and payouts?`
        : `Revoke ${ngoName}'s management access? Its products will no longer be publicly listed; existing records are retained.`;
    if (!window.confirm(message)) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await updateArtisanNgoRelationship(ngoId, decision);
      setNgoRelationships(await getArtisanNgoRelationships());
      setSelectedNgoId("");
      setNotice(
        decision === "grant"
          ? `${ngoName} can now manage products for your profile. This does not change your public consent.`
          : `${ngoName}'s management access was revoked. Existing records were retained.`,
      );
    } catch (relationshipError) {
      setError(
        relationshipError instanceof Error
          ? relationshipError.message
          : "The NGO relationship could not be updated.",
      );
    } finally {
      setBusy(false);
    }
  };

  const grantableNgos = eligibleNgos.filter(
    (ngo) => !ngoRelationships.some((relationship) => relationship.ngo_id === ngo.id),
  );

  const items: Array<{ id: DashboardSection; label: string; Icon: typeof LayoutDashboard }> = [
    { id: "overview", label: "Overview", Icon: LayoutDashboard },
    { id: "profile", label: "My Profile", Icon: UserRound },
    { id: "products", label: "My Products", Icon: Package },
    { id: "orders", label: "My Orders", Icon: ShoppingBag },
    { id: "earnings", label: "Earnings / Payouts", Icon: Wallet },
  ];

  return (
    <RequireRole allowedRoles={["artisan"]}>
      <div className="shell">
        <aside className="sidebar">
          <div className="brand">
            <span>T</span>
            <div>
              <b>TRIFAIR</b>
              <small>ARTISAN PORTAL</small>
            </div>
          </div>
          <section>
            <small className="group">ARTISAN WORKSPACE</small>
            {items.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                className={`nav ${section === id ? "active" : ""}`}
                aria-current={section === id ? "page" : undefined}
                onClick={() => setSection(id)}
              >
                <Icon size={16} aria-hidden="true" />
                {label}
              </button>
            ))}
            <Link className="nav" to="/artisan/consent">
              <span aria-hidden="true">◎</span>
              Consent &amp; Privacy
            </Link>
            <Link className="nav" to="/artisan/studio">
              <Package size={16} aria-hidden="true" />
              Product &amp; Media Studio
            </Link>
            <Link className="nav" to="/artisan-ai">
              <Sparkles size={16} aria-hidden="true" />
              AI Companion
            </Link>
          </section>
          <div className="side-note">
            <b>One Artisan profile</b>
            <p>This account is linked to your existing TRIFAIR profile.</p>
          </div>
        </aside>
        <main>
          <header>
            <span>TRIFAIR / ARTISAN PORTAL</span>
            <Link className="btn" to="/artisan/consent">
              Consent &amp; Privacy
            </Link>
            <Link className="btn" to="/artisan/studio">
              Product &amp; Media Studio
            </Link>
            <Link className="btn" to="/artisan-ai">
              AI Companion
            </Link>
          </header>
          <div className="banner">
            Live Artisan account data. This dashboard does not use local demo records.
          </div>
          {loading ? (
            <div className="page">
              <p className="notice" aria-busy="true">
                Loading Artisan records…
              </p>
            </div>
          ) : error ? (
            <div className="page">
              <p className="notice" role="alert">
                {error}
              </p>
              <button className="btn" type="button" onClick={() => void load()}>
                Retry
              </button>
            </div>
          ) : profile ? (
            <div className="page">
              <div className="heading">
                <div>
                  <small className="eyebrow">ARTISAN PORTAL</small>
                  <h1>{profile.display_name}</h1>
                  <p>
                    {profile.village} · {profile.craft_id}
                  </p>
                </div>
                <button
                  className="btn"
                  type="button"
                  disabled={loading}
                  onClick={() => void load()}
                >
                  Refresh
                </button>
              </div>

              {notice && (
                <p role="status" className="notice">
                  {notice}
                </p>
              )}
              <div className="stats">
                <article>
                  <small>Products</small>
                  <strong>{products.length}</strong>
                </article>
                <article>
                  <small>Orders</small>
                  <strong>{orders.length}</strong>
                </article>
                <article>
                  <small>Earnings recorded</small>
                  <strong>
                    {formatAmount(payouts.reduce((sum, item) => sum + item.amount, 0))}
                  </strong>
                </article>
                <article>
                  <small>Profile consent</small>
                  <strong>{profile.consent_status}</strong>
                </article>
              </div>

              {section === "overview" && (
                <>
                  <h2>Account overview</h2>
                  <div className="card">
                    <p>
                      <strong>Account status:</strong> {profile.account_status}
                    </p>
                    <p>
                      <strong>Artisan profile ID:</strong> <code>{profile.id}</code>
                    </p>
                    <p>
                      <strong>Profile type:</strong>{" "}
                      {profile.ngo_id ? "NGO-managed" : "Independent"}
                    </p>
                    <p>
                      <strong>Consent status:</strong> {profile.consent_status}
                    </p>
                    <p className="notice">
                      Public visibility follows TRIFAIR consent and product approval rules. Account
                      approval does not grant public consent.
                    </p>
                  </div>
                </>
              )}

              {section === "profile" && (
                <>
                  <h2>My Profile</h2>
                  <form className="card form" onSubmit={(event) => void saveProfile(event)}>
                    <div className="fields">
                      <label>
                        Display name
                        <input
                          required
                          maxLength={120}
                          value={displayName}
                          onChange={(event) => setDisplayName(event.target.value)}
                        />
                      </label>
                      <label>
                        Village
                        <input
                          required
                          maxLength={120}
                          value={village}
                          onChange={(event) => setVillage(event.target.value)}
                        />
                      </label>
                      <label>
                        Craft ID
                        <input value={profile.craft_id} readOnly />
                      </label>
                      <label>
                        Story
                        <textarea
                          maxLength={4000}
                          value={story}
                          onChange={(event) => setStory(event.target.value)}
                        />
                      </label>
                    </div>
                    <p className="notice">
                      Craft, NGO relationship, consent and verification status can only be changed
                      through their authorized review workflows.
                    </p>
                    <button className="btn primary" type="submit" disabled={busy}>
                      {busy ? "Saving…" : "Save profile"}
                    </button>
                  </form>
                  {!profile.ngo_id && (
                    <section className="card form" aria-labelledby="ngo-access-heading">
                      <h3 id="ngo-access-heading">NGO product-management access</h3>
                      <p>
                        Grant a named active NGO access to create and manage products linked to this
                        profile, including related orders and payouts. This does not grant public
                        consent. Public listings still require your consent and Admin approval.
                      </p>
                      {grantableNgos.length > 0 ? (
                        <form
                          onSubmit={(event) => {
                            event.preventDefault();
                            if (selectedNgoId) void changeNgoRelationship(selectedNgoId, "grant");
                          }}
                        >
                          <label>
                            Active NGO
                            <select
                              required
                              value={selectedNgoId}
                              onChange={(event) => setSelectedNgoId(event.target.value)}
                            >
                              <option value="" disabled>
                                Select an NGO
                              </option>
                              {grantableNgos.map((ngo) => (
                                <option key={ngo.id} value={ngo.id}>
                                  {ngo.name} · {ngo.region} · {ngo.id}
                                </option>
                              ))}
                            </select>
                          </label>
                          <button className="btn primary" type="submit" disabled={busy}>
                            Grant management access
                          </button>
                        </form>
                      ) : (
                        <p className="notice">
                          No additional active NGOs are available to authorize.
                        </p>
                      )}
                      {ngoRelationships.length > 0 ? (
                        <div>
                          <h4>Authorized NGOs</h4>
                          <ul>
                            {ngoRelationships.map((relationship) => (
                              <li key={relationship.ngo_id}>
                                {relationship.ngo_name} · {relationship.ngo_id} · granted{" "}
                                {relationship.granted_on}
                                <button
                                  className="btn danger"
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void changeNgoRelationship(relationship.ngo_id, "revoke")
                                  }
                                >
                                  Revoke access
                                </button>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                    </section>
                  )}
                </>
              )}

              {section === "products" && (
                <>
                  <h2>My Products</h2>
                  <div className="card">
                    <table>
                      <thead>
                        <tr>
                          <th>Product</th>
                          <th>Product ID</th>
                          <th>Status</th>
                          <th>Listed amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {products.map((product) => (
                          <tr key={product.id}>
                            <td>{product.title}</td>
                            <td>
                              <code>{product.id}</code>
                            </td>
                            <td>{product.status}</td>
                            <td>{formatAmount(product.price.charged_total)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {products.length === 0 && (
                      <p className="notice">No products are linked to this Artisan profile yet.</p>
                    )}
                  </div>
                  <AiListingAssistant />
                  <AiCraftRecognition allowUpload />
                </>
              )}

              {section === "orders" && (
                <>
                  <h2>My Orders</h2>
                  <div className="card">
                    <table>
                      <thead>
                        <tr>
                          <th>Order</th>
                          <th>Product</th>
                          <th>Quantity</th>
                          <th>Status</th>
                          <th>Payment</th>
                          <th>Artisan share</th>
                        </tr>
                      </thead>
                      <tbody>
                        {orders.map((order) => (
                          <tr key={order.id}>
                            <td>
                              <code>{order.id}</code>
                            </td>
                            <td>{order.product_title}</td>
                            <td>{order.quantity}</td>
                            <td>{order.status}</td>
                            <td>{order.payment_status}</td>
                            <td>{formatAmount(order.artisan_share)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {orders.length === 0 && (
                      <p className="notice">No orders are linked to this Artisan profile yet.</p>
                    )}
                  </div>
                </>
              )}

              {section === "earnings" && (
                <>
                  <h2>Earnings / Payouts</h2>
                  <div className="card">
                    <p>
                      <strong>Total recorded:</strong>{" "}
                      {formatAmount(payouts.reduce((sum, item) => sum + item.amount, 0))}
                    </p>
                    <table>
                      <thead>
                        <tr>
                          <th>Payout</th>
                          <th>Related order</th>
                          <th>Type</th>
                          <th>Status</th>
                          <th>Amount</th>
                          <th>Paid on</th>
                        </tr>
                      </thead>
                      <tbody>
                        {payouts.map((payout) => (
                          <tr key={payout.id}>
                            <td>
                              <code>{payout.id}</code>
                            </td>
                            <td>{payout.order_id || payout.licence_id || "Not linked"}</td>
                            <td>{payout.kind}</td>
                            <td>{payout.status}</td>
                            <td>{formatAmount(payout.amount)}</td>
                            <td>{payout.paid_on || "Not paid"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {payouts.length === 0 && (
                      <p className="notice">
                        No payout records are linked to this Artisan profile yet.
                      </p>
                    )}
                    <p className="notice">
                      Payout status is managed by the associated NGO. This portal is read-only for
                      payout records.
                    </p>
                  </div>
                </>
              )}
            </div>
          ) : null}
        </main>
      </div>
    </RequireRole>
  );
}
