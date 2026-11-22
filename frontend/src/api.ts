/**
 * The ONLY data access module. Pages must never import src/data/*.json directly.
 * Mock mode filters out anything whose consent_status is not "consented".
 * Set USE_REAL_API = true to fetch from GET /api/* instead.
 */
import craftsData from "./data/crafts.json";
import artisansData from "./data/artisans.json";
import ngosData from "./data/ngos.json";
import productsData from "./data/products.json";
import type {
  Artisan,
  ConsentStatus,
  Craft,
  Ngo,
  PriceInput,
  PriceResult,
  Product,
  VerifyResult,
} from "./types";

export * from "./types";

export const USE_REAL_API = import.meta.env["VITE_USE_REAL_API"]
  ? import.meta.env["VITE_USE_REAL_API"] !== "false"
  : import.meta.env.MODE !== "test";

// Empty by default: same-origin production deployments and the Vite dev proxy.
// Set VITE_API_BASE_URL when the API is hosted on a separate origin.
const API_BASE = (import.meta.env["VITE_API_BASE_URL"] ?? "").replace(/\/$/, "");
const OPERATIONS_SESSION_KEY = "trifair.operations.session";

export interface OperationsSession {
  access_token: string;
  token_type: "bearer";
  role: "admin" | "ngo" | "artisan";
  ngo_id: string | null;
  artisan_id: string | null;
  expires_in_hours: number;
}

export interface OperationsDashboard {
  artisan_earnings_paid: number;
  products_sold: number;
  artisans_supported: number;
  products_listed: number;
  verifications_by_region: { region: string; verifications: number }[];
}

export interface ImpactSummary {
  artisan_earnings_paid: number;
  artisans_supported: number;
  sample_data: boolean;
}

export interface OperationsReport {
  id: string;
  product_id: string | null;
  category: string;
  description: string;
  status: string;
  created_at: string;
}

export interface ArtisanPortal {
  artisan: Artisan;
  products: Product[];
  orders: {
    id: string;
    product_id: string;
    quantity: number;
    total: number;
    status: string;
    payment_status: string;
    created_at: string;
  }[];
  payouts: {
    id: string;
    artisan_id: string;
    order_id: string | null;
    amount: number;
    status: string;
    paid_on: string | null;
  }[];
}

export function getOperationsSession(): OperationsSession | null {
  if (typeof window === "undefined") return null;
  const raw = window.sessionStorage.getItem(OPERATIONS_SESSION_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as OperationsSession;
  } catch {
    window.sessionStorage.removeItem(OPERATIONS_SESSION_KEY);
    return null;
  }
}

export function clearOperationsSession() {
  if (typeof window !== "undefined") window.sessionStorage.removeItem(OPERATIONS_SESSION_KEY);
}

export async function operationsLogin(
  username: string,
  password: string,
): Promise<OperationsSession> {
  const session = (await get("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  })) as OperationsSession;
  if (typeof window !== "undefined") {
    window.sessionStorage.setItem(OPERATIONS_SESSION_KEY, JSON.stringify(session));
  }
  return session;
}

async function operationsRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const session = getOperationsSession();
  if (!session) throw new Error("Please sign in to continue.");
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init.headers,
      Authorization: `Bearer ${session.access_token}`,
    },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const message = typeof body?.detail === "string" ? body.detail : `${response.status}`;
    if (response.status === 401) clearOperationsSession();
    throw new Error(`Operations request failed: ${message}`);
  }
  return (await response.json()) as T;
}

export const getOperationsDashboard = () =>
  operationsRequest<OperationsDashboard>("/api/operations/dashboard");

export const getManagedArtisans = () => operationsRequest<Artisan[]>("/api/ngo/artisans");

export const getAdminArtisans = () =>
  operationsRequest<
    {
      id: string;
      display_name: string;
      ngo_id: string;
      craft_id: string;
      consent_status: string;
      has_account: boolean;
    }[]
  >("/api/admin/artisans");

export const createArtisanAccount = (artisanId: string, username: string, password: string) =>
  operationsRequest<{ id: string; username: string; role: "artisan" }>(
    `/api/admin/artisans/${encodeURIComponent(artisanId)}/account`,
    { method: "POST", body: JSON.stringify({ username, password }) },
  );

