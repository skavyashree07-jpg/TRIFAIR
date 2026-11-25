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

export interface AiStatus {
  provider: string;
  fallback_available: boolean;
  vision_provider: string;
  sample_data: boolean;
  human_approval_required: boolean;
}

export interface AiListingResult {
  title: string;
  description: string;
  category: string;
  tags: string[];
  photography_suggestions: string[];
  generated: boolean;
  requires_human_approval: boolean;
  disclaimer: string;
  provider?: string;
  fallback_used?: boolean;
  interaction_id?: string;
}

export interface AiNgoSummary {
  summary: string;
  priority_actions: string[];
  generated: boolean;
  requires_human_approval: boolean;
  provider?: string;
  fallback_used?: boolean;
}

export interface AiPricingResult {
  summary: string;
  breakdown: {
    materials: number;
    labour: number;
    ngo_support: number;
    shipping: number;
    platform_fee: number;
  };
  fairness_indicator: string;
  generated: boolean;
  requires_human_approval: boolean;
  calculation_authoritative: boolean;
  provider?: string;
  fallback_used?: boolean;
}

export interface AiCraftRecognition {
  possible_categories: string[];
  visual_characteristics: string[];
  suggested_tags: string[];
  draft_description: string;
  photography_problems: string[];
  confidence?: number | null;
  uncertainty?: string | null;
  message?: string;
  image_id?: string;
  width?: number;
  height?: number;
  stored?: boolean;
  generated: boolean;
  requires_human_approval: boolean;
  authenticity_warning: string;
  provider?: string;
  fallback_used?: boolean;
}

export interface AiApproval {
  id: string;
  interaction_id: string;
  feature: string;
  output: Record<string, unknown>;
  output_type: string;
  submitter_id: string;
  reviewer_id: string | null;
  ngo_id: string | null;
  status: "PENDING" | "approved" | "rejected" | "revision_requested";
  review_comment: string | null;
  submitted_at: string;
  reviewed_at: string | null;
}

export interface NgoDemandForecast {
  scope: "ngo";
  scope_id: string;
  sufficient_data: boolean;
  dataset_size: number;
  observed_months: number;
  minimum_required_orders: number;
  minimum_required_months: number;
  forecast_months: number;
  demonstration_order_count: number;
  observed: { month: string; order_quantity: number }[];
  forecast: {
    horizon: number;
    month_offset: number;
    predicted_order_quantity: number;
    expected_demand_range: { minimum: number; maximum: number };
    uncertainty: "low" | "medium" | "high" | string;
  }[];
  method: string;
  evaluation: string;
  sample_data: boolean;
  note: string;
}

export interface ListingSubmission {
  id: string;
  client_submission_id: string;
  artisan_id: string;
  ngo_id: string;
  ai_interaction_id: string | null;
  images: string[];
  title: string;
  description: string;
  craft_id: string;
  tags: string[];
  materials: number;
  hours: number;
  rate: number;
  ngo_cost: number;
  shipping: number;
  listed_price: number | null;
  made_on: string | null;
  status: "PENDING" | "approved" | "rejected" | "revision_requested";
  review_comment: string | null;
  product_id: string | null;
  created_at: string;
  reviewed_at: string | null;
}

export interface AiInteraction {
  id: string;
  role: "admin" | "ngo" | "artisan";
  audience: string;
  feature: string;
  input_summary: string;
  output: Record<string, unknown>;
  provider: string;
  fallback_used: boolean;
  human_approved: boolean;
  created_at: string;
}

export interface OperationsReport {
  id: string;
  product_id: string | null;
  category: string;
  description: string;
  status: string;
  created_at: string;
}

export interface HeritageCraft {
  id: string;
  name: string;
  tribe: string;
  region: string;
  history: string;
  steps: string[];
  symbols: (string | { name: string; meaning?: string })[];
  care_instructions: string[];
  source_references: string[];
  sample: boolean;
}

