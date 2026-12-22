export type ConsentStatus = "consented" | "pending" | "declined" | "withdrawn";
export type ArtisanConsentDecision = "accept" | "decline" | "withdraw";

export interface ArtisanConsent {
  consent_status: ConsentStatus;
  consent_updated_at: string | null;
}
export interface ArtisanEligibleNgo {
  id: string;
  name: string;
  region: string;
}
export interface ArtisanNgoRelationship {
  ngo_id: string;
  ngo_name: string;
  granted_on: string;
}
export type GiStatusValue = "registered" | "not_registered" | "unverified";
export type ProductStatus = "DRAFT" | "PENDING" | "VERIFIED" | "REVOKED" | "EXPIRED";
export type VerifyState = ProductStatus | "NOT_FOUND" | "REPORTED";
export type AuthRole = "admin" | "ngo" | "artisan";

export interface LoginInput {
  username: string;
  password: string;
}

export interface LoginResponse {
  access_token: string;
  token_type: "bearer";
  role: AuthRole;
  ngo_id: string | null;
  artisan_id?: string | null;
  expires_in_hours: number;
  must_change_password?: boolean;
}

export interface AuthSession {
  accessToken: string;
  role: AuthRole;
  ngoId: string | null;
  artisanId: string | null;
  expiresAt: number;
  mustChangePassword?: boolean;
}

export interface GiStatus {
  status: GiStatusValue;
  registry_url: string | null;
  verified_on: string | null;
}

export interface CraftSymbol {
  name: string;
  meaning?: string;
}

export interface Craft {
  id: string;
  name: string;
  tribe: string;
  region: string;
  history: string;
  steps: string[];
  symbols: (string | CraftSymbol)[];
  gi_status: GiStatus;
  consent_status: ConsentStatus;
  reviewed_on: string;
}

export interface Artisan {
  id: string;
  ngo_id: string | null;
  display_name: string;
  village: string;
  craft_id: string;
  story: string;
  years_experience?: number | null;
  story_consent_status?: ConsentStatus;
  photo_consent_status?: ConsentStatus;
  consent_status: ConsentStatus;
  endorsed_by: string | null;
  sample?: boolean;
}

export interface ArtisanProfile extends Artisan {
  status: "ACTIVE" | "PENDING" | "SUSPENDED";
  account_status: "ACTIVE";
  sample: boolean;
}

export interface ArtisanProduct {
  id: string;
  artisan_id: string;
  craft_id: string;
  title: string;
  description: string;
  images: string[];
  media?: ProductMediaItem[];
  qr_token: string;
  status: ProductStatus;
  archived_at?: string | null;
  price: {
    components: PriceComponents;
    total: number;
    artisan_share: number;
    artisan_pct: number;
    charged_total: number;
  };
  materials?: number;
  hours?: number;
  rate?: number;
  ngo_cost?: number;
  shipping?: number;
  listed_price?: number | null;
  made_on?: string | null;
  price_review?: "NONE" | "PENDING" | "APPROVED";
}

export interface ArtisanProductCreateInput {
  title: string;
  description?: string;
  images?: string[];
  made_on?: string | null;
  materials: number;
  hours: number;
  rate: number;
  ngo_cost: number;
  shipping: number;
  listed_price?: number | null;
  save_as_draft?: boolean;
}

export interface ArtisanOrder {
  id: string;
  product_id: string;
  product_title: string;
  quantity: number;
  total: number;
  artisan_share: number;
  status: "PLACED" | "NGO_CONFIRMED" | "PACKED" | "SHIPPED" | "DELIVERED";
  payment_status: "UNPAID" | "PAID_SANDBOX" | "FAILED";
  created_at: string;
}

export interface ArtisanPayout {
  id: string;
  order_id: string | null;
  licence_id: string | null;
  kind: "SALE" | "ROYALTY";
  amount: number;
  status: "PENDING" | "READY" | "PAID";
  paid_on: string | null;
}

export interface ArtisanRegistrationInput {
  username: string;
  password: string;
  existing_artisan_id?: string;
  display_name?: string;
  village?: string;
  craft_id?: string;
  story?: string;
}

export interface ArtisanRegistrationResponse {
  status: "PENDING";
  message: string;
}

