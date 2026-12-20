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
  AdminAuditRow,
  AdminArtisanRemovalInput,
  AdminArtisanRemovalPreview,
  AdminArtisanAccountLinkInput,
  AdminProductArtisanLinkInput,
  AdminOverview,
  AdminQueue,
  ArtisanConsent,
  ArtisanConsentDecision,
  ArtisanEligibleNgo,
  ArtisanNgoRelationship,
  AiCraftRecognitionResponse,
  AiFairPriceExplanationResponse,
  AiListingDraftResponse,
  AiNgoSummaryResponse,
  ArtisanOrder,
  ArtisanPayout,
  ArtisanProduct,
  ArtisanProfile,
  ArtisanRegistrationInput,
  ArtisanRegistrationResponse,
  Craft,
  LoginInput,
  LoginResponse,
  Ngo,
  NgoArtisan,
  NgoOrder,
  NgoPayout,
  NgoProduct,
  NgoProductCreateInput,
  NgoProductUpdateInput,
  PriceInput,
  PriceResult,
  Product,
  PublicOrderResult,
  ScanAlert,
  VaultDesign,
  VaultDesignInput,
  VaultLicence,
  VaultLicenceRequest,
  VerifyResult,
} from "./types";
import { clearAuthSession, getAuthSession } from "./lib/auth-session";

export * from "./types";

export const USE_REAL_API = import.meta.env["VITE_USE_REAL_API"]
  ? import.meta.env["VITE_USE_REAL_API"] !== "false"
  : import.meta.env.MODE !== "test";

// Empty by default: same-origin production deployments and the Vite dev proxy.
// Set VITE_API_BASE_URL when the API is hosted on a separate origin.
const API_BASE = (import.meta.env["VITE_API_BASE_URL"] ?? "").replace(/\/$/, "");

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`);
  if (!res.ok) throw new Error(`GET ${path} failed: ${res.status}`);
  return (await res.json()) as T;
}
async function getOrNull<T>(path: string): Promise<T | null> {
  const res = await fetch(`${API_BASE}${path}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GET ${path} failed: ${res.status}`);
  return (await res.json()) as T;
}

export async function createArtisanProduct(
  input: Omit<NgoProductCreateInput, "artisan_id" | "craft_id">,
): Promise<NgoProduct> {
  return protectedApiFetch<NgoProduct>("/api/artisan/products", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export class AuthApiError extends Error {
  status: number;
  detail: string | null;

  constructor(status: number, detail: string | null = null) {
    super(detail ?? `Authentication request failed: ${status}`);
    this.name = "AuthApiError";
    this.status = status;
    this.detail = detail;
  }
}

export class UnauthorizedApiError extends AuthApiError {
  constructor(detail: string | null = null) {
    super(401, detail);
    this.name = "UnauthorizedApiError";
  }
}

export class ForbiddenApiError extends AuthApiError {
  constructor(detail: string | null = null) {
    super(403, detail);
    this.name = "ForbiddenApiError";
  }
}

export async function login(input: LoginInput): Promise<LoginResponse> {
  const res = await fetch(`${API_BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });

  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }

  if (!res.ok) {
    const detail =
      body && typeof body === "object" && "detail" in body
        ? String((body as { detail: unknown }).detail)
        : null;
    throw new AuthApiError(res.status, detail);
  }

  const response = body as LoginResponse | null;
  if (
    !response ||
    typeof response.access_token !== "string" ||
    !["admin", "ngo", "artisan"].includes(response.role) ||
    typeof response.expires_in_hours !== "number"
  ) {
    throw new AuthApiError(0, "The login response was invalid.");
  }
  if (response.role === "artisan" && typeof response.artisan_id !== "string") {
    throw new AuthApiError(0, "The login response was missing the Artisan profile.");
  }
  return response;
}