export interface HeritageDetail {
  craft: {
    id: string;
    name: string;
    tribe: string;
    region: string;
    history: string;
    steps: string[];
    symbols: (string | { name: string; meaning?: string })[];
    gi_status: { status: string; registry_url: string | null; verified_on: string | null };
  };
  knowledge: {
    summary: string;
    production_steps: string[];
    care_instructions: string[];
    source_references: string[];
    consent_status: string;
    sensitivity: string;
  } | null;
  related: {
    target_type: string;
    target_id: string;
    relationship: string;
    source_reference: string | null;
  }[];
  sample: boolean;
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
  mfaCode?: string,
): Promise<OperationsSession> {
  const session = (await get("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password, mfa_code: mfaCode || null }),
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

export const getAiStatus = () => get<AiStatus>("/api/ai/status");

export const generateArtisanListing = (description: string, craftHint = "") =>
  operationsRequest<AiListingResult>("/api/ai/artisan/listing", {
    method: "POST",
    body: JSON.stringify({ description, craft_hint: craftHint }),
  });

export const getNgoAiSummary = () =>
  operationsRequest<AiNgoSummary>("/api/ai/ngo/summary", {
    method: "POST",
  });

export const getNgoDemandForecast = (months = 3) =>
  operationsRequest<NgoDemandForecast>(
    `/api/intelligence/forecast/ngo?months=${encodeURIComponent(months)}`,
  );

export const getNgoDemandInsights = () =>
  operationsRequest<{
    scope: "ngo";
    scope_id: string;
    period: { start: string; end: string };
    dataset_size: number;
    method: string;
    confidence: { level: "low" | "medium"; sample_size: number; real_world_market_claim: boolean };
    insights: {
      catalogue_size: number;
      order_count: number;
      craft_catalogue_counts: Record<string, number>;
      craft_order_counts: Record<string, number>;
      popular_crafts: { craft_id: string; order_count: number }[];
      demonstration_order_count: number;
      note: string;
    };
    generated_at: string;
  }>("/api/intelligence/demand/ngo");

export const explainProductPrice = (productId: string) =>
  operationsRequest<AiPricingResult>("/api/ai/pricing/explain", {
    method: "POST",
    body: JSON.stringify({ product_id: productId }),
  });

export const recognizeCraftDescription = (description: string) =>
  operationsRequest<AiCraftRecognition>("/api/ai/craft/recognize", {
    method: "POST",
    body: JSON.stringify({ description, image_present: false }),
  });

export const recognizeCraftImage = (file: File, description = "") => {
  const session = getOperationsSession();
  if (!session) throw new Error("Please sign in to continue.");
  const form = new FormData();
  form.append("file", file);
  return fetch(`${API_BASE}/api/ai/craft/upload?description=${encodeURIComponent(description)}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${session.access_token}` },
    body: form,
  }).then(async (response) => {
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(
        typeof body?.detail === "string" ? body.detail : `Upload failed: ${response.status}`,
      );
    }
    return body as AiCraftRecognition & {
      image_id: string;
      width: number;
      height: number;
      stored: boolean;
      public_url: string | null;
    };
  });
};

export const getAiInteractions = () => operationsRequest<AiInteraction[]>("/api/ai/interactions");

export const enrollMfa = () =>
  operationsRequest<{
    provisioning_uri: string;
    secret: string;
    message: string;
  }>("/api/auth/mfa/enroll", { method: "POST" });

export const confirmMfa = (code: string) =>
  operationsRequest<{
    enabled: boolean;
    recovery_codes: string[];
    warning: string;
  }>("/api/auth/mfa/confirm", {
    method: "POST",
    body: JSON.stringify({ code }),
  });

export const disableMfa = (code: string) =>
  operationsRequest<{ enabled: boolean }>("/api/auth/mfa/disable", {
    method: "POST",
    body: JSON.stringify({ code }),
  });

export const translateAiText = (text: string, targetLanguage: "en" | "hi" | "kn") =>
  operationsRequest<{
    original: string;
    translated: string;
    target_language: "en" | "hi" | "kn";
    provider: string;
    fallback_used: boolean;
    message?: string;
  }>("/api/ai/translate", {
    method: "POST",
    body: JSON.stringify({ text, target_language: targetLanguage }),
  });

export const submitAiApproval = (interactionId: string, outputType: string) =>
  operationsRequest<AiApproval>("/api/ai/approvals", {
    method: "POST",
    body: JSON.stringify({ interaction_id: interactionId, output_type: outputType }),
  });