export interface Product {
  id: string;
  artisan_id: string;
  craft_id: string;
  title: string;
  description: string;
  images: string[];
  media?: ProductMediaItem[];
  made_on?: string | null;
  materials: number;
  hours: number;
  rate: number;
  ngo_cost: number;
  shipping: number;
  platform_fee: number;
  qr_token: string;
  status: ProductStatus;
  archived_at?: string | null;
  labels: string[];
  verified_by: string | null;
  verified_on: string | null;
  sample?: boolean;
}

export interface ProductMediaItem {
  id: string;
  product_id?: string;
  media_type: "image" | "video";
  url: string;
  content_type: string;
  alt_text: string;
  is_primary: boolean;
  consent_status: ConsentStatus;
  position: number;
  status: "ACTIVE" | "ARCHIVED";
  size_bytes?: number;
}

export interface Ngo {
  id: string;
  name: string;
  region: string;
  verified: boolean;
}

export interface PriceInput {
  materials: number;
  hours: number;
  rate: number;
  ngo: number;
  shipping: number;
  fee: number;
}

export interface PriceComponents {
  materials: number;
  labour: number;
  ngo: number;
  shipping: number;
  fee: number;
}

export interface PriceResult {
  components: PriceComponents;
  total: number;
  artisan_share: number;
  artisan_pct: number;
}

export interface AiCraftRecognition {
  likely_craft: "Warli" | "Gond" | "Dokra" | "Bodo weaving" | "Uncertain";
  visual_characteristics: string[];
  possible_materials: string[];
  possible_techniques: string[];
  confidence: "low" | "medium" | "high";
  uncertainty: string;
}

export interface AiCraftRecognitionResponse {
  ai_generated: true;
  result: AiCraftRecognition;
  caveat: string;
}

export interface AiListingDraft {
  title: string;
  description: string;
  craft_details: string;
  keywords: string[];
}

export interface AiListingDraftResponse {
  ai_generated: true;
  editable: true;
  draft: AiListingDraft;
}

export interface AiNgoSummaryResponse {
  ai_generated: true;
  source: "authenticated_ngo_records";
  data_snapshot: {
    artisans_by_status: Record<string, number>;
    products_by_status: Record<string, number>;
    orders_by_status: Record<string, number>;
    recent_orders: Array<{
      status: string;
      payment_status: string;
      created_at: string;
      product_title: string;
    }>;
  };
  generated: {
    summary: string;
    suggestions: string[];
  };
}

export interface AiFairPriceExplanationResponse {
  ai_generated: true;
  calculation: PriceResult;
  explanation: string;
}

export interface DemoStoryVerification {
  demo: true;
  video_id: "dokra" | "mysore-silk";
  product: {
    title: string;
    description: string;
    image: string | null;
    craft_name: string;
    origin: string;
    materials: string[];
    techniques: string[];
    pricing_inputs: PriceInput;
    calculation: PriceResult;
  };
  artisan: {
    name: string;
    location: string;
    story: string;
  };
}

export interface VerifyResult {
  state: VerifyState;
  artisan: string | null;
  village: string | null;
  ngo: string | null;
  verified_on: string | null;
  labels: string[];
  product_id?: string | null;
  product_name?: string | null;
  product_images?: string[];
  product_media?: ProductMediaItem[];
  product_craft_id?: string | null;
  made_on?: string | null;
  hours_worked?: number | null;
  message?: string;
  reported_fake?: boolean;
  demo_story?: DemoStoryVerification;
}

export interface PublicOrderResult {
  id: string;
  product_id: string;
  quantity: number;
  total: number;
  artisan_share: number;
  buyer_label: string | null;
  status: "PLACED";
  payment_status: "UNPAID";
  created_at: string;
}

export interface NgoArtisan {
  id: string;
  ngo_id: string;
  display_name: string;
  village: string;
  craft_id: string;
  story: string;
  years_experience?: number | null;
  story_consent_status?: ConsentStatus;
  photo_consent_status?: ConsentStatus;
  consent_status: ConsentStatus;
  endorsed_by: string | null;
  status: "ACTIVE" | "SUSPENDED" | "ARCHIVED";
  sample: boolean;
}

export interface NgoProduct {
  id: string;
  artisan_id: string;
  craft_id: string;
  title: string;
  description: string;
  images: string[];
  media?: ProductMediaItem[];
  made_on?: string | null;
  materials: number;
  hours: number;
  rate: number;
  ngo_cost: number;
  shipping: number;
  platform_fee: number;
  listed_price: number | null;
  price_review: "NONE" | "PENDING" | "APPROVED";
  price_reason: string | null;
  qr_token: string;
  status: ProductStatus;
  archived_at?: string | null;
  labels: string[];
  verified_by: string | null;
  verified_on: string | null;
  sample: boolean;
  price: {
    components: PriceComponents;
    total: number;
    artisan_share: number;
    artisan_pct: number;
    charged_total: number;
  };
}