export const getArtisanPortal = () => operationsRequest<ArtisanPortal>("/api/artisan/portal");

export const createManagedArtisan = (body: {
  display_name: string;
  village: string;
  craft_id: string;
  story: string;
  years_experience: number | null;
  consent_status: ConsentStatus;
  story_consent_status: ConsentStatus;
  photo_consent_status: ConsentStatus;
}) =>
  operationsRequest<Artisan>("/api/ngo/artisans", {
    method: "POST",
    body: JSON.stringify(body),
  });

export const getManagedProducts = () => operationsRequest<Product[]>("/api/ngo/products");

export const createManagedProduct = (body: {
  artisan_id: string;
  craft_id: string;
  title: string;
  description: string;
  materials: number;
  hours: number;
  rate: number;
  ngo_cost: number;
  shipping: number;
  made_on: string | null;
}) =>
  operationsRequest<Product>("/api/ngo/products", {
    method: "POST",
    body: JSON.stringify(body),
  });

export const getAdminQueue = () =>
  operationsRequest<{
    ngos: { id: string; name: string; region: string }[];
    products: Product[];
    price_reviews: {
      product_id: string;
      title: string;
      listed_price: number;
      calculated_total: number;
    }[];
  }>("/api/admin/queue");

export const getAdminProducts = () => operationsRequest<Product[]>("/api/admin/products");

export const getOperationsScanAlerts = () =>
  operationsRequest<
    { product_id: string; scans: number; window_hours: number; threshold: number }[]
  >("/api/admin/scan-alerts");

export const revokeManagedProduct = (productId: string, reason: string) =>
  operationsRequest<{ id: string; type: string; status: string }>(
    `/api/admin/revoke/${encodeURIComponent(productId)}`,
    { method: "POST", body: JSON.stringify({ type: "product", reason }) },
  );

export const approveManagedProduct = (productId: string) =>
  operationsRequest<{ id: string; status: string }>(
    `/api/admin/approve/${encodeURIComponent(productId)}`,
    {
      method: "POST",
      body: JSON.stringify({
        type: "product",
        checklist: { craft_claim: true, evidence: true, price: true, consent: true },
      }),
    },
  );

export const getOperationsAudit = () =>
  operationsRequest<
    {
      id: number;
      ts: string;
      actor: string;
      actor_role: string;
      action: string;
      target_type: string;
      target_id: string;
      detail: string | null;
    }[]
  >("/api/admin/audit?limit=100");

export const getOperationsReports = () =>
  operationsRequest<OperationsReport[]>("/api/admin/reports");

