import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import QRCode from "qrcode";
import { useTranslation } from "react-i18next";
import {
  approveManagedProduct,
  clearOperationsSession,
  createArtisanAccount,
  createManagedArtisan,
  createManagedProduct,
  decideOperationsReport,
  getAdminArtisans,
  getAdminProducts,
  getAdminQueue,
  getArtisanPortal,
  getCrafts,
  getManagedArtisans,
  getManagedProducts,
  getOperationsAudit,
  getOperationsDashboard,
  getOperationsReports,
  getOperationsScanAlerts,
  getOperationsSession,
  operationsLogin,
  priceOf,
  revokeManagedProduct,
  type Artisan,
  type ArtisanPortal,
  type Craft,
  type OperationsDashboard,
  type OperationsReport,
  type OperationsSession,
  type Product,
} from "@/api";
import AiWorkspace from "./AiWorkspace";
import "./live-operations.css";

type Page =
  "dashboard" | "artisans" | "products" | "review" | "audit" | "reports" | "accounts" | "ai";
type AuditEntry = {
  id: number;
  ts: string;
  actor: string;
  actor_role: string;
  action: string;
  target_type: string;
  target_id: string;
  detail: string | null;
};
type AdminQueue = Awaited<ReturnType<typeof getAdminQueue>>;
type ScanAlert = Awaited<ReturnType<typeof getOperationsScanAlerts>>[number];

function ProductTag({ product }: { product: Product }) {
  const { t } = useTranslation();
  const [qr, setQr] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const url = `${window.location.origin}/verify/${encodeURIComponent(product.qr_token)}`;
    void QRCode.toDataURL(url, { width: 180, margin: 1 })
      .then((image) => {
        if (active) setQr(image);
      })
      .catch((reason: unknown) => {
        console.error("Could not generate product tag QR:", reason);
        if (active) setError(t("operations.qrError"));
      });
    return () => {
      active = false;
    };
  }, [product.qr_token, t]);

  return (
    <article className="print-tag rounded-xl border border-border bg-card p-4">
      {qr ? (
        <img src={qr} alt={t("operations.qrAlt", { title: product.title })} className="size-36" />
      ) : error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : (
        <div className="size-36 animate-pulse rounded bg-muted" aria-busy="true" />
      )}
      <h3 className="mt-2 font-semibold">{product.title}</h3>
      <p className="font-mono text-xs">{product.qr_token}</p>
      <p className="text-xs text-muted-foreground">{t(`status.${product.status}`)}</p>
      <a
        className="text-sm underline print:hidden"
        href={`/verify/${encodeURIComponent(product.qr_token)}`}
      >
        {t("operations.openVerification")}
      </a>
    </article>
  );
}