export interface NgoProductCreateInput {
  artisan_id: string;
  craft_id: string;
  title: string;
  description?: string;
  images?: string[];
  materials: number;
  hours: number;
  rate: number;
  ngo_cost: number;
  shipping: number;
  listed_price?: number | null;
  made_on?: string | null;
  save_as_draft?: boolean;
}

export interface NgoProductUpdateInput {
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
}

export interface NgoOrder {
  id: string;
  product_id: string;
  quantity: number;
  total: number;
  artisan_share: number;
  buyer_label: string | null;
  status: "PLACED" | "NGO_CONFIRMED" | "PACKED" | "SHIPPED" | "DELIVERED";
  payment_status: "UNPAID" | "PAID_SANDBOX" | "FAILED";
  created_at: string;
}

export interface NgoPayout {
  id: string;
  artisan_id: string | null;
  order_id: string | null;
  licence_id: string | null;
  kind: "SALE" | "ROYALTY";
  amount: number;
  status: "PENDING" | "READY" | "PAID";
  bank_reference: string | null;
  paid_on: string | null;
}

export interface AdminQueue {
  ngos: Array<{ id: string; name: string; region: string }>;
  products: NgoProduct[];
  ngo_accounts: Array<{
    id: string;
    name: string;
    region: string;
    status: string;
    consent_status?: ConsentStatus;
    login_account?: { username: string; role: string } | null;
  }>;
  products_all: AdminProductRecord[];
  artisan_accounts: Array<{
    id: string;
    username: string;
    status: string;
    artisan_id: string | null;
    display_name: string | null;
    village: string | null;
    craft_id: string | null;
    craft_name: string | null;
    profile_status: "ACTIVE" | "PENDING" | "SUSPENDED" | "ARCHIVED" | null;
    consent_status: ConsentStatus | null;
    consent_updated_at: string | null;
    ngo_id: string | null;
    ngo_name: string | null;
    profile_type: "ngo-managed" | "independent" | null;
  }>;
  price_reviews: Array<{
    product_id: string;
    title: string;
    listed_price: number;
    calculated_total: number;
  }>;
}

export interface AdminArtisanAccountLinkInput {
  artisan_id: string;
  expected_artisan_id: string | null;
  artisan_confirmed: true;
  reason: string;
}
export interface AdminProductArtisanLinkInput {
  expected_artisan_id: string;
  artisan_id: string;
  original_submission_verified: true;
  artisan_identity_verified: true;
  reason: string;
}

export interface AdminArtisanRemovalPreview {
  artisan_ids: string[];
  product_id: string;
  profiles: Array<{
    id: string;
    display_name: string;
    ngo_id: string | null;
    craft_id: string;
    status: string;
    archived_at: string | null;
    consent_status: string;
    consent_updated_at: string | null;
    linked_accounts: Array<{
      id: string;
      username: string;
      role: string;
      account_status: string;
      disabled_at: string | null;
    }>;
  }>;
  accounts: Array<{
    id: string;
    username: string;
    role: string;
    artisan_id: string | null;
    account_status: string;
    disabled_at: string | null;
  }>;
  products: Array<{
    id: string;
    title: string;
    artisan_id: string;
    status: string;
    owner_ngo_id: string | null;
    archived_at: string | null;
    qr_active: boolean;
  }>;
  related_records: {
    orders: Array<{
      id: string;
      product_id: string;
      status: string;
      payment_status: string;
      total: number;
      artisan_share: number;
    }>;
    payouts: Array<{
      id: string;
      artisan_id: string | null;
      order_id: string | null;
      kind: string;
      amount: number;
      status: string;
      paid_on: string | null;
    }>;
    payment_events: Array<{
      order_id: string;
      status: string;
      processed_at: string;
    }>;
    scan_logs: Array<{ product_id: string; count: number }>;
    ngo_relationships: Array<{
      artisan_id: string;
      ngo_id: string;
      status: string;
      granted_on: string;
      revoked_on: string | null;
    }>;
    disputes: { tracked: boolean; note: string };
    hard_deletion: string;
  };
  audit_chain: { ok: boolean; first_bad_id: number | null };
  audit_head_id: number | null;
  blockers: string[];
  can_archive: boolean;
  confirmation_phrase: string;
  preview_fingerprint: string;
}

