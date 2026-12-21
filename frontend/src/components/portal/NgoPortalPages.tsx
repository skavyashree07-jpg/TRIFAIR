import { useCallback, useEffect, useState, type FormEvent } from "react";

import {
  createNgoArtisan,
  ForbiddenApiError,
  generateAiNgoSummary,
  getCrafts,
  getNgoArtisans,
  getNgoOrders,
  getNgoPayouts,
  getNgoProducts,
  updateNgoOrderStatus,
  updateNgoPayout,
} from "@/api";
import { DesignVault } from "@/operations/DesignVault";
import { NgoProductsManager } from "@/components/ngo/NgoProductsManager";
import { RequireRole } from "@/lib/RequireRole";
import type {
  AiNgoSummaryResponse,
  Craft,
  NgoArtisan,
  NgoOrder,
  NgoPayout,
  NgoProduct,
} from "@/types";
import { PortalFeedback, PortalLayout, PortalPageHeader, PortalStats } from "./PortalLayout";

type NgoPage = "overview" | "artisans" | "products" | "orders" | "payouts" | "vault";
type NgoPath =
  | "/ngo/dashboard"
  | "/ngo/artisans"
  | "/ngo/products"
  | "/ngo/orders"
  | "/ngo/payouts"
  | "/ngo/design-vault";
type VaultPage = "register" | "passport" | "licences";

const activePaths: Record<NgoPage, NgoPath> = {
  overview: "/ngo/dashboard",
  artisans: "/ngo/artisans",
  products: "/ngo/products",
  orders: "/ngo/orders",
  payouts: "/ngo/payouts",
  vault: "/ngo/design-vault",
};

const orderNextStatus: Record<NgoOrder["status"], NgoOrder["status"] | null> = {
  PLACED: "NGO_CONFIRMED",
  NGO_CONFIRMED: "PACKED",
  PACKED: "SHIPPED",
  SHIPPED: "DELIVERED",
  DELIVERED: null,
};

function messageOf(error: unknown): string {
  if (error instanceof ForbiddenApiError) return "NGO access is required.";
  return error instanceof Error ? error.message : "NGO data could not be loaded.";
}

function Status({ value }: { value: string }) {
  return (
    <span className="portal-status" data-status={value}>
      {value.replaceAll("_", " ")}
    </span>
  );
}

