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
  AdminAuditRow,
  AdminArtisanRemovalInput,
  AdminArtisanRemovalPreview,
  AdminArtisanAccountLinkInput,
  AdminArtisanInput,
  AdminArtisanPatch,
  AdminArtisanRecord,
  AdminNgoAccount,
  AdminNgoAccountInput,
  AdminNgoInput,
  AdminProductInput,
  AdminProductPatch,
  AdminProductRecord,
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
  ArtisanProductCreateInput,
  ArtisanProfile,
  ArtisanRegistrationInput,
  ArtisanRegistrationResponse,
  Craft,
  ChangePasswordInput,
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
  ProductMediaItem,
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
const API_TIMEOUT_MS = 30_000;
const AI_TIMEOUT_MS = 95_000;

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = API_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init.signal;
  let timedOut = false;
  const abortFromExternalSignal = () => controller.abort();
  externalSignal?.addEventListener("abort", abortFromExternalSignal, { once: true });
  if (externalSignal?.aborted) controller.abort();
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (error) {
    if (externalSignal?.aborted) throw error;
    if (timedOut) {
      throw new Error("The backend request timed out. Please retry.");
    }
    if (error instanceof TypeError) {
      throw new Error("The backend is temporarily unavailable. Please retry.");
    }
    throw error;
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener("abort", abortFromExternalSignal);
  }
}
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
  const session = getAuthSession();
  if (!session) return null;
  return {
    access_token: session.accessToken,
    token_type: "bearer",
    role: session.role,
    ngo_id: session.ngoId,
    artisan_id: session.artisanId,
    expires_in_hours: Math.max(0, (session.expiresAt - Date.now()) / 3_600_000),
  };
}

async function operationsRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const session = getOperationsSession();
  if (!session) throw new Error("Sign in through your TRIFAIR portal to continue.");
  const response = await fetchWithTimeout(`${API_BASE}${path}`, {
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
    if (response.status === 401) {
      clearAuthSession();
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("trifair:unauthorized"));
      }
    }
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
  const response = await fetchWithTimeout(`${API_BASE}/api/reports`, {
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
  const res = await fetchWithTimeout(`${API_BASE}${path}`, init);
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const message = typeof body?.detail === "string" ? body.detail : `${res.status}`;
    throw new Error(`${init?.method ?? "GET"} ${path} failed: ${message}`);
  }
  return (await res.json()) as T;
}
async function getOrNull<T>(path: string): Promise<T | null> {
  const res = await fetchWithTimeout(`${API_BASE}${path}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GET ${path} failed: ${res.status}`);
  return (await res.json()) as T;
}