export default function LiveOperations({
  initialPage = "dashboard",
  allowedRole,
}: {
  initialPage?: Page;
  allowedRole?: "admin" | "ngo" | "artisan";
} = {}) {
  const { t } = useTranslation();
  const [session, setSession] = useState<OperationsSession | null>(() => getOperationsSession());
  const [page, setPage] = useState<Page>(initialPage);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [dashboard, setDashboard] = useState<OperationsDashboard | null>(null);
  const [artisans, setArtisans] = useState<Artisan[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [crafts, setCrafts] = useState<Craft[]>([]);
  const [queue, setQueue] = useState<AdminQueue | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [reports, setReports] = useState<OperationsReport[]>([]);
  const [adminArtisans, setAdminArtisans] = useState<Awaited<ReturnType<typeof getAdminArtisans>>>(
    [],
  );
  const [adminProducts, setAdminProducts] = useState<Product[]>([]);
  const [scanAlerts, setScanAlerts] = useState<ScanAlert[]>([]);
  const [artisanPortal, setArtisanPortal] = useState<ArtisanPortal | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [checks, setChecks] = useState<Record<string, Record<string, boolean>>>({});
  const [artisanForm, setArtisanForm] = useState({
    display_name: "",
    village: "",
    craft_id: "",
    story: "",
    years_experience: "",
    consent_status: "pending" as "pending" | "consented" | "withdrawn",
    story_consent_status: "pending" as "pending" | "consented" | "withdrawn",
    photo_consent_status: "pending" as "pending" | "consented" | "withdrawn",
  });
  const [productForm, setProductForm] = useState({
    artisan_id: "",
    craft_id: "",
    title: "",
    description: "",
    materials: "",
    hours: "",
    rate: "",
    ngo_cost: "",
    shipping: "",
    made_on: "",
  });
  const [accountForm, setAccountForm] = useState({ artisan_id: "", username: "", password: "" });

  useEffect(() => {
    if (!session) return;
    let active = true;
    setBusy(true);
    setError("");
    const requests = [
      getOperationsDashboard(),
      getCrafts(),
      session.role === "ngo" ? getManagedArtisans() : Promise.resolve([] as Artisan[]),
      session.role === "ngo" ? getManagedProducts() : Promise.resolve([] as Product[]),
      session.role === "admin" ? getAdminQueue() : Promise.resolve(null),
      session.role === "admin" ? getOperationsAudit() : Promise.resolve([] as AuditEntry[]),
      session.role === "admin" ? getOperationsReports() : Promise.resolve([] as OperationsReport[]),
      session.role === "admin"
        ? getAdminArtisans()
        : Promise.resolve([] as Awaited<ReturnType<typeof getAdminArtisans>>),
      session.role === "artisan" ? getArtisanPortal() : Promise.resolve(null),
      session.role === "admin" ? getAdminProducts() : Promise.resolve([] as Product[]),
      session.role === "admin" ? getOperationsScanAlerts() : Promise.resolve([] as ScanAlert[]),
    ] as const;
    void Promise.all(requests)
      .then(
        ([
          stats,
          craftRows,
          artisanRows,
          productRows,
          adminQueue,
          auditRows,
          reportRows,
          accountArtisans,
          portal,
          allProducts,
          alerts,
        ]) => {
          if (!active) return;
          setDashboard(stats);
          setCrafts(craftRows);
          setArtisans(artisanRows);
          setProducts(productRows);
          setQueue(adminQueue);
          setAudit(auditRows);
          setReports(reportRows);
          setAdminArtisans(accountArtisans);
          setArtisanPortal(portal);
          setAdminProducts(allProducts);
          setScanAlerts(alerts);
          if (portal) setProducts(portal.products);
        },
      )
      .catch((reason: unknown) => {
        if (!active) return;
        if (reason instanceof Error) setError(reason.message);
        else setError(t("operations.unexpectedError"));
        if (getOperationsSession() === null) setSession(null);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [session, reloadKey, t]);

  const title = useMemo(
    () =>
      ({
        dashboard: t("operations.dashboard"),
        artisans: t("operations.artisans"),
        products: t("operations.products"),
        review: t("operations.review"),
        audit: t("operations.audit"),
        reports: t("operations.reports"),
        accounts: t("operations.accounts"),
        ai: t("operations.ai"),
      })[page],
    [page, t],
  );

  async function onLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const loggedIn = await operationsLogin(username, password, mfaCode || undefined);
      setSession(loggedIn);
      setPage("dashboard");
      setPassword("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("operations.unexpectedError"));
    } finally {
      setBusy(false);
    }
  }

  async function onCreateArtisan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await createManagedArtisan({
        ...artisanForm,
        years_experience: artisanForm.years_experience
          ? Number(artisanForm.years_experience)
          : null,
      });
      setArtisanForm({
        display_name: "",
        village: "",
        craft_id: "",
        story: "",
        years_experience: "",
        consent_status: "pending",
        story_consent_status: "pending",
        photo_consent_status: "pending",
      });
      setReloadKey((key) => key + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("operations.unexpectedError"));
    } finally {
      setBusy(false);
    }
  }

  async function onCreateProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await createManagedProduct({
        artisan_id: productForm.artisan_id,
        craft_id: productForm.craft_id,
        title: productForm.title,
        description: productForm.description,
        materials: Number(productForm.materials),
        hours: Number(productForm.hours),
        rate: Number(productForm.rate),
        ngo_cost: Number(productForm.ngo_cost),
        shipping: Number(productForm.shipping),
        made_on: productForm.made_on || null,
      });
      setProductForm({
        artisan_id: "",
        craft_id: "",
        title: "",
        description: "",
        materials: "",
        hours: "",
        rate: "",
        ngo_cost: "",
        shipping: "",
        made_on: "",
      });
      setReloadKey((key) => key + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("operations.unexpectedError"));
    } finally {
      setBusy(false);
    }
  }

  async function decideReport(id: string, status: "REVIEWED" | "CONFIRMED_FAKE" | "DISMISSED") {
    if (status === "CONFIRMED_FAKE" && !window.confirm(t("operations.confirmFake"))) return;
    setBusy(true);
    setError("");
    try {
      await decideOperationsReport(id, status);
      setReloadKey((key) => key + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("operations.unexpectedError"));
    } finally {
      setBusy(false);
    }
  }

  async function approveProduct(productId: string) {
    setBusy(true);
    setError("");
    try {
      await approveManagedProduct(productId);
      setReloadKey((key) => key + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("operations.unexpectedError"));
    } finally {
      setBusy(false);
    }
  }

  async function onCreateArtisanAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await createArtisanAccount(
        accountForm.artisan_id,
        accountForm.username,
        accountForm.password,
      );
      setAccountForm({ artisan_id: "", username: "", password: "" });
      setReloadKey((key) => key + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("operations.unexpectedError"));
    } finally {
      setBusy(false);
    }
  }

  async function revokeProduct(productId: string) {
    const reason = window.prompt(t("operations.revokeReason"));
    if (!reason || reason.trim().length < 5) return;
    setBusy(true);
    setError("");
    try {
      await revokeManagedProduct(productId, reason.trim());
      setReloadKey((key) => key + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("operations.unexpectedError"));
    } finally {
      setBusy(false);
    }
  }

  function logout() {
    clearOperationsSession();
    setSession(null);
    setDashboard(null);
    setArtisans([]);
    setProducts([]);
    setQueue(null);
    setAudit([]);
    setReports([]);
    setAdminArtisans([]);
    setAdminProducts([]);
    setScanAlerts([]);
    setArtisanPortal(null);
  }

  if (!session) {
    return (
      <section className="mx-auto max-w-lg space-y-6 py-10">
        <div>
          <p className="text-sm font-semibold uppercase tracking-wide text-primary">
            {t("operations.portal")}
          </p>
          <h1 className="font-heading text-4xl">{t("operations.loginTitle")}</h1>
          <p className="mt-2 text-muted-foreground">{t("operations.loginDescription")}</p>
        </div>
        {error && (
          <p
            role="alert"
            className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm"
          >
            {error}
          </p>
        )}
        <form onSubmit={onLogin} className="space-y-4 rounded-xl border border-border bg-card p-6">
          <label className="block space-y-1 text-sm font-medium">
            {t("operations.username")}
            <input
              autoComplete="username"
              required
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              className="w-full rounded-lg border border-input bg-background px-3 py-2"
            />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            {t("operations.password")}
            <input
              autoComplete="current-password"
              type="password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="w-full rounded-lg border border-input bg-background px-3 py-2"
            />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            MFA code
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={12}
              value={mfaCode}
              onChange={(event) => setMfaCode(event.target.value)}
              placeholder="Required only when MFA is enabled"
              className="w-full rounded-lg border border-input bg-background px-3 py-2"
            />
          </label>
          <button
            disabled={busy}
            className="w-full rounded-lg bg-primary px-4 py-3 font-semibold text-primary-foreground disabled:opacity-60"
          >
            {busy ? t("operations.signingIn") : t("operations.signIn")}
          </button>
          <div className="space-y-2 border-t border-border pt-3">
            <p className="text-xs text-muted-foreground">{t("operations.loginRoles")}</p>
            <p className="text-xs text-muted-foreground">{t("operations.adminConsoleHint")}</p>
            <p className="text-xs text-muted-foreground">{t("operations.localAdminRecovery")}</p>
          </div>
        </form>
      </section>
    );
  }

  if (allowedRole && session.role !== allowedRole) {
    return (
      <section className="mx-auto max-w-lg space-y-4 rounded-xl border border-border bg-card p-6">
        <h1 className="font-heading text-3xl">Role access required</h1>
        <p className="text-muted-foreground">
          This workspace is available only to {allowedRole} accounts. Sign out and use an authorized
          account.
        </p>
        <button
          type="button"
          onClick={logout}
          className="rounded-lg border border-input px-4 py-2 text-sm font-semibold"
        >
          Sign out
        </button>
      </section>
    );
  }

  const pages: Page[] =
    session.role === "admin"
      ? ["dashboard", "review", "reports", "audit", "accounts", "ai"]
      : session.role === "ngo"
        ? ["dashboard", "artisans", "products", "ai"]
        : ["dashboard", "products", "ai"];
  const formatMoney = (amount: number) =>
    new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: "INR",
      maximumFractionDigits: 0,
    }).format(amount);

  return (
    <section className="space-y-8 py-4">
      <header className="flex flex-col justify-between gap-4 border-b border-border pb-5 sm:flex-row sm:items-center">
        <div>
          <p className="text-sm font-semibold uppercase tracking-wide text-primary">
            {t("operations.portal")} · {session.role.toUpperCase()}
          </p>
          <h1 className="font-heading text-4xl">{title}</h1>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setReloadKey((key) => key + 1)}
            disabled={busy}
            className="rounded-lg border border-input px-4 py-2 text-sm font-semibold"
          >
            {t("operations.refresh")}
          </button>
          <button
            onClick={logout}
            className="rounded-lg border border-input px-4 py-2 text-sm font-semibold"
          >
            {t("operations.signOut")}
          </button>
        </div>
      </header>

      <nav aria-label={t("operations.navigation")} className="flex flex-wrap gap-2">
        {pages.map((item) => (
          <button
            key={item}
            onClick={() => setPage(item)}
            aria-current={page === item ? "page" : undefined}
            className={`rounded-lg px-4 py-2 text-sm font-semibold ${page === item ? "bg-primary text-primary-foreground" : "border border-border bg-card"}`}
          >
            {t(`operations.${item}`)}
          </button>
        ))}
      </nav>

      {error && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm"
        >
          {error}
        </p>
      )}
      {busy && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("operations.loading")}
        </p>
      )}

      {page === "dashboard" && dashboard && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[
              [t("operations.paidEarnings"), formatMoney(dashboard.artisan_earnings_paid)],
              [t("operations.paidProductsSold"), dashboard.products_sold],
              [t("operations.artisansSupported"), dashboard.artisans_supported],
              [t("operations.productsListed"), dashboard.products_listed],
            ].map(([label, value]) => (
              <article key={label} className="rounded-xl border border-border bg-card p-5">
                <p className="text-sm text-muted-foreground">{label}</p>
                <strong className="mt-2 block text-3xl">{value}</strong>
              </article>
            ))}
          </div>
          <article className="rounded-xl border border-border bg-card p-5">
            <h2 className="mb-4 font-heading text-2xl">{t("operations.verificationsByRegion")}</h2>
            {dashboard.verifications_by_region.length ? (
              <div
                className="h-72 w-full"
                role="img"
                aria-label={t("operations.verificationsByRegion")}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={dashboard.verifications_by_region}
                    margin={{ top: 8, right: 12, bottom: 8, left: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="region" />
                    <YAxis allowDecimals={false} />
                    <Tooltip />
                    <Bar dataKey="verifications" fill="var(--primary)" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{t("operations.noVerifications")}</p>
            )}
          </article>
          {session.role === "artisan" && artisanPortal && (
            <div className="grid gap-4 md:grid-cols-2">
              <article className="rounded-xl border border-border bg-card p-5">
                <h2 className="font-heading text-2xl">{artisanPortal.artisan.display_name}</h2>
                <p className="text-sm text-muted-foreground">
                  {artisanPortal.artisan.village} ·{" "}
                  {crafts.find((craft) => craft.id === artisanPortal.artisan.craft_id)?.name ??
                    artisanPortal.artisan.craft_id}
                </p>
                <p className="mt-2 text-sm">
                  {t("operations.consent")}:{" "}
                  {t(`operations.${artisanPortal.artisan.consent_status}`)}
                </p>
              </article>
              <article className="rounded-xl border border-border bg-card p-5">
                <h2 className="font-heading text-2xl">{t("operations.myPayouts")}</h2>
                {artisanPortal.payouts.map((payout) => (
                  <p key={payout.id} className="mt-2 text-sm">
                    {formatMoney(payout.amount)} · {payout.status}
                  </p>
                ))}
                {!artisanPortal.payouts.length && (
                  <p className="mt-2 text-sm text-muted-foreground">{t("operations.noPayouts")}</p>
                )}
              </article>
            </div>
          )}
          <p className="text-xs text-muted-foreground">{t("operations.dashboardDisclaimer")}</p>
          {session.role === "admin" && (
            <article className="rounded-xl border border-amber-500/50 bg-amber-50 p-5 text-amber-950">
              <h2 className="font-heading text-2xl">{t("operations.scanAlerts")}</h2>
              {scanAlerts.map((alert) => (
                <p key={alert.product_id} className="mt-2 text-sm">
                  {alert.product_id}:{" "}
                  {t("operations.scanAlertDetail", {
                    scans: alert.scans,
                    hours: alert.window_hours,
                  })}
                </p>
              ))}
              {!scanAlerts.length && <p className="mt-2 text-sm">{t("operations.noScanAlerts")}</p>}
            </article>
          )}
        </div>
      )}

      {page === "artisans" && session.role === "ngo" && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          <form
            onSubmit={onCreateArtisan}
            className="space-y-4 rounded-xl border border-border bg-card p-5"
          >
            <h2 className="font-heading text-2xl">{t("operations.addArtisan")}</h2>
            <label className="block space-y-1 text-sm">
              {t("operations.displayName")}
              <input
                required
                maxLength={120}
                value={artisanForm.display_name}
                onChange={(e) => setArtisanForm({ ...artisanForm, display_name: e.target.value })}
                className="w-full rounded-lg border border-input bg-background px-3 py-2"
              />
            </label>
            <label className="block space-y-1 text-sm">
              {t("operations.village")}
              <input
                required
                maxLength={120}
                value={artisanForm.village}
                onChange={(e) => setArtisanForm({ ...artisanForm, village: e.target.value })}
                className="w-full rounded-lg border border-input bg-background px-3 py-2"
              />
            </label>
            <label className="block space-y-1 text-sm">
              {t("operations.craft")}
              <select
                required
                value={artisanForm.craft_id}
                onChange={(e) => setArtisanForm({ ...artisanForm, craft_id: e.target.value })}
                className="w-full rounded-lg border border-input bg-background px-3 py-2"
              >
                <option value="">{t("operations.chooseCraft")}</option>
                {crafts.map((craft) => (
                  <option key={craft.id} value={craft.id}>
                    {craft.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1 text-sm">
              {t("operations.yearsExperience")}
              <input
                type="number"
                min="0"
                max="100"
                value={artisanForm.years_experience}
                onChange={(e) =>
                  setArtisanForm({ ...artisanForm, years_experience: e.target.value })
                }
                className="w-full rounded-lg border border-input bg-background px-3 py-2"
              />
            </label>
            <label className="block space-y-1 text-sm">
              {t("operations.story")}
              <textarea
                maxLength={4000}
                value={artisanForm.story}
                onChange={(e) => setArtisanForm({ ...artisanForm, story: e.target.value })}
                className="w-full rounded-lg border border-input bg-background px-3 py-2"
                rows={3}
              />
            </label>
            <label className="block space-y-1 text-sm">
              {t("operations.consent")}
              <select
                value={artisanForm.consent_status}
                onChange={(e) =>
                  setArtisanForm({
                    ...artisanForm,
                    consent_status: e.target.value as typeof artisanForm.consent_status,
                  })
                }
                className="w-full rounded-lg border border-input bg-background px-3 py-2"
              >
                <option value="pending">{t("operations.pendingConsent")}</option>
                <option value="consented">{t("operations.consented")}</option>
                <option value="withdrawn">{t("operations.withdrawn")}</option>
              </select>
            </label>
            <label className="block space-y-1 text-sm">
              {t("operations.storyConsent")}
              <select
                value={artisanForm.story_consent_status}
                onChange={(e) =>
                  setArtisanForm({
                    ...artisanForm,
                    story_consent_status: e.target.value as typeof artisanForm.story_consent_status,
                  })
                }
                className="w-full rounded-lg border border-input bg-background px-3 py-2"
              >
                <option value="pending">{t("operations.pendingConsent")}</option>
                <option value="consented">{t("operations.consented")}</option>
                <option value="withdrawn">{t("operations.withdrawn")}</option>
              </select>
            </label>
            <label className="block space-y-1 text-sm">
              {t("operations.photoConsent")}
              <select
                value={artisanForm.photo_consent_status}
                onChange={(e) =>
                  setArtisanForm({
                    ...artisanForm,
                    photo_consent_status: e.target.value as typeof artisanForm.photo_consent_status,
                  })
                }
                className="w-full rounded-lg border border-input bg-background px-3 py-2"
              >
                <option value="pending">{t("operations.pendingConsent")}</option>
                <option value="consented">{t("operations.consented")}</option>
                <option value="withdrawn">{t("operations.withdrawn")}</option>
              </select>
            </label>
            <p className="text-xs text-muted-foreground">{t("operations.privacyHint")}</p>
            <button
              disabled={busy || !crafts.length}
              className="rounded-lg bg-primary px-4 py-2 font-semibold text-primary-foreground disabled:opacity-60"
            >
              {t("operations.saveArtisan")}
            </button>
          </form>
          <div className="space-y-3">
            <h2 className="font-heading text-2xl">{t("operations.artisanRecords")}</h2>
            {artisans.map((artisan) => (
              <article key={artisan.id} className="rounded-xl border border-border bg-card p-4">
                <h3 className="font-semibold">{artisan.display_name}</h3>
                <p className="text-sm text-muted-foreground">
                  {artisan.village} ·{" "}
                  {crafts.find((craft) => craft.id === artisan.craft_id)?.name ?? artisan.craft_id}
                </p>
                <p className="text-xs">
                  {t("operations.consent")}: {t(`operations.${artisan.consent_status}`)}
                </p>
              </article>
            ))}
            {!artisans.length && (
              <p className="text-sm text-muted-foreground">{t("operations.noArtisans")}</p>
            )}
          </div>
        </div>
      )}

      {page === "products" && session.role === "ngo" && (
        <div className="space-y-8">
          <form
            onSubmit={onCreateProduct}
            className="grid gap-4 rounded-xl border border-border bg-card p-5 sm:grid-cols-2 lg:grid-cols-3"
          >
            <h2 className="font-heading text-2xl sm:col-span-2 lg:col-span-3">
              {t("operations.addProduct")}
            </h2>
            <label className="block space-y-1 text-sm">
              {t("operations.productTitle")}
              <input
                required
                maxLength={160}
                value={productForm.title}
                onChange={(e) => setProductForm({ ...productForm, title: e.target.value })}
                className="w-full rounded-lg border border-input bg-background px-3 py-2"
              />
            </label>
            <label className="block space-y-1 text-sm">
              {t("operations.artisan")}
              <select
                required
                value={productForm.artisan_id}
                onChange={(e) => {
                  const selected = artisans.find((item) => item.id === e.target.value);
                  setProductForm({
                    ...productForm,
                    artisan_id: e.target.value,
                    craft_id: selected?.craft_id ?? productForm.craft_id,
                  });
                }}
                className="w-full rounded-lg border border-input bg-background px-3 py-2"
              >
                <option value="">{t("operations.chooseArtisan")}</option>
                {artisans.map((artisan) => (
                  <option key={artisan.id} value={artisan.id}>
                    {artisan.display_name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1 text-sm">
              {t("operations.craft")}
              <select
                required
                value={productForm.craft_id}
                onChange={(e) => setProductForm({ ...productForm, craft_id: e.target.value })}
                className="w-full rounded-lg border border-input bg-background px-3 py-2"
              >
                <option value="">{t("operations.chooseCraft")}</option>
                {crafts.map((craft) => (
                  <option key={craft.id} value={craft.id}>
                    {craft.name}
                  </option>
                ))}
              </select>
            </label>
            {(
              [
                ["materials", t("operations.materials")],
                ["hours", t("operations.hours")],
                ["rate", t("operations.hourlyRate")],
                ["ngo_cost", t("operations.ngoCost")],
                ["shipping", t("operations.shipping")],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="block space-y-1 text-sm">
                {label}
                <input
                  required
                  type="number"
                  min="0"
                  step="0.01"
                  value={productForm[key]}
                  onChange={(e) => setProductForm({ ...productForm, [key]: e.target.value })}
                  className="w-full rounded-lg border border-input bg-background px-3 py-2"
                />
              </label>
            ))}
            <label className="block space-y-1 text-sm">
              {t("operations.dateMade")}
              <input
                type="date"
                value={productForm.made_on}
                onChange={(e) => setProductForm({ ...productForm, made_on: e.target.value })}
                className="w-full rounded-lg border border-input bg-background px-3 py-2"
              />
            </label>
            <label className="block space-y-1 text-sm sm:col-span-2">
              {t("operations.description")}
              <textarea
                maxLength={4000}
                value={productForm.description}
                onChange={(e) => setProductForm({ ...productForm, description: e.target.value })}
                className="w-full rounded-lg border border-input bg-background px-3 py-2"
                rows={2}
              />
            </label>
            <p className="text-xs text-muted-foreground sm:col-span-2 lg:col-span-3">
              {t("operations.wagePriceHint")}
            </p>
            <button
              disabled={busy || !artisans.length}
              className="w-fit rounded-lg bg-primary px-4 py-2 font-semibold text-primary-foreground disabled:opacity-60"
            >
              {t("operations.saveProduct")}
            </button>
          </form>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-heading text-2xl">{t("operations.productTags")}</h2>
            <button
              onClick={() => window.print()}
              className="rounded-lg border border-input px-4 py-2 text-sm font-semibold"
            >
              {t("operations.printTags")}
            </button>
          </div>
          <div className="print-area grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {products.map((product) => (
              <ProductTag key={product.id} product={product} />
            ))}
          </div>
        </div>
      )}

      {page === "products" && session.role === "artisan" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-heading text-2xl">{t("operations.myProducts")}</h2>
            <button
              onClick={() => window.print()}
              className="rounded-lg border border-input px-4 py-2 text-sm font-semibold"
            >
              {t("operations.printTags")}
            </button>
          </div>
          <div className="print-area grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {products.map((product) => (
              <ProductTag key={product.id} product={product} />
            ))}
          </div>
          {!products.length && (
            <p className="text-sm text-muted-foreground">{t("operations.noProducts")}</p>
          )}
        </div>
      )}

      {page === "review" && session.role === "admin" && (
        <div className="space-y-4">
          <h2 className="font-heading text-2xl">{t("operations.pendingProducts")}</h2>
          {(queue?.products ?? []).map((product) => {
            const checklist = checks[product.id] ?? {};
            const items = ["craft_claim", "evidence", "price", "consent"] as const;
            return (
              <article
                key={product.id}
                className="space-y-4 rounded-xl border border-border bg-card p-5"
              >
                <div>
                  <h3 className="font-semibold">{product.title}</h3>
                  <p className="text-sm text-muted-foreground">
                    {product.id} · {formatMoney(priceOf(product).total)} ·{" "}
                    {t(`status.${product.status}`)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-4">
                  {items.map((item) => (
                    <label key={item} className="inline-flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={checklist[item] ?? false}
                        onChange={(e) =>
                          setChecks((old) => ({
                            ...old,
                            [product.id]: { ...old[product.id], [item]: e.target.checked },
                          }))
                        }
                      />
                      {t(`operations.check_${item}`)}
                    </label>
                  ))}
                </div>
                <button
                  disabled={busy || !items.every((item) => checklist[item])}
                  onClick={() => void approveProduct(product.id)}
                  className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
                >
                  {t("operations.approveProduct")}
                </button>
              </article>
            );
          })}
          {!queue?.products.length && (
            <p className="text-sm text-muted-foreground">{t("operations.noPendingProducts")}</p>
          )}
          <h2 className="pt-6 font-heading text-2xl">{t("operations.allProducts")}</h2>
          {adminProducts.map((product) => (
            <article
              key={product.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4"
            >
              <div>
                <h3 className="font-semibold">{product.title}</h3>
                <p className="text-sm text-muted-foreground">
                  {product.id} · {product.status}
                </p>
              </div>
              {product.status === "VERIFIED" && (
                <button
                  disabled={busy}
                  onClick={() => void revokeProduct(product.id)}
                  className="rounded-lg border border-destructive px-3 py-2 text-sm font-semibold text-destructive"
                >
                  {t("operations.revokeProduct")}
                </button>
              )}
            </article>
          ))}
        </div>
      )}

      {page === "reports" && session.role === "admin" && (
        <div className="space-y-3">
          <h2 className="font-heading text-2xl">{t("operations.counterfeitReports")}</h2>
          {reports.map((report) => (
            <article
              key={report.id}
              className="space-y-3 rounded-xl border border-border bg-card p-5"
            >
              <div className="flex flex-wrap justify-between gap-2">
                <strong>
                  {t(
                    `pages.report.${report.category === "counterfeit" ? "catCounterfeit" : report.category === "inaccuracy" ? "catInaccuracy" : report.category === "consent" ? "catConsent" : "catOther"}`,
                  )}
                </strong>
                <span className="text-sm">{report.status}</span>
              </div>
              <p className="text-sm">{report.description}</p>
              <p className="text-xs text-muted-foreground">
                {report.product_id ?? t("operations.unknownProduct")} · {report.created_at}
              </p>
              {report.status === "NEW" && (
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => void decideReport(report.id, "REVIEWED")}
                    className="rounded-lg border border-input px-3 py-2 text-sm"
                  >
                    {t("operations.markReviewed")}
                  </button>
                  <button
                    onClick={() => void decideReport(report.id, "CONFIRMED_FAKE")}
                    className="rounded-lg bg-destructive px-3 py-2 text-sm font-semibold text-white"
                  >
                    {t("operations.confirmFake")}
                  </button>
                  <button
                    onClick={() => void decideReport(report.id, "DISMISSED")}
                    className="rounded-lg border border-input px-3 py-2 text-sm"
                  >
                    {t("operations.dismissReport")}
                  </button>
                </div>
              )}
              {report.status === "REVIEWED" && (
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => void decideReport(report.id, "CONFIRMED_FAKE")}
                    className="rounded-lg bg-destructive px-3 py-2 text-sm font-semibold text-white"
                  >
                    {t("operations.confirmFake")}
                  </button>
                  <button
                    onClick={() => void decideReport(report.id, "DISMISSED")}
                    className="rounded-lg border border-input px-3 py-2 text-sm"
                  >
                    {t("operations.dismissReport")}
                  </button>
                </div>
              )}
            </article>
          ))}
          {!reports.length && (
            <p className="text-sm text-muted-foreground">{t("operations.noReports")}</p>
          )}
        </div>
      )}

      {page === "audit" && session.role === "admin" && (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-border bg-muted/50">
              <tr>
                {["time", "actor", "action", "target", "detail"].map((item) => (
                  <th key={item} className="p-3 font-semibold">
                    {t(`operations.audit_${item}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {audit.map((entry) => (
                <tr key={entry.id} className="border-b border-border/60">
                  <td className="p-3">{entry.ts}</td>
                  <td className="p-3">
                    {entry.actor} · {entry.actor_role}
                  </td>
                  <td className="p-3">{entry.action}</td>
                  <td className="p-3">
                    {entry.target_type} · {entry.target_id}
                  </td>
                  <td className="max-w-sm truncate p-3" title={entry.detail ?? ""}>
                    {entry.detail ?? "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!audit.length && (
            <p className="p-4 text-sm text-muted-foreground">{t("operations.noAudit")}</p>
          )}
        </div>
      )}

      {page === "accounts" && session.role === "admin" && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          <form
            onSubmit={onCreateArtisanAccount}
            className="space-y-4 rounded-xl border border-border bg-card p-5"
          >
            <h2 className="font-heading text-2xl">{t("operations.provisionArtisanAccount")}</h2>
            <label className="block space-y-1 text-sm">
              {t("operations.artisan")}
              <select
                required
                value={accountForm.artisan_id}
                onChange={(e) => setAccountForm({ ...accountForm, artisan_id: e.target.value })}
                className="w-full rounded-lg border border-input bg-background px-3 py-2"
              >
                <option value="">{t("operations.chooseArtisan")}</option>
                {adminArtisans
                  .filter(
                    (artisan) => artisan.consent_status === "consented" && !artisan.has_account,
                  )
                  .map((artisan) => (
                    <option key={artisan.id} value={artisan.id}>
                      {artisan.display_name} · {artisan.id}
                    </option>
                  ))}
              </select>
            </label>
            <label className="block space-y-1 text-sm">
              {t("operations.username")}
              <input
                required
                minLength={3}
                maxLength={60}
                pattern="[A-Za-z0-9._-]+"
                value={accountForm.username}
                onChange={(e) => setAccountForm({ ...accountForm, username: e.target.value })}
                className="w-full rounded-lg border border-input bg-background px-3 py-2"
              />
            </label>
            <label className="block space-y-1 text-sm">
              {t("operations.temporaryPassword")}
              <input
                required
                type="password"
                minLength={12}
                maxLength={200}
                autoComplete="new-password"
                value={accountForm.password}
                onChange={(e) => setAccountForm({ ...accountForm, password: e.target.value })}
                className="w-full rounded-lg border border-input bg-background px-3 py-2"
              />
            </label>
            <p className="text-xs text-muted-foreground">{t("operations.accountPrivacy")}</p>
            <button
              disabled={busy || !accountForm.artisan_id}
              className="rounded-lg bg-primary px-4 py-2 font-semibold text-primary-foreground disabled:opacity-60"
            >
              {t("operations.createArtisanAccount")}
            </button>
          </form>
          <section className="space-y-3">
            <h2 className="font-heading text-2xl">{t("operations.accountEligibleArtisans")}</h2>
            {adminArtisans.map((artisan) => (
              <article key={artisan.id} className="rounded-xl border border-border bg-card p-4">
                <h3 className="font-semibold">{artisan.display_name}</h3>
                <p className="text-sm text-muted-foreground">
                  {artisan.id} · {artisan.consent_status} ·{" "}
                  {artisan.has_account ? t("operations.accountExists") : t("operations.noAccount")}
                </p>
              </article>
            ))}
          </section>
        </div>
      )}

      {page === "ai" && (
        <AiWorkspace
          session={session}
          products={session.role === "admin" ? adminProducts : products}
          crafts={crafts}
        />
      )}
    </section>
  );
}