export const getAiApprovals = () => operationsRequest<AiApproval[]>("/api/ai/approvals");

export const decideAiApproval = (
  approvalId: string,
  status: "approved" | "rejected" | "revision_requested",
  reviewComment?: string,
) =>
  operationsRequest<AiApproval>(`/api/ai/approvals/${encodeURIComponent(approvalId)}`, {
    method: "PATCH",
    body: JSON.stringify({ status, review_comment: reviewComment ?? null }),
  });

export const submitArtisanListing = (body: {
  client_submission_id: string;
  ai_interaction_id?: string | null;
  images?: string[];
  title: string;
  description: string;
  craft_id: string;
  tags: string[];
  materials: number;
  hours: number;
  rate: number;
  ngo_cost: number;
  shipping: number;
  listed_price?: number | null;
  made_on?: string | null;
}) =>
  operationsRequest<ListingSubmission>("/api/artisan/listing-submissions", {
    method: "POST",
    body: JSON.stringify(body),
  });

export const getArtisanListingSubmissions = () =>
  operationsRequest<ListingSubmission[]>("/api/artisan/listing-submissions");

export const getNgoListingSubmissions = () =>
  operationsRequest<ListingSubmission[]>("/api/ngo/listing-submissions");

export const decideNgoListingSubmission = (
  submissionId: string,
  status: "approved" | "rejected" | "revision_requested",
  reviewComment?: string,
) =>
  operationsRequest<ListingSubmission>(
    `/api/ngo/listing-submissions/${encodeURIComponent(submissionId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ status, review_comment: reviewComment ?? null }),
    },
  );

export interface CulturalKnowledge {
  id: string;
  title: string;
  content: string;
  language: "en" | "hi" | "kn";
  region: string;
  source_attribution: string;
  contributor_consent: string;
  status: "draft" | "under_review" | "approved" | "rejected" | "withdrawn";
  revision_history: Record<string, unknown>[];
  review_comment: string | null;
  created_at: string;
  updated_at: string;
}

export const getApprovedCulturalKnowledge = () =>
  get<CulturalKnowledge[]>("/api/cultural/approved");

export const submitCulturalKnowledge = (body: {
  craft_id?: string | null;
  title: string;
  content: string;
  language: "en" | "hi" | "kn";
  region: string;
  source_attribution: string;
  contributor_consent: "pending" | "consented" | "withdrawn";
}) =>
  operationsRequest<CulturalKnowledge>("/api/cultural/submissions", {
    method: "POST",
    body: JSON.stringify(body),
  });

export const runVoiceCommand = (text: string, language: "en" | "hi" | "kn" = "en") =>
  operationsRequest<{
    intent: string;
    suggested_route: string;
    response: string;
    provider: string;
    fallback_used: boolean;
    requires_human_confirmation: boolean;
  }>("/api/ai/voice/command", {
    method: "POST",
    body: JSON.stringify({ text, language }),
  });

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

export const getHeritageCrafts = () =>
  USE_REAL_API
    ? get<HeritageCraft[]>("/api/heritage/crafts")
    : Promise.resolve(
        crafts().map((craft) => ({
          id: craft.id,
          name: craft.name,
          tribe: craft.tribe,
          region: craft.region,
          history: craft.history,
          steps: craft.steps,
          symbols: craft.symbols,
          care_instructions: [],
          source_references: [],
          sample: true,
        })),
      );

export const getHeritageCraft = (craftId: string) =>
  USE_REAL_API
    ? get<HeritageDetail>(`/api/heritage/crafts/${encodeURIComponent(craftId)}`)
    : getCraft(craftId).then((craft) =>
        craft
          ? ({
              craft,
              knowledge: {
                summary: craft.history,
                production_steps: craft.steps,
                care_instructions: [],
                source_references: [],
                consent_status: craft.consent_status,
                sensitivity: "PUBLIC",
              },
              related: [],
              sample: true,
            } as HeritageDetail)
          : Promise.reject(new Error("Heritage record not found")),
      );

export const getLearningCatalogue = () =>
  USE_REAL_API
    ? get<{ key: string; title: string; language: string; minutes: number }[]>(
        "/api/heritage/learning",
      )
    : Promise.resolve([]);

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