export const decideOperationsReport = (
  reportId: string,
  status: "REVIEWED" | "CONFIRMED_FAKE" | "DISMISSED",
) =>
  operationsRequest<{ id: string; status: string }>(
    `/api/admin/reports/${encodeURIComponent(reportId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ status }),
    },
  );

export async function submitCounterfeitReport(body: {
  token: string;
  category: "counterfeit" | "inaccuracy" | "consent" | "other";
  description: string;
}) {
  if (!USE_REAL_API) {
    throw new Error("Report submission is unavailable until the connected API is enabled.");
  }
  const response = await fetch(`${API_BASE}/api/reports`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const message = typeof data?.detail === "string" ? data.detail : `${response.status}`;
    throw new Error(`Report submission failed: ${message}`);
  }
  return (await response.json()) as { id: string; status: string; message: string };
}

async function get<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, init);
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const message = typeof body?.detail === "string" ? body.detail : `${res.status}`;
    throw new Error(`${init?.method ?? "GET"} ${path} failed: ${message}`);
  }
  return (await res.json()) as T;
}
async function getOrNull<T>(path: string): Promise<T | null> {
  const res = await fetch(`${API_BASE}${path}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GET ${path} failed: ${res.status}`);
  return (await res.json()) as T;
}

const ok = (s: string) => s === "consented";
const crafts = () => (craftsData as Craft[]).filter((c) => ok(c.consent_status));
const ngos = () => (ngosData as Ngo[]).filter((n) => ok(n.consent_status));
const artisans = () => {
  const n = new Set(ngos().map((x) => x.id));
  return (artisansData as Artisan[]).filter((a) => ok(a.consent_status) && n.has(a.ngo_id));
};
/** A product is visible only if its artisan and craft are consented. */
const products = () => {
  const a = new Set(artisans().map((x) => x.id));
  const c = new Set(crafts().map((x) => x.id));
  return (productsData as Product[]).filter((p) => a.has(p.artisan_id) && c.has(p.craft_id));
};

export async function getCrafts(): Promise<Craft[]> {
  return USE_REAL_API ? get("/api/crafts") : crafts();
}
export async function getCraft(id: string): Promise<Craft | null> {
  return USE_REAL_API
    ? getOrNull(`/api/crafts/${encodeURIComponent(id)}`)
    : (crafts().find((c) => c.id === id) ?? null);
}
export async function getArtisans(): Promise<Artisan[]> {
  return USE_REAL_API ? get("/api/artisans") : artisans();
}
export async function getArtisan(id: string): Promise<Artisan | null> {
  return USE_REAL_API
    ? getOrNull(`/api/artisans/${encodeURIComponent(id)}`)
    : (artisans().find((a) => a.id === id) ?? null);
}
export async function getProducts(): Promise<Product[]> {
  return USE_REAL_API ? get("/api/products") : products();
}
export async function getImpactSummary(): Promise<ImpactSummary> {
  return USE_REAL_API
    ? get("/api/impact")
    : { artisan_earnings_paid: 0, artisans_supported: artisans().length, sample_data: true };
}
export async function getProduct(id: string): Promise<Product | null> {
  return USE_REAL_API
    ? getOrNull(`/api/products/${encodeURIComponent(id)}`)
    : (products().find((p) => p.id === id) ?? null);
}

const NOT_FOUND: VerifyResult = {
  state: "NOT_FOUND",
  artisan: null,
  village: null,
  ngo: null,
  verified_on: null,
  labels: [],
};

export async function verifyToken(token: string): Promise<VerifyResult> {
  if (token === "TF-EXPIRED-001") {
    return {
      ...NOT_FOUND,
      state: "EXPIRED",
      message: "This demo verification code has expired.",
    };
  }
  if (USE_REAL_API) return get(`/api/verify/${encodeURIComponent(token)}`);
  const p = products().find((x) => x.qr_token === token);
  if (!p) return NOT_FOUND;
  const a = artisans().find((x) => x.id === p.artisan_id);
  const n = ngos().find((x) => x.id === a?.ngo_id);
  if (!a || !n) return NOT_FOUND;
  return {
    state: p.status,
    artisan: a.display_name,
    village: a.village,
    ngo: n.name,
    verified_on: p.verified_on,
    labels: p.labels,
    product_id: p.id,
    product_name: p.title,
    product_images: p.images,
    product_craft_id: p.craft_id,
    made_on: p.made_on ?? null,
    hours_worked: p.hours,
  };
}

/** Single source of truth for prices. total = materials + hours*rate + ngo + shipping + fee. */
export function priceCalc({ materials, hours, rate, ngo, shipping, fee }: PriceInput): PriceResult {
  const labour = hours * rate;
  const artisan_share = materials + labour;
  const total = artisan_share + ngo + shipping + fee;
  const artisan_pct = total > 0 ? Math.round((artisan_share / total) * 1000) / 10 : 0;
  return {
    components: { materials, labour, ngo, shipping, fee },
    total,
    artisan_share,
    artisan_pct,
  };
}

/** Maps a Product's fields to priceCalc input. */
export const priceOf = (p: Product) =>
  priceCalc({
    materials: p.materials,
    hours: p.hours,
    rate: p.rate,
    ngo: p.ngo_cost,
    shipping: p.shipping,
    fee: p.platform_fee,
  });

export function formatPrice(amount: number, lang: string, currency = "INR") {
  return new Intl.NumberFormat(lang === "hi" ? "hi-IN" : "en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(amount);
}