function NgoPortalContent({ page }: { page: NgoPage }) {
  const [artisans, setArtisans] = useState<NgoArtisan[]>([]);
  const [products, setProducts] = useState<NgoProduct[]>([]);
  const [orders, setOrders] = useState<NgoOrder[]>([]);
  const [payouts, setPayouts] = useState<NgoPayout[]>([]);
  const [crafts, setCrafts] = useState<Craft[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [aiSummary, setAiSummary] = useState<AiNgoSummaryResponse | null>(null);
  const [aiSummaryLoading, setAiSummaryLoading] = useState(false);
  const [aiSummaryError, setAiSummaryError] = useState<string | null>(null);
  const [createFormOpen, setCreateFormOpen] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [village, setVillage] = useState("");
  const [craftId, setCraftId] = useState("");
  const [story, setStory] = useState("");
  const [vaultPage, setVaultPage] = useState<VaultPage>("register");

  const load = useCallback(async () => {
    if (page === "vault") {
      setLoading(false);
      setError(null);
      return true;
    }
    setLoading(true);
    setError(null);
    try {
      if (page === "overview") {
        const [nextArtisans, nextProducts, nextOrders, nextPayouts] = await Promise.all([
          getNgoArtisans(),
          getNgoProducts(),
          getNgoOrders(),
          getNgoPayouts(),
        ]);
        setArtisans(nextArtisans);
        setProducts(nextProducts);
        setOrders(nextOrders);
        setPayouts(nextPayouts);
      } else if (page === "artisans") {
        const [nextArtisans, nextCrafts] = await Promise.all([getNgoArtisans(), getCrafts()]);
        setArtisans(nextArtisans);
        setCrafts(nextCrafts);
      } else if (page === "products") {
        const [nextArtisans, nextProducts, nextCrafts] = await Promise.all([
          getNgoArtisans(),
          getNgoProducts(),
          getCrafts(),
        ]);
        setArtisans(nextArtisans);
        setProducts(nextProducts);
        setCrafts(nextCrafts);
      } else if (page === "orders") {
        setOrders(await getNgoOrders());
      } else {
        setPayouts(await getNgoPayouts());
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

  const createArtisan = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await createNgoArtisan({
        display_name: displayName.trim(),
        village: village.trim(),
        craft_id: craftId,
        story: story.trim(),
      });
      setDisplayName("");
      setVillage("");
      setCraftId("");
      setStory("");
      setCreateFormOpen(false);
      const refreshed = await load();
      setSuccess(
        refreshed
          ? "Artisan profile created. Consent remains pending until recorded."
          : "Artisan profile created, but the list could not be refreshed.",
      );
    } catch (createError) {
      setError(
        createError instanceof Error
          ? createError.message
          : "Artisan profile could not be created.",
      );
    } finally {
      setBusy(false);
    }
  };

  const advanceOrder = async (order: NgoOrder) => {
    const status = orderNextStatus[order.status];
    if (!status) return;
    if (!window.confirm(`Move order ${order.id} from ${order.status} to ${status}?`)) return;
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await updateNgoOrderStatus(order.id, status);
      const refreshed = await load();
      setSuccess(
        refreshed
          ? `Order updated to ${status}.`
          : `Order updated to ${status}, but the list could not be refreshed.`,
      );
    } catch (updateError) {
      setError(
        updateError instanceof Error ? updateError.message : "Order status could not be updated.",
      );
    } finally {
      setBusy(false);
    }
  };

  const updatePayout = async (payout: NgoPayout, status: "READY" | "PAID") => {
    let bankReference: string | null = null;
    if (status === "PAID") {
      bankReference = window.prompt("Transaction reference (required).", "");
      if (!bankReference?.trim()) return;
    }
    if (!window.confirm(`Mark payout ${payout.id} as ${status}?`)) return;
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await updateNgoPayout(payout.id, {
        status,
        bank_reference: bankReference?.trim() || null,
      });
      const refreshed = await load();
      setSuccess(
        refreshed
          ? `Payout marked ${status}.`
          : `Payout marked ${status}, but the list could not be refreshed.`,
      );
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "Payout could not be updated.");
    } finally {
      setBusy(false);
    }
  };

  const requestAiSummary = async () => {
    setAiSummaryLoading(true);
    setAiSummaryError(null);
    setAiSummary(null);
    try {
      setAiSummary(await generateAiNgoSummary());
    } catch (summaryError) {
      setAiSummaryError(messageOf(summaryError));
    } finally {
      setAiSummaryLoading(false);
    }
  };

  const titles: Record<NgoPage, { title: string; description: string }> = {
    overview: {
      title: "NGO overview",
      description: "Current records and recent order activity for your organization.",
    },
    artisans: {
      title: "Artisan management",
      description:
        "Manage artisan profiles associated with your NGO and record consent status accurately.",
    },
    products: {
      title: "Product management",
      description: "Manage your products, uploaded images, pricing, and existing QR tags.",
    },
    orders: {
      title: "Orders",
      description:
        "Review your NGO's orders and advance each order through its supported status flow.",
    },
    payouts: {
      title: "Earnings & payouts",
      description:
        "Review your organization's payout ledger and record supported payout transitions.",
    },
    vault: {
      title: "Design Vault",
      description:
        "Register designs, view public passports, and manage supported licence requests.",
    },
  };

  return (
    <>
      <PortalPageHeader
        title={titles[page].title}
        description={titles[page].description}
        action={
          page !== "vault" && (
            <button
              className="btn"
              disabled={loading || busy}
              onClick={() => void load()}
              type="button"
            >
              Refresh data
            </button>
          )
        }
      />
      {page !== "vault" && (
        <PortalFeedback error={error} loading={loading} onRetry={() => void load()} />
      )}
      {success && (
        <p className="notice" role="status">
          {success}
        </p>
      )}

      {page === "overview" && !loading && !error && (
        <>
          <PortalStats
            items={[
              { label: "Artisans", value: artisans.length },
              { label: "Products", value: products.length },
              { label: "Orders", value: orders.length },
              { label: "Payout records", value: payouts.length },
            ]}
          />
          <section aria-labelledby="ngo-ai-summary-heading">
            <div className="heading">
              <div>
                <h2 id="ngo-ai-summary-heading">AI organization summary</h2>
                <p>
                  Authorized NGO records are sent to Google Gemini for a summary. Suggestions are
                  not official decisions.
                </p>
              </div>
              <button
                className="btn"
                disabled={aiSummaryLoading}
                onClick={() => void requestAiSummary()}
                type="button"
              >
                {aiSummaryLoading ? "Generating summary…" : "Generate summary"}
              </button>
            </div>
            {aiSummaryLoading && (
              <p className="notice" role="status">
                Generating an AI summary from your records…
              </p>
            )}
            {aiSummaryError && (
              <p className="notice" role="alert">
                {aiSummaryError}
              </p>
            )}
            {aiSummary && (
              <div className="card space-y-3">
                <p>
                  <strong>AI-generated summary</strong>
                </p>
                <p>{aiSummary.generated.summary}</p>
                <h3>Actual records used</h3>
                <p>
                  Artisans:{" "}
                  {Object.entries(aiSummary.data_snapshot.artisans_by_status)
                    .map(([status, count]) => `${count} ${status}`)
                    .join(", ") || "No records"}
                </p>
                <p>
                  Products:{" "}
                  {Object.entries(aiSummary.data_snapshot.products_by_status)
                    .map(([status, count]) => `${count} ${status}`)
                    .join(", ") || "No records"}
                </p>
                <p>
                  Orders:{" "}
                  {Object.entries(aiSummary.data_snapshot.orders_by_status)
                    .map(([status, count]) => `${count} ${status}`)
                    .join(", ") || "No records"}
                </p>
                {aiSummary.generated.suggestions.length > 0 && (
                  <>
                    <h3>AI suggestions</h3>
                    <ul>
                      {aiSummary.generated.suggestions.map((suggestion, index) => (
                        <li key={`${index}-${suggestion}`}>{suggestion}</li>
                      ))}
                    </ul>
                  </>
                )}
                {aiSummary.data_snapshot.recent_orders.length > 0 && (
                  <>
                    <h3>Recent order records</h3>
                    <ul>
                      {aiSummary.data_snapshot.recent_orders.map((order, index) => (
                        <li key={`${order.created_at}-${index}`}>
                          {order.product_title}: {order.status}, payment {order.payment_status}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}
          </section>
          <section aria-labelledby="ngo-overview-links">
            <h2 id="ngo-overview-links">Workspace</h2>
            <div className="portal-overview-links">
              <a className="card" href="/ngo/artisans">
                Manage artisan profiles
              </a>
              <a className="card" href="/ngo/products">
                Review product records
              </a>
              <a className="card" href="/ngo/orders">
                View recent orders
              </a>
              <a className="card" href="/ngo/payouts">
                Review payout ledger
              </a>
            </div>
          </section>
          <section aria-labelledby="ngo-recent-orders">
            <h2 id="ngo-recent-orders">Recent orders</h2>
            {orders.length === 0 ? (
              <p className="notice">No orders belong to this NGO.</p>
            ) : (
              <div className="card">
                <table>
                  <thead>
                    <tr>
                      <th>Order</th>
                      <th>Created</th>
                      <th>Status</th>
                      <th>Payment</th>
                      <th>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orders.slice(0, 5).map((order) => (
                      <tr key={order.id}>
                        <td>{order.id}</td>
                        <td>{order.created_at}</td>
                        <td>
                          <Status value={order.status} />
                        </td>
                        <td>
                          <Status value={order.payment_status} />
                        </td>
                        <td>₹{order.total.toLocaleString("en-IN")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {page === "artisans" && !loading && !error && (
        <section aria-labelledby="ngo-artisans-heading">
          <div className="heading">
            <h2 id="ngo-artisans-heading">Associated artisan profiles</h2>
            <button
              className="btn primary"
              disabled={busy || crafts.length === 0}
              onClick={() => setCreateFormOpen((open) => !open)}
              type="button"
            >
              {createFormOpen ? "Cancel" : "Create artisan profile"}
            </button>
          </div>
          {createFormOpen && (
            <form className="card form" onSubmit={(event) => void createArtisan(event)}>
              <h3>Create artisan profile</h3>
              <div className="fields">
                <label>
                  Display name
                  <input
                    maxLength={160}
                    required
                    value={displayName}
                    onChange={(event) => setDisplayName(event.target.value)}
                  />
                </label>
                <label>
                  Village
                  <input
                    maxLength={160}
                    required
                    value={village}
                    onChange={(event) => setVillage(event.target.value)}
                  />
                </label>
                <label>
                  Craft
                  <select
                    required
                    value={craftId}
                    onChange={(event) => setCraftId(event.target.value)}
                  >
                    <option value="">Select a craft</option>
                    {crafts.map((craft) => (
                      <option key={craft.id} value={craft.id}>
                        {craft.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Story (optional)
                  <textarea
                    maxLength={4000}
                    value={story}
                    onChange={(event) => setStory(event.target.value)}
                  />
                </label>
              </div>
              <p className="notice">
                New profiles are created with consent pending. Update consent only after it has been
                obtained and recorded.
              </p>
              <button className="btn primary" disabled={busy} type="submit">
                {busy ? "Creating…" : "Create profile"}
              </button>
            </form>
          )}
          {artisans.length === 0 ? (
            <p className="notice">No artisan profiles are registered for this NGO.</p>
          ) : (
            <div className="card">
              <table>
                <thead>
                  <tr>
                    <th>Artisan</th>
                    <th>Village</th>
                    <th>Craft</th>
                    <th>Profile status</th>
                    <th>Consent</th>
                    <th>Profile ID</th>
                  </tr>
                </thead>
                <tbody>
                  {artisans.map((artisan) => (
                    <tr key={artisan.id}>
                      <td>{artisan.display_name}</td>
                      <td>{artisan.village}</td>
                      <td>
                        {crafts.find((craft) => craft.id === artisan.craft_id)?.name ??
                          artisan.craft_id}
                      </td>
                      <td>
                        <Status value={artisan.status} />
                      </td>
                      <td>
                        <Status value={artisan.consent_status.toUpperCase()} />
                      </td>
                      <td>
                        <code>{artisan.id}</code>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="notice">
            An artisan can request account access for an existing profile. An administrator reviews
            the request before access is granted.
          </p>
        </section>
      )}

      {page === "products" && !loading && !error && (
        <NgoProductsManager
          artisans={artisans}
          crafts={crafts}
          onReload={load}
          products={products}
        />
      )}

      {page === "orders" && !loading && !error && (
        <section aria-labelledby="ngo-orders-heading">
          <h2 id="ngo-orders-heading">Order records</h2>
          {orders.length === 0 ? (
            <p className="notice">No orders belong to this NGO.</p>
          ) : (
            <div className="card">
              <table>
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>Product</th>
                    <th>Created</th>
                    <th>Quantity</th>
                    <th>Status</th>
                    <th>Payment</th>
                    <th>Total</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map((order) => {
                    const nextStatus = orderNextStatus[order.status];
                    return (
                      <tr key={order.id}>
                        <td>{order.id}</td>
                        <td>{order.product_id}</td>
                        <td>{order.created_at}</td>
                        <td>{order.quantity}</td>
                        <td>
                          <Status value={order.status} />
                        </td>
                        <td>
                          <Status value={order.payment_status} />
                        </td>
                        <td>₹{order.total.toLocaleString("en-IN")}</td>
                        <td>
                          {nextStatus ? (
                            <button
                              className="btn primary"
                              disabled={busy}
                              onClick={() => void advanceOrder(order)}
                              type="button"
                            >
                              {nextStatus === "NGO_CONFIRMED"
                                ? "Confirm order"
                                : `Mark ${nextStatus.toLowerCase()}`}
                            </button>
                          ) : (
                            "Complete"
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {page === "payouts" && !loading && !error && (
        <section aria-labelledby="ngo-payouts-heading">
          <h2 id="ngo-payouts-heading">Payout ledger</h2>
          {payouts.length === 0 ? (
            <p className="notice">No payouts are available.</p>
          ) : (
            <div className="card">
              <table>
                <thead>
                  <tr>
                    <th>Payout</th>
                    <th>Kind</th>
                    <th>Artisan</th>
                    <th>Order / licence</th>
                    <th>Amount</th>
                    <th>Status</th>
                    <th>Reference</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {payouts.map((payout) => (
                    <tr key={payout.id}>
                      <td>{payout.id}</td>
                      <td>{payout.kind}</td>
                      <td>{payout.artisan_id ?? "Not linked"}</td>
                      <td>{payout.order_id ?? payout.licence_id ?? "Not linked"}</td>
                      <td>₹{payout.amount.toLocaleString("en-IN")}</td>
                      <td>
                        <Status value={payout.status} />
                      </td>
                      <td>{payout.bank_reference || payout.paid_on || "Not recorded"}</td>
                      <td>
                        {payout.status === "PENDING" && (
                          <button
                            className="btn"
                            disabled={busy}
                            onClick={() => void updatePayout(payout, "READY")}
                            type="button"
                          >
                            Mark ready
                          </button>
                        )}
                        {payout.status === "READY" && (
                          <button
                            className="btn primary"
                            disabled={busy}
                            onClick={() => void updatePayout(payout, "PAID")}
                            type="button"
                          >
                            Record payment
                          </button>
                        )}
                        {payout.status === "PAID" && "Paid"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {page === "vault" && (
        <section aria-label="Design Vault workspace">
          <div className="portal-tabs" role="tablist" aria-label="Design Vault pages">
            {(
              [
                ["register", "Register a design"],
                ["passport", "Public passports"],
                ["licences", "Licence desk"],
              ] as const
            ).map(([key, label]) => (
              <button
                aria-selected={vaultPage === key}
                className={`btn ${vaultPage === key ? "primary" : ""}`}
                id={`vault-tab-${key}`}
                key={key}
                onClick={() => setVaultPage(key)}
                role="tab"
                type="button"
              >
                {label}
              </button>
            ))}
          </div>
          <div role="tabpanel" aria-labelledby={`vault-tab-${vaultPage}`}>
            <DesignVault page={vaultPage} role="ngo" />
          </div>
        </section>
      )}
    </>
  );
}

export function NgoDashboardContent() {
  return <NgoPortalContent page="overview" />;
}

export function NgoPortalPageContent({ page }: { page: NgoPage }) {
  return <NgoPortalContent page={page} />;
}

export function NgoPortalRoute({ page }: { page: NgoPage }) {
  return (
    <RequireRole allowedRoles={["ngo"]}>
      <PortalLayout role="ngo" activePath={activePaths[page]}>
        <NgoPortalContent page={page} />
      </PortalLayout>
    </RequireRole>
  );
}