export interface AdminArtisanRemovalInput {
  artisan_ids: string[];
  account_ids: string[];
  product_ids: string[];
  preview_fingerprint: string;
  confirmation_phrase: string;
  reason: string;
}

export interface AdminProductRecord {
  id: string;
  status: ProductStatus;
  artisan_id?: string | null;
  craft_id?: string | null;
  title?: string | null;
  description?: string | null;
  images?: string[] | null;
  media?: ProductMediaItem[];
  owner_ngo_id?: string | null;
  archived_at?: string | null;
  materials?: number | null;
  hours?: number | null;
  rate?: number | null;
  ngo_cost?: number | null;
  shipping?: number | null;
  listed_price?: number | null;
  made_on?: string | null;
  price_review?: NgoProduct["price_review"] | null;
  qr_token?: string | null;
  price?: {
    components?: Partial<Record<keyof PriceComponents, number | null>> | null;
    total?: number | null;
  } | null;
}

export interface AdminArtisanRecord {
  id: string;
  display_name: string;
  village: string;
  ngo_id: string | null;
  craft_id: string;
  story: string;
  years_experience: number | null;
  status: "ACTIVE" | "PENDING" | "SUSPENDED" | "ARCHIVED";
  archived_at: string | null;
  consent_status: ConsentStatus;
  story_consent_status: ConsentStatus;
  photo_consent_status: ConsentStatus;
  authorized_ngo_ids: string[];
  has_account: boolean;
}

export interface AdminArtisanInput {
  display_name: string;
  village: string;
  craft_id: string;
  story: string;
  years_experience: number | null;
  ngo_id: string | null;
}

export interface AdminArtisanPatch {
  display_name?: string;
  village?: string;
  craft_id?: string;
  story?: string;
  years_experience?: number | null;
}

export interface AdminNgoInput {
  name: string;
  region: string;
}

export interface AdminNgoAccountInput {
  username: string;
  temporary_password: string;
}

export interface AdminNgoAccount {
  id: string;
  username: string;
  role: "ngo";
  ngo_id: string;
  must_change_password: true;
}

export interface ChangePasswordInput {
  current_password: string;
  new_password: string;
}

export interface AdminProductInput extends NgoProductCreateInput {
  owner_ngo_id: string | null;
}

export interface AdminProductPatch {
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
}

export interface AdminOverview {
  artisans: {
    total: number;
    active?: number;
    suspended?: number;
    pending?: number;
  };
  ngos: {
    total: number;
    pending?: number;
    active?: number;
    suspended?: number;
    revoked?: number;
  };
  products: {
    total: number;
    pending?: number;
    verified?: number;
    revoked?: number;
  };
  artisan_accounts: {
    total: number;
    pending?: number;
    active?: number;
    rejected?: number;
  };
}

export interface AdminAuditRow {
  id: number;
  ts: string;
  actor: string;
  actor_role: string;
  action: string;
  target_type: string;
  target_id: string;
  detail: string | null;
  prev_hash: string;
  hash: string;
}

export interface ScanAlert {
  product_id: string;
  scans: number;
  window_hours: number;
  threshold: number;
}

export type VaultConsentStatus = "pending" | "consented" | "withdrawn";
export type VaultLicencePolicy = "NOT_AVAILABLE" | "NON_COMMERCIAL" | "COMMERCIAL";
export type VaultVisibility = "public" | "view_only" | "private";

export interface VaultDesign {
  id: string;
  community: string;
  title: string;
  meaning: string;
  file_hash: string;
  hash_algorithm: "SHA-256";
  registered_on: string;
  consent_status: VaultConsentStatus;
  licence_policy: VaultLicencePolicy;
  licence_terms: string;
  visibility: VaultVisibility;
  note: string;
  sample: boolean;
}

export interface VaultDesignInput {
  community: string;
  title: string;
  meaning: string;
  file_hash: string;
  consent_status: VaultConsentStatus;
  licence_policy: VaultLicencePolicy;
  visibility: VaultVisibility;
}

export interface VaultLicence {
  id: string;
  design_id: string;
  requester: string;
  purpose: string;
  quantity: number;
  status: "REQUESTED" | "APPROVED" | "DECLINED";
  fee: number | null;
}

export interface VaultLicenceRequest {
  design_id: string;
  requester: string;
  purpose: string;
  quantity: number;
}