export async function registerArtisanAccount(
  input: ArtisanRegistrationInput,
): Promise<ArtisanRegistrationResponse> {
  const res = await fetch(`${API_BASE}/api/auth/artisan/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) {
    const detail =
      body && typeof body === "object" && "detail" in body
        ? String((body as { detail: unknown }).detail)
        : null;
    throw new AuthApiError(res.status, detail);
  }
  const response = body as ArtisanRegistrationResponse | null;
  if (!response || response.status !== "PENDING" || typeof response.message !== "string") {
    throw new AuthApiError(0, "The registration response was invalid.");
  }
  return response;
}

export async function protectedApiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const session = getAuthSession();
  const headers = new Headers(init.headers);
  if (session) headers.set("Authorization", `Bearer ${session.accessToken}`);

  const res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }

  if (res.status === 401) {
    clearAuthSession();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("trifair:unauthorized"));
    }
    const detail =
      body && typeof body === "object" && "detail" in body
        ? String((body as { detail: unknown }).detail)
        : null;
    throw new UnauthorizedApiError(detail);
  }
  if (res.status === 403) {
    const detail =
      body && typeof body === "object" && "detail" in body
        ? String((body as { detail: unknown }).detail)
        : null;
    throw new ForbiddenApiError(detail);
  }
  if (!res.ok) {
    const detail =
      body && typeof body === "object" && "detail" in body
        ? String((body as { detail: unknown }).detail)
        : null;
    throw new AuthApiError(res.status, detail);
  }

  return body as T;
}

export async function getNgoArtisans(): Promise<NgoArtisan[]> {
  return protectedApiFetch<NgoArtisan[]>("/api/ngo/artisans");
}

export async function getArtisanProfile(): Promise<ArtisanProfile> {
  return protectedApiFetch<ArtisanProfile>("/api/artisan/me");
}

export async function getArtisanConsent(): Promise<ArtisanConsent> {
  return protectedApiFetch<ArtisanConsent>("/api/artisan/consent");
}

export async function updateArtisanConsent(
  decision: ArtisanConsentDecision,
): Promise<ArtisanConsent> {
  return protectedApiFetch<ArtisanConsent>("/api/artisan/consent", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ decision }),
  });
}

export async function getArtisanEligibleNgos(): Promise<ArtisanEligibleNgo[]> {
  return protectedApiFetch<ArtisanEligibleNgo[]>("/api/artisan/eligible-ngos");
}

export async function getArtisanNgoRelationships(): Promise<ArtisanNgoRelationship[]> {
  return protectedApiFetch<ArtisanNgoRelationship[]>("/api/artisan/ngo-relationships");
}

export async function updateArtisanNgoRelationship(
  ngoId: string,
  decision: "grant" | "revoke",
): Promise<{ artisan_id: string; ngo_id: string; status: "ACTIVE" | "REVOKED" }> {
  return protectedApiFetch("/api/artisan/ngo-relationships", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ngo_id: ngoId, decision }),
  });
}

export async function updateArtisanProfile(input: {
  display_name?: string;
  village?: string;
  story?: string;
}): Promise<ArtisanProfile> {
  return protectedApiFetch<ArtisanProfile>("/api/artisan/me", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function getArtisanProducts(): Promise<ArtisanProduct[]> {
  return protectedApiFetch<ArtisanProduct[]>("/api/artisan/products");
}

export async function getArtisanProduct(productId: string): Promise<ArtisanProduct> {
  return protectedApiFetch<ArtisanProduct>(
    `/api/artisan/products/${encodeURIComponent(productId)}`,
  );
}

export async function getArtisanOrders(): Promise<ArtisanOrder[]> {
  return protectedApiFetch<ArtisanOrder[]>("/api/artisan/orders");
}

export async function getArtisanOrder(orderId: string): Promise<ArtisanOrder> {
  return protectedApiFetch<ArtisanOrder>(`/api/artisan/orders/${encodeURIComponent(orderId)}`);
}

export async function getArtisanPayouts(): Promise<ArtisanPayout[]> {
  return protectedApiFetch<ArtisanPayout[]>("/api/artisan/payouts");
}

export async function getArtisanPayout(payoutId: string): Promise<ArtisanPayout> {
  return protectedApiFetch<ArtisanPayout>(`/api/artisan/payouts/${encodeURIComponent(payoutId)}`);
}

export async function createNgoArtisan(input: {
  display_name: string;
  village: string;
  craft_id: string;
  story?: string;
  endorsed_by?: string | null;
}): Promise<NgoArtisan> {
  return protectedApiFetch<NgoArtisan>("/api/ngo/artisans", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function getNgoProducts(): Promise<NgoProduct[]> {
  return protectedApiFetch<NgoProduct[]>("/api/ngo/products");
}

export async function createNgoProduct(input: NgoProductCreateInput): Promise<NgoProduct> {
  return protectedApiFetch<NgoProduct>("/api/ngo/products", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updateNgoProduct(
  productId: string,
  input: NgoProductUpdateInput,
): Promise<NgoProduct> {
  return protectedApiFetch<NgoProduct>(`/api/ngo/products/${encodeURIComponent(productId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function getNgoOrders(): Promise<NgoOrder[]> {
  return protectedApiFetch<NgoOrder[]>("/api/ngo/orders");
}

export async function updateNgoOrderStatus(
  orderId: string,
  status: NgoOrder["status"],
): Promise<NgoOrder> {
  return protectedApiFetch<NgoOrder>(`/api/orders/${encodeURIComponent(orderId)}/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });
}

export async function getNgoPayouts(): Promise<NgoPayout[]> {
  return protectedApiFetch<NgoPayout[]>("/api/ngo/payouts");
}

export async function updateNgoPayout(
  payoutId: string,
  input: { status: "PENDING" | "READY" | "PAID"; bank_reference?: string | null },
): Promise<NgoPayout> {
  return protectedApiFetch<NgoPayout>(`/api/ngo/payouts/${encodeURIComponent(payoutId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function getAdminQueue(): Promise<AdminQueue> {
  return protectedApiFetch<AdminQueue>("/api/admin/queue");
}

export async function getAdminArtisanRemovalPreview(): Promise<AdminArtisanRemovalPreview> {
  return protectedApiFetch<AdminArtisanRemovalPreview>(
    "/api/admin/artisan-removal/preview",
  );
}

export async function archiveAdminArtisanRecords(
  input: AdminArtisanRemovalInput,
): Promise<{
  archived: boolean;
  artisan_ids: string[];
  account_ids: string[];
  product_ids: string[];
  preserved_order_ids: string[];
  preserved_payout_ids: string[];
  audit_chain: { ok: boolean };
}> {
  return protectedApiFetch("/api/admin/artisan-removal/archive", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function getAdminOverview(): Promise<AdminOverview> {
  return protectedApiFetch<AdminOverview>("/api/admin/overview");
}

export async function approveAdminTarget(
  targetId: string,
  input: {
    type: "ngo" | "product" | "artisan_account";
    reason?: string;
    checklist?: Record<string, boolean>;
  },
): Promise<{ id: string; status: string }> {
  return protectedApiFetch<{ id: string; status: string }>(
    `/api/admin/approve/${encodeURIComponent(targetId)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
}

export async function linkAdminArtisanAccount(
  accountId: string,
  input: AdminArtisanAccountLinkInput,
): Promise<{ id: string; artisan_id: string; status: string }> {
  return protectedApiFetch<{ id: string; artisan_id: string; status: string }>(
    `/api/admin/artisan-accounts/${encodeURIComponent(accountId)}/link`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
}

export async function reconcileAdminProductArtisan(
  productId: string,
  input: AdminProductArtisanLinkInput,
): Promise<NgoProduct> {
  return protectedApiFetch<NgoProduct>(
    `/api/admin/products/${encodeURIComponent(productId)}/artisan-link`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
}

export async function revokeAdminTarget(
  targetId: string,
  input: { type: "product" | "artisan" | "ngo" | "artisan_account"; reason: string },
): Promise<{ id: string; type: string; status: string }> {
  return protectedApiFetch<{ id: string; type: string; status: string }>(
    `/api/admin/revoke/${encodeURIComponent(targetId)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
}

export async function getAdminAudit(limit = 100, offset = 0): Promise<AdminAuditRow[]> {
  return protectedApiFetch<AdminAuditRow[]>(`/api/admin/audit?limit=${limit}&offset=${offset}`);
}

export async function verifyAdminAudit(): Promise<{ ok: boolean; first_bad_id: number | null }> {
  return protectedApiFetch<{ ok: boolean; first_bad_id: number | null }>("/api/admin/audit/verify");
}

export async function getAdminScanAlerts(hours = 1): Promise<ScanAlert[]> {
  return protectedApiFetch<ScanAlert[]>(`/api/admin/scan-alerts?hours=${hours}`);
}

export async function getPublicVaultDesigns(): Promise<VaultDesign[]> {
  return get<VaultDesign[]>("/api/vault/designs");
}

export async function getManagedVaultDesigns(): Promise<VaultDesign[]> {
  return protectedApiFetch<VaultDesign[]>("/api/vault/designs/manage");
}

export async function registerVaultDesign(input: VaultDesignInput): Promise<VaultDesign> {
  return protectedApiFetch<VaultDesign>("/api/vault/designs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function getVaultLicences(): Promise<VaultLicence[]> {
  return protectedApiFetch<VaultLicence[]>("/api/vault/licences");
}

export async function requestVaultLicence(input: VaultLicenceRequest): Promise<VaultLicence> {
  const res = await fetch(`${API_BASE}/api/vault/licences`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) {
    const detail =
      body && typeof body === "object" && "detail" in body
        ? String((body as { detail: unknown }).detail)
        : null;
    throw new AuthApiError(res.status, detail);
  }
  return body as VaultLicence;
}

export async function decideVaultLicence(
  licenceId: string,
  input: { status: "APPROVED" | "DECLINED"; fee?: number },
): Promise<VaultLicence> {
  return protectedApiFetch<VaultLicence>(`/api/vault/licences/${encodeURIComponent(licenceId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export class PriceApiError extends Error {
  status: number;
  detail: string | null;

  constructor(status: number, detail: string | null = null) {
    super(detail ?? `POST /api/price/calc failed: ${status}`);
    this.name = "PriceApiError";
    this.status = status;
    this.detail = detail;
  }
}

export async function calculateFairPrice(
  input: PriceInput,
  signal?: AbortSignal,
): Promise<PriceResult> {
  const res = await fetch(`${API_BASE}/api/price/calc`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    ...(signal ? { signal } : {}),
  });

  if (!res.ok) {
    let detail: string | null = null;
    try {
      const body = (await res.json()) as { detail?: string };
      detail = typeof body.detail === "string" ? body.detail : null;
    } catch {
      detail = null;
    }
    throw new PriceApiError(res.status, detail);
  }

  return (await res.json()) as PriceResult;
}

export async function recognizeCraftImage(imageData: string): Promise<AiCraftRecognitionResponse> {
  return protectedApiFetch<AiCraftRecognitionResponse>("/api/ai/craft-recognition", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ image_data: imageData }),
  });
}

export async function generateAiListingDraft(input: {
  artisan_id?: string;
  materials: string;
  techniques: string;
  product_notes: string;
}): Promise<AiListingDraftResponse> {
  return protectedApiFetch<AiListingDraftResponse>("/api/ai/listing-draft", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function generateAiNgoSummary(): Promise<AiNgoSummaryResponse> {
  return protectedApiFetch<AiNgoSummaryResponse>("/api/ai/ngo-summary", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
}

export async function explainFairPriceWithAi(
  input: PriceInput | { product_id: string },
  signal?: AbortSignal,
): Promise<AiFairPriceExplanationResponse> {
  return protectedApiFetch<AiFairPriceExplanationResponse>("/api/ai/fair-price-explanation", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    ...(signal ? { signal } : {}),
  });
}

const ok = (s: string) => s === "consented";
const crafts = () => (craftsData as Craft[]).filter((c) => ok(c.consent_status));
const ngos = () => (ngosData as Ngo[]).filter((n) => ok(n.consent_status));
const artisans = () => {
  const n = new Set(ngos().map((x) => x.id));
  return (artisansData as Artisan[]).filter(
    (a) => ok(a.consent_status) && a.ngo_id !== null && n.has(a.ngo_id),
  );
};
/** A product is visible only if its artisan and craft are consented. */
const products = () => {
  const a = new Set(artisans().map((x) => x.id));
  const c = new Set(crafts().map((x) => x.id));
  return (productsData as Product[]).filter(
    (p) => p.status === "VERIFIED" && a.has(p.artisan_id) && c.has(p.craft_id),
  );
};
const verificationProducts = () => {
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
export async function getProduct(id: string): Promise<Product | null> {
  return USE_REAL_API
    ? getOrNull(`/api/products/${encodeURIComponent(id)}`)
    : (products().find((p) => p.id === id) ?? null);
}

export async function createPublicOrder(
  productId: string,
  quantity: number,
  buyerLabel?: string,
): Promise<PublicOrderResult> {
  const res = await fetch(`${API_BASE}/api/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      product_id: productId,
      quantity,
      buyer_label: buyerLabel ?? null,
    }),
  });

  if (!res.ok) {
    let detail: string | null = null;
    try {
      const body = (await res.json()) as { detail?: string };
      detail = typeof body.detail === "string" ? body.detail : null;
    } catch {
      detail = null;
    }
    throw new AuthApiError(res.status, detail);
  }

  return (await res.json()) as PublicOrderResult;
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
  if (USE_REAL_API) return get(`/api/verify/${encodeURIComponent(token)}`);
  const p = verificationProducts().find((x) => x.qr_token === token);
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