export async function createArtisanProduct(
  input: ArtisanProductCreateInput,
): Promise<ArtisanProduct> {
  return protectedApiFetch<ArtisanProduct>("/api/artisan/products", {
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
  const res = await fetchWithTimeout(`${API_BASE}/api/auth/login`, {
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

export async function changeOwnPassword(input: ChangePasswordInput): Promise<{ changed: true }> {
  return protectedApiFetch<{ changed: true }>("/api/auth/change-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function registerArtisanAccount(
  input: ArtisanRegistrationInput,
): Promise<ArtisanRegistrationResponse> {
  const res = await fetchWithTimeout(`${API_BASE}/api/auth/artisan/register`, {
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

export async function protectedApiFetch<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs = API_TIMEOUT_MS,
): Promise<T> {
  const session = getAuthSession();
  const headers = new Headers(init.headers);
  if (session) headers.set("Authorization", `Bearer ${session.accessToken}`);

  const res = await fetchWithTimeout(`${API_BASE}${path}`, { ...init, headers }, timeoutMs);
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

export async function updateArtisanProduct(
  productId: string,
  input: {
    title?: string;
    description?: string;
    images?: string[];
    materials?: number;
    hours?: number;
    rate?: number;
    ngo_cost?: number;
    shipping?: number;
    listed_price?: number | null;
    made_on?: string | null;
    save_as_draft?: boolean;
  },
): Promise<ArtisanProduct> {
  return protectedApiFetch<ArtisanProduct>(
    `/api/artisan/products/${encodeURIComponent(productId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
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
  years_experience?: number | null;
  endorsed_by?: string | null;
}): Promise<NgoArtisan> {
  return protectedApiFetch<NgoArtisan>("/api/ngo/artisans", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updateNgoArtisan(
  artisanId: string,
  input: Partial<
    Pick<NgoArtisan, "display_name" | "village" | "craft_id" | "story" | "years_experience">
  >,
): Promise<NgoArtisan> {
  return protectedApiFetch<NgoArtisan>(`/api/ngo/artisans/${encodeURIComponent(artisanId)}`, {
    method: "PATCH",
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

export async function provisionAdminNgoAccount(
  ngoId: string,
  input: AdminNgoAccountInput,
): Promise<AdminNgoAccount> {
  return protectedApiFetch<AdminNgoAccount>(
    `/api/admin/ngos/${encodeURIComponent(ngoId)}/account`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
}

export async function getAdminStudioQueue(): Promise<AdminQueue> {
  return protectedApiFetch<AdminQueue>("/api/admin/queue");
}

export async function getAdminStudioArtisans(): Promise<AdminArtisanRecord[]> {
  return protectedApiFetch<AdminArtisanRecord[]>("/api/admin/artisans");
}

export async function createAdminStudioArtisan(input: AdminArtisanInput): Promise<{ id: string }> {
  return protectedApiFetch<{ id: string }>("/api/admin/artisans", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updateAdminStudioArtisan(
  artisanId: string,
  input: AdminArtisanPatch,
): Promise<{ id: string; updated?: boolean }> {
  return protectedApiFetch<{ id: string; updated?: boolean }>(
    `/api/admin/artisans/${encodeURIComponent(artisanId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
}

export async function createAdminStudioNgo(
  input: AdminNgoInput,
): Promise<{ id: string; name: string; region: string; status: string }> {
  return protectedApiFetch("/api/admin/ngos", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updateAdminStudioNgo(
  ngoId: string,
  input: Partial<AdminNgoInput>,
): Promise<{ id: string; updated?: boolean }> {
  return protectedApiFetch(`/api/admin/ngos/${encodeURIComponent(ngoId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function getAdminStudioProducts(): Promise<AdminProductRecord[]> {
  return protectedApiFetch<AdminProductRecord[]>("/api/admin/products");
}

export async function createAdminStudioProduct(
  input: AdminProductInput,
): Promise<AdminProductRecord> {
  return protectedApiFetch<AdminProductRecord>("/api/admin/products", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updateAdminStudioProduct(
  productId: string,
  input: AdminProductPatch,
): Promise<AdminProductRecord> {
  return protectedApiFetch<AdminProductRecord>(
    `/api/admin/products/${encodeURIComponent(productId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
}

export async function uploadProductMedia(
  productId: string,
  file: File,
  altText: string,
  position: number,
  onProgress?: (percentage: number) => void,
): Promise<ProductMediaItem> {
  const imageTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
  const videoTypes = new Set(["video/mp4", "video/webm"]);
  if (!imageTypes.has(file.type) && !videoTypes.has(file.type)) {
    throw new Error("Use PNG, JPEG, or WebP images, or MP4/WebM video.");
  }
  const limit = imageTypes.has(file.type) ? 10 * 1024 * 1024 : 100 * 1024 * 1024;
  if (file.size > limit) {
    throw new Error(
      `This ${imageTypes.has(file.type) ? "image" : "video"} exceeds the ${limit / (1024 * 1024)} MiB upload limit.`,
    );
  }
  const session = getAuthSession();
  if (!session) throw new Error("Sign in through your TRIFAIR portal to continue.");
  const form = new FormData();
  form.append("file", file);
  form.append("alt_text", altText);
  form.append("position", String(position));
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", `${API_BASE}/api/products/${encodeURIComponent(productId)}/media`);
    request.setRequestHeader("Authorization", `Bearer ${session.accessToken}`);
    request.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) {
        onProgress?.(Math.round((event.loaded / event.total) * 100));
      }
    });
    request.addEventListener("load", () => {
      let body: unknown = null;
      try {
        body = JSON.parse(request.responseText);
      } catch {
        body = null;
      }
      if (request.status === 401) {
        clearAuthSession();
        window.dispatchEvent(new CustomEvent("trifair:unauthorized"));
      }
      if (request.status < 200 || request.status >= 300) {
        const detail =
          body && typeof body === "object" && "detail" in body
            ? String((body as { detail: unknown }).detail)
            : `Upload failed (${request.status}).`;
        reject(new AuthApiError(request.status, detail));
        return;
      }
      resolve(body as ProductMediaItem);
    });
    request.addEventListener("error", () => reject(new Error("Media upload failed to connect.")));
    request.addEventListener("timeout", () =>
      reject(new Error("Media upload timed out. Please retry.")),
    );
    request.timeout = 120_000;
    request.send(form);
  });
}

export async function getProductMediaBlob(url: string): Promise<Blob> {
  const session = getAuthSession();
  if (!session) throw new Error("Sign in through your TRIFAIR portal to continue.");
  const apiOrigin = new URL(API_BASE || window.location.origin, window.location.origin).origin;
  const mediaUrl = new URL(url, window.location.origin);
  if (mediaUrl.origin !== apiOrigin) {
    throw new Error("The media URL does not belong to the configured TRIFAIR API.");
  }
  const response = await fetchWithTimeout(mediaUrl, {
    headers: { Authorization: `Bearer ${session.accessToken}` },
  });
  if (response.status === 401) {
    clearAuthSession();
    window.dispatchEvent(new CustomEvent("trifair:unauthorized"));
  }
  if (!response.ok) {
    throw new AuthApiError(response.status, "The media preview could not be loaded.");
  }
  return response.blob();
}

export async function updateProductMedia(
  productId: string,
  mediaId: string,
  input: { alt_text?: string; position?: number; is_primary?: boolean },
): Promise<ProductMediaItem> {
  return protectedApiFetch<ProductMediaItem>(
    `/api/products/${encodeURIComponent(productId)}/media/${encodeURIComponent(mediaId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
}

export async function archiveProductMedia(
  productId: string,
  mediaId: string,
): Promise<{ id: string; archived: boolean }> {
  return protectedApiFetch(
    `/api/products/${encodeURIComponent(productId)}/media/${encodeURIComponent(mediaId)}`,
    { method: "DELETE" },
  );
}

export async function getAdminArtisanRemovalPreview(): Promise<AdminArtisanRemovalPreview> {
  return protectedApiFetch<AdminArtisanRemovalPreview>("/api/admin/artisan-removal/preview");
}

export async function archiveAdminArtisanRecords(input: AdminArtisanRemovalInput): Promise<{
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
  const res = await fetchWithTimeout(`${API_BASE}/api/vault/licences`, {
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
  const res = await fetchWithTimeout(`${API_BASE}/api/price/calc`, {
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

export function recognizeCraftImage(imageData: string): Promise<AiCraftRecognitionResponse>;
export function recognizeCraftImage(
  file: File,
  description?: string,
): Promise<
  AiCraftRecognition & {
    image_id: string;
    width: number;
    height: number;
    stored: boolean;
    public_url: string | null;
  }
>;
export async function recognizeCraftImage(
  input: File | string,
  description = "",
): Promise<
  | AiCraftRecognitionResponse
  | (AiCraftRecognition & {
      image_id: string;
      width: number;
      height: number;
      stored: boolean;
      public_url: string | null;
    })
> {
  if (typeof input === "string") {
    return protectedApiFetch<AiCraftRecognitionResponse>(
      "/api/ai/craft-recognition",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image_data: input }),
      },
      AI_TIMEOUT_MS,
    );
  }

  const session = getOperationsSession();
  if (!session) throw new Error("Please sign in to continue.");
  const form = new FormData();
  form.append("file", input);
  const response = await fetchWithTimeout(
    `${API_BASE}/api/ai/craft/upload?description=${encodeURIComponent(description)}`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${session.access_token}` },
      body: form,
    },
    AI_TIMEOUT_MS,
  );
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
}

export async function generateAiListingDraft(input: {
  artisan_id?: string;
  materials: string;
  techniques: string;
  product_notes: string;
}): Promise<AiListingDraftResponse> {
  return protectedApiFetch<AiListingDraftResponse>(
    "/api/ai/listing-draft",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
    AI_TIMEOUT_MS,
  );
}

export async function generateAiNgoSummary(): Promise<AiNgoSummaryResponse> {
  return protectedApiFetch<AiNgoSummaryResponse>(
    "/api/ai/ngo-summary",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    },
    AI_TIMEOUT_MS,
  );
}

export async function explainFairPriceWithAi(
  input: PriceInput | { product_id: string },
  signal?: AbortSignal,
): Promise<AiFairPriceExplanationResponse> {
  return protectedApiFetch<AiFairPriceExplanationResponse>(
    "/api/ai/fair-price-explanation",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
      ...(signal ? { signal } : {}),
    },
    AI_TIMEOUT_MS,
  );
}

const ok = (s: string) => s === "consented";
const crafts = () => (craftsData as Craft[]).filter((c) => ok(c.consent_status));
const ngos = () => ngosData as Ngo[];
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

export async function createPublicOrder(
  productId: string,
  quantity: number,
  buyerLabel?: string,
): Promise<PublicOrderResult> {
  const res = await fetchWithTimeout(`${API_BASE}/api/orders`, {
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
  if (token === "TF-EXPIRED-001") {
    return {
      ...NOT_FOUND,
      state: "EXPIRED",
      message: "This demo verification code has expired.",
    };
  }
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
