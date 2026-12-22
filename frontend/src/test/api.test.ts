import { describe, expect, it, vi } from "vitest";
import {
  getArtisans,
  getArtisan,
  getCrafts,
  getCraft,
  getProducts,
  getProduct,
  calculateFairPrice,
  createPublicOrder,
  priceCalc,
  verifyToken,
  getHeritageCrafts,
  decideVaultLicence,
  getManagedVaultDesigns,
  getPublicVaultDesigns,
  getVaultLicences,
  registerVaultDesign,
  requestVaultLicence,
  createNgoProduct,
  createArtisanProduct,
  linkAdminArtisanAccount,
  updateNgoProduct,
  updateNgoOrderStatus,
  getArtisanConsent,
  updateArtisanConsent,
  createAdminStudioArtisan,
  createAdminStudioProduct,
  protectedApiFetch,
  uploadProductMedia,
} from "@/api";
import { clearAuthSession, createAuthSession } from "@/lib/auth-session";
import en from "@/locales/en.json";
import hi from "@/locales/hi.json";

describe("api", () => {
  it("reports unavailable backend requests without exposing transport details", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("private transport detail")));
    await expect(protectedApiFetch("/api/test")).rejects.toThrow(
      "The backend is temporarily unavailable. Please retry.",
    );
  });

  it("reports backend timeout requests with a clear retry message", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        (_url: RequestInfo | URL, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () =>
              reject(new DOMException("Aborted", "AbortError")),
            );
          }),
      ),
    );
    const request = protectedApiFetch("/api/test");
    const rejection = expect(request).rejects.toThrow(
      "The backend request timed out. Please retry.",
    );
    await vi.advanceTimersByTimeAsync(30_000);
    await rejection;
    vi.useRealTimers();
  });

  it("rejects unsupported media types and oversized files before upload", async () => {
    await expect(
      uploadProductMedia(
        "product-1",
        new File(["image"], "image.svg", { type: "image/svg+xml" }),
        "Detail",
        0,
      ),
    ).rejects.toThrow("Use PNG, JPEG, or WebP images");

    await expect(
      uploadProductMedia(
        "product-1",
        { type: "image/png", size: 11 * 1024 * 1024 } as File,
        "Detail",
        0,
      ),
    ).rejects.toThrow("exceeds the 10 MiB upload limit");
  });

  it("hides the pending-consent artisan and their products", async () => {
    expect((await getArtisans()).map((a) => a.id)).not.toContain("art-8");
    expect(await getArtisan("art-8")).toBeNull();
    expect((await getProducts()).some((p) => p.artisan_id === "art-8")).toBe(false);
    expect((await getProducts()).every((p) => p.status === "VERIFIED")).toBe(true);
    expect((await getProducts()).some((p) => p.id === "p-104")).toBe(false);
    expect((await getProducts()).some((p) => p.id === "p-109")).toBe(false);
    expect((await getProducts()).some((p) => p.id === "p-111")).toBe(false);
    expect(await getCrafts()).toHaveLength(4);
  });
  it("getCraft and getProduct return item or null", async () => {
    const craft = await getCraft("craft-warli");
    expect(craft?.name).toBe("Warli painting (sample)");
    expect(await getCraft("unknown")).toBeNull();

    const product = await getProduct("p-101");
    expect(product?.title).toBe("Mysore Silk Saree");
    // p-108 belongs to art-8 whose consent is pending
    expect(await getProduct("p-108")).toBeNull();
    expect(await getProduct("unknown")).toBeNull();
  });
  it("priceCalc: total = materials + hours*rate + ngo + shipping + fee and artisan_share = materials + hours*rate", () => {
    const r = priceCalc({ materials: 200, hours: 10, rate: 120, ngo: 100, shipping: 150, fee: 50 });
    expect(r.total).toBe(1700);
    expect(r.artisan_share).toBe(1400); // 200 + 10 * 120
    expect(r.artisan_pct).toBe(82.4);
    expect(r.components).toEqual({
      materials: 200,
      labour: 1200,
      ngo: 100,
      shipping: 150,
      fee: 50,
    });
  });
  it("calculateFairPrice sends all six fields and uses backend rounding", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        components: { materials: 300, labour: 800, ngo: 100, shipping: 120, fee: 66 },
        total: 1386,
        artisan_share: 1100,
        artisan_pct: 79.37,
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await calculateFairPrice({
      materials: 300,
      hours: 10,
      rate: 80,
      ngo: 100,
      shipping: 120,
      fee: 66,
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/price/calc",
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          materials: 300,
          hours: 10,
          rate: 80,
          ngo: 100,
          shipping: 120,
          fee: 66,
        }),
      }),
    );
    expect(result.artisan_pct).toBe(79.37);
    expect(result.total).toBe(1386);
  });
  it("calculateFairPrice preserves 422 validation details", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 422,
        json: async () => ({ detail: "materials cannot be negative" }),
      }),
    );

    await expect(
      calculateFairPrice({
        materials: -1,
        hours: 1,
        rate: 1,
        ngo: 1,
        shipping: 1,
        fee: 1,
      }),
    ).rejects.toMatchObject({
      status: 422,
      detail: "materials cannot be negative",
    });
  });
  it("createPublicOrder sends the sandbox order payload", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: "ord-101",
        product_id: "p-101",
        quantity: 2,
        total: 100,
        artisan_share: 70,
        buyer_label: "Cart buyer",
        status: "PLACED",
        payment_status: "UNPAID",
        created_at: "2026-12-18T00:00:00Z",
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const order = await createPublicOrder("p-101", 2, "Cart buyer");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/orders",
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          product_id: "p-101",
          quantity: 2,
          buyer_label: "Cart buyer",
        }),
      }),
    );
    expect(order.id).toBe("ord-101");
  });
  it("verifyToken returns product state or NOT_FOUND", async () => {
    const v1 = await verifyToken("TF-SAMPLE-101");
    expect(v1.state).toBe("VERIFIED");
    expect(v1.artisan).toBe("Sample Artisan 1");
    expect(v1.village).toBe("Sample Village A");
    expect(v1.ngo).toBe("Sample NGO One");
    expect(v1.labels).toContain("sample");

    expect((await verifyToken("TF-SAMPLE-104")).state).toBe("PENDING");
    expect((await verifyToken("TF-SAMPLE-111")).state).toBe("REVOKED");
    expect((await verifyToken("TF-EXPIRED-001")).state).toBe("EXPIRED");
    expect((await verifyToken("TF-SAMPLE-108")).state).toBe("NOT_FOUND"); // pending-consent artisan
    expect((await verifyToken("nope")).state).toBe("NOT_FOUND");
  });
  it("heritage catalogue uses consented demonstration craft records", async () => {
    const rows = await getHeritageCrafts();
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.sample)).toBe(true);
  });

  it("uses the existing vault endpoints and authenticated NGO session", async () => {
    window.sessionStorage.clear();
    createAuthSession({
      access_token: "ngo-vault-token",
      token_type: "bearer",
      role: "ngo",
      ngo_id: "ngo_s1",
      expires_in_hours: 8,
    });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [],
    });
    vi.stubGlobal("fetch", fetchMock);

    await getManagedVaultDesigns();
    await getPublicVaultDesigns();
    await getVaultLicences();
    await registerVaultDesign({
      title: "Test design",
      community: "Test community",
      meaning: "A test description.",
      file_hash: "a".repeat(64),
      consent_status: "pending",
      licence_policy: "NOT_AVAILABLE",
      visibility: "private",
    });
    await requestVaultLicence({
      design_id: "design-1",
      requester: "Sample organization",
      purpose: "Educational materials",
      quantity: 3,
    });
    await decideVaultLicence("licence-1", { status: "APPROVED", fee: 100 });

    const calls = fetchMock.mock.calls;
    expect(calls.map(([url]) => url)).toEqual([
      "/api/vault/designs/manage",
      "/api/vault/designs",
      "/api/vault/licences",
      "/api/vault/designs",
      "/api/vault/licences",
      "/api/vault/licences/licence-1",
    ]);
    expect(new Headers(calls[0]?.[1]?.headers).get("Authorization")).toBe("Bearer ngo-vault-token");
    expect(JSON.parse(String(calls[3]?.[1]?.body))).toMatchObject({
      file_hash: "a".repeat(64),
      visibility: "private",
    });
    expect(JSON.parse(String(calls[4]?.[1]?.body))).toMatchObject({
      design_id: "design-1",
      quantity: 3,
    });
    expect(JSON.parse(String(calls[5]?.[1]?.body))).toEqual({
      status: "APPROVED",
      fee: 100,
    });
    clearAuthSession();
  });

  it("creates and updates NGO products through the authenticated product API", async () => {
    window.sessionStorage.clear();
    createAuthSession({
      access_token: "ngo-product-token",
      token_type: "bearer",
      role: "ngo",
      ngo_id: "ngo_s1",
      expires_in_hours: 8,
    });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: "product-1" }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const uploadedImage = "data:image/png;base64,encoded-file-content";

    await createNgoProduct({
      artisan_id: "artisan-1",
      craft_id: "craft-1",
      title: "Test product",
      description: "",
      images: [uploadedImage],
      materials: 10,
      hours: 2,
      rate: 5,
      ngo_cost: 1,
      shipping: 1,
    });
    await updateNgoProduct("product/1", {
      title: "Updated product",
      images: [uploadedImage],
    });

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/ngo/products",
      "/api/ngo/products/product%2F1",
    ]);
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("POST");
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe("PATCH");
    expect(new Headers(fetchMock.mock.calls[1]?.[1]?.headers).get("Authorization")).toBe(
      "Bearer ngo-product-token",
    );
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)).images).toEqual([uploadedImage]);
    clearAuthSession();
  });

  it("uses the existing authenticated order status endpoint", async () => {
    window.sessionStorage.clear();
    createAuthSession({
      access_token: "ngo-order-token",
      token_type: "bearer",
      role: "ngo",
      ngo_id: "ngo_s1",
      expires_in_hours: 8,
    });

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: "order-1", status: "NGO_CONFIRMED" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await updateNgoOrderStatus("order/1", "NGO_CONFIRMED");

    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/orders/order%2F1/status");
    const request = fetchMock.mock.calls[0]?.[1];
    expect(request?.method).toBe("PATCH");
    expect(request?.body).toBe(JSON.stringify({ status: "NGO_CONFIRMED" }));
    expect(new Headers(request?.headers).get("Authorization")).toBe("Bearer ngo-order-token");
    expect(new Headers(request?.headers).get("Content-Type")).toBe("application/json");
    clearAuthSession();
  });

  it("creates artisan products from the authenticated profile and supports audited admin relinking", async () => {
    window.sessionStorage.clear();
    createAuthSession({
      access_token: "artisan-product-token",
      token_type: "bearer",
      role: "artisan",
      ngo_id: null,
      artisan_id: "artisan-linked-1",
      expires_in_hours: 8,
    });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: "product-linked-1", artisan_id: "artisan-linked-1" }),
    });
    vi.stubGlobal("fetch", fetchMock);
    await createArtisanProduct({
      title: "My product",
      materials: 10,
      hours: 2,
      rate: 3,
      ngo_cost: 1,
      shipping: 1,
    });
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/artisan/products");
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).not.toHaveProperty("artisan_id");
    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get("Authorization")).toBe(
      "Bearer artisan-product-token",
    );
    clearAuthSession();

    createAuthSession({
      access_token: "admin-link-token",
      token_type: "bearer",
      role: "admin",
      ngo_id: null,
      expires_in_hours: 8,
    });
    await linkAdminArtisanAccount("user/1", {
      artisan_id: "artisan-confirmed-1",
      expected_artisan_id: null,
      artisan_confirmed: true,
      reason: "Confirmed this profile with the artisan.",
    });
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/admin/artisan-accounts/user%2F1/link");
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({
      artisan_id: "artisan-confirmed-1",
      expected_artisan_id: null,
      artisan_confirmed: true,
      reason: "Confirmed this profile with the artisan.",
    });
    clearAuthSession();
  });

  it("reads and records artisan consent through the authenticated self-service API", async () => {
    window.sessionStorage.clear();
    createAuthSession({
      access_token: "artisan-consent-token",
      token_type: "bearer",
      role: "artisan",
      ngo_id: null,
      artisan_id: "artisan-consent-1",
      expires_in_hours: 8,
    });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        consent_status: "consented",
        consent_updated_at: "2026-12-20T08:00:00+00:00",
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await getArtisanConsent();
    await updateArtisanConsent("accept");

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/artisan/consent",
      "/api/artisan/consent",
    ]);
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBeUndefined();
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe("POST");
    expect(fetchMock.mock.calls[1]?.[1]?.body).toBe(JSON.stringify({ decision: "accept" }));
    expect(new Headers(fetchMock.mock.calls[1]?.[1]?.headers).get("Authorization")).toBe(
      "Bearer artisan-consent-token",
    );
    clearAuthSession();
  });

  it("uses the existing Admin session for Studio writes without submitting consent", async () => {
    window.sessionStorage.clear();
    createAuthSession({
      access_token: "admin-studio-token",
      token_type: "bearer",
      role: "admin",
      ngo_id: null,
      expires_in_hours: 8,
    });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: "created-record" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await createAdminStudioArtisan({
      display_name: "Test artisan",
      village: "Sample Village",
      craft_id: "craft_warli",
      story: "Story supplied by the administrator.",
      years_experience: null,
      ngo_id: null,
    });
    await createAdminStudioProduct({
      artisan_id: "art_exact_profile",
      craft_id: "craft_warli",
      owner_ngo_id: "ngo_authorized",
      title: "Test product",
      materials: 10,
      hours: 2,
      rate: 3,
      ngo_cost: 1,
      shipping: 1,
      save_as_draft: true,
    });

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/admin/artisans",
      "/api/admin/products",
    ]);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).not.toHaveProperty(
      "consent_status",
    );
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toMatchObject({
      artisan_id: "art_exact_profile",
      owner_ngo_id: "ngo_authorized",
      save_as_draft: true,
    });
    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get("Authorization")).toBe(
      "Bearer admin-studio-token",
    );
    clearAuthSession();
  });
});

const keys = (o: object, p = ""): string[] =>
  Object.entries(o)
    .flatMap(([k, v]) => (typeof v === "object" ? keys(v, `${p}${k}.`) : [`${p}${k}`]))
    .sort();

it("en and hi locales have identical keys", () => {
  expect(keys(hi)).toEqual(keys(en));
});
