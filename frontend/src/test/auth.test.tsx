import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearAuthSession,
  createAuthSession,
  getDashboardPath,
  getDashboardLabel,
  getAuthSession,
  isRoleAllowed,
} from "@/lib/auth-session";
import { AuthProvider, useAuth } from "@/lib/auth";
import {
  login,
  protectedApiFetch,
  UnauthorizedApiError,
  ForbiddenApiError,
  getNgoArtisans,
  getNgoProducts,
  getNgoOrders,
  getNgoPayouts,
  getAdminQueue,
  updateNgoPayout,
  approveAdminTarget,
  revokeAdminTarget,
} from "@/api";
import { RequireRole } from "@/lib/RequireRole";

const navigateMock = vi.hoisted(() => vi.fn());

vi.mock("@tanstack/react-router", async () => {
  const actual =
    await vi.importActual<typeof import("@tanstack/react-router")>(
      "@tanstack/react-router",
    );
  return {
    ...actual,
    useNavigate: () => navigateMock,
  };
});

beforeEach(() => {
  window.sessionStorage.clear();
  vi.restoreAllMocks();
  navigateMock.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("authentication session", () => {
  it("stores and retrieves an admin session", () => {
    const session = createAuthSession({
      access_token: "test-admin-token",
      token_type: "bearer",
      role: "admin",
      ngo_id: null,
      expires_in_hours: 8,
    });

    expect(getAuthSession()).toEqual(session);
  });

  it("retains the forced password-change state and sends that session to setup", () => {
    const session = createAuthSession({
      access_token: "temporary-ngo-token",
      token_type: "bearer",
      role: "ngo",
      ngo_id: "ngo_s1",
      expires_in_hours: 8,
      must_change_password: true,
    });

    expect(session.mustChangePassword).toBe(true);
    expect(getAuthSession()?.mustChangePassword).toBe(true);
    expect(getDashboardPath("ngo", true)).toBe("/change-password");
  });

  it("clears an expired session", () => {
    createAuthSession({
      access_token: "expired-token",
      token_type: "bearer",
      role: "ngo",
      ngo_id: "ngo_s1",
      expires_in_hours: 0,
    });

    expect(getAuthSession()).toBeNull();
  });

  it("accepts an Artisan session linked to its profile", () => {
    const session = createAuthSession({
      access_token: "artisan-token",
      token_type: "bearer",
      role: "artisan",
      ngo_id: null,
      artisan_id: "art_123",
      expires_in_hours: 8,
    });
    expect(session.artisanId).toBe("art_123");
    expect(getAuthSession()).toEqual(session);
    expect(getDashboardPath("artisan")).toBe("/artisan/dashboard");
    expect(getDashboardLabel("artisan")).toBe("Artisan Dashboard");
  });

  it("rejects unsupported roles and unlinked Artisan sessions", () => {
    expect(() =>
      createAuthSession({
        access_token: "unsupported-token",
        token_type: "bearer",
        role: "superuser" as "admin",
        ngo_id: null,
        expires_in_hours: 8,
      }),
    ).toThrow("Unsupported role");
    expect(() =>
      createAuthSession({
        access_token: "unlinked-artisan-token",
        token_type: "bearer",
        role: "artisan",
        ngo_id: null,
        expires_in_hours: 8,
      }),
    ).toThrow("missing its profile link");
  });

  it("returns role-specific dashboard paths and denies cross-role access", () => {
    expect(getDashboardPath("admin")).toBe("/admin/dashboard");
    expect(getDashboardPath("ngo")).toBe("/ngo/dashboard");
    expect(getDashboardPath("artisan")).toBe("/artisan/dashboard");
    expect(getDashboardLabel("admin")).toBe("Admin Dashboard");
    expect(getDashboardLabel("ngo")).toBe("NGO Dashboard");
    expect(getDashboardLabel("artisan")).toBe("Artisan Dashboard");
    expect(isRoleAllowed("admin", ["admin"])).toBe(true);
    expect(isRoleAllowed("ngo", ["admin"])).toBe(false);
    expect(isRoleAllowed("admin", ["ngo"])).toBe(false);
    expect(isRoleAllowed("artisan", ["artisan"])).toBe(true);
    expect(isRoleAllowed("artisan", ["admin", "ngo"])).toBe(false);
  });

  it("allows Admin dashboard access only for Admin", () => {
    createAuthSession({
      access_token: "admin-token",
      token_type: "bearer",
      role: "admin",
      ngo_id: null,
      expires_in_hours: 8,
    });
    render(
      <AuthProvider>
        <RequireRole allowedRoles={["admin"]}>
          <div>Admin dashboard content</div>
        </RequireRole>
      </AuthProvider>,
    );
    expect(screen.getByText("Admin dashboard content")).toBeInTheDocument();
  });

  it("allows NGO dashboard access only for NGO", () => {
    createAuthSession({
      access_token: "ngo-token",
      token_type: "bearer",
      role: "ngo",
      ngo_id: "ngo_s1",
      expires_in_hours: 8,
    });
    render(
      <AuthProvider>
        <RequireRole allowedRoles={["ngo"]}>
          <div>NGO dashboard content</div>
        </RequireRole>
      </AuthProvider>,
    );
    expect(screen.getByText("NGO dashboard content")).toBeInTheDocument();
  });

  it("allows Artisan dashboard access only for a linked Artisan", () => {
    createAuthSession({
      access_token: "artisan-token",
      token_type: "bearer",
      role: "artisan",
      ngo_id: null,
      artisan_id: "art_123",
      expires_in_hours: 8,
    });
    render(
      <AuthProvider>
        <RequireRole allowedRoles={["artisan"]}>
          <div>Artisan dashboard content</div>
        </RequireRole>
      </AuthProvider>,
    );
    expect(screen.getByText("Artisan dashboard content")).toBeInTheDocument();
  });

  it("redirects unauthenticated direct access to login", async () => {
    render(
      <AuthProvider>
        <RequireRole allowedRoles={["admin"]}>
          <div>Protected content</div>
        </RequireRole>
      </AuthProvider>,
    );
    await waitFor(() => {
      expect(navigateMock).toHaveBeenCalledWith({ to: "/login" });
    });
  });

  it("redirects NGO cross-role direct access to the NGO dashboard", async () => {
    createAuthSession({
      access_token: "ngo-token",
      token_type: "bearer",
      role: "ngo",
      ngo_id: "ngo_s1",
      expires_in_hours: 8,
    });
    render(
      <AuthProvider>
        <RequireRole allowedRoles={["admin"]}>
          <div>Protected content</div>
        </RequireRole>
      </AuthProvider>,
    );
    await waitFor(() => {
      expect(navigateMock).toHaveBeenCalledWith({ to: "/ngo/dashboard" });
    });
  });

  it("blocks protected portal content until the temporary password changes", async () => {
    createAuthSession({
      access_token: "temporary-ngo-token",
      token_type: "bearer",
      role: "ngo",
      ngo_id: "ngo_s1",
      expires_in_hours: 8,
      must_change_password: true,
    });
    render(
      <AuthProvider>
        <RequireRole allowedRoles={["ngo"]}>
          <div>NGO dashboard content</div>
        </RequireRole>
      </AuthProvider>,
    );

    expect(screen.queryByText("NGO dashboard content")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(navigateMock).toHaveBeenCalledWith({ to: "/change-password" });
    });
  });

  it("logs out and clears the session", () => {
    function Harness() {
      const { session, logout } = useAuth();
      return (
        <button type="button" onClick={logout}>
          {session ? "Signed in" : "Signed out"}
        </button>
      );
    }

    createAuthSession({
      access_token: "test-token",
      token_type: "bearer",
      role: "ngo",
      ngo_id: "ngo_s1",
      expires_in_hours: 8,
    });

    render(
      <AuthProvider>
        <Harness />
      </AuthProvider>,
    );
    expect(screen.getByText("Signed in")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Signed in"));
    expect(screen.getByText("Signed out")).toBeInTheDocument();
    expect(getAuthSession()).toBeNull();
  });
});

describe("authentication API", () => {
  it("logs in successfully", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          access_token: "test-token",
          token_type: "bearer",
          role: "admin",
          ngo_id: null,
          expires_in_hours: 8,
        }),
      }),
    );

    await expect(
      login({ username: "admin", password: "test-password" }),
    ).resolves.toMatchObject({ role: "admin", token_type: "bearer" });
  });

  it("accepts an Artisan login response with its profile link", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          access_token: "artisan-token",
          token_type: "bearer",
          role: "artisan",
          ngo_id: null,
          artisan_id: "art_123",
          expires_in_hours: 8,
        }),
      }),
    );
    await expect(
      login({ username: "artisan", password: "a-long-test-password" }),
    ).resolves.toMatchObject({ role: "artisan", artisan_id: "art_123" });
  });

  it("returns invalid credentials as an authentication error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ detail: "Wrong username or password" }),
      }),
    );

    await expect(
      login({ username: "admin", password: "wrong" }),
    ).rejects.toMatchObject({
      status: 401,
      detail: "Wrong username or password",
    });
  });

  it("adds the bearer Authorization header to protected requests", async () => {
    createAuthSession({
      access_token: "protected-token",
      token_type: "bearer",
      role: "admin",
      ngo_id: null,
      expires_in_hours: 8,
    });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(protectedApiFetch("/api/admin/queue")).resolves.toEqual({ ok: true });
    expect(fetchMock.mock.calls[0]?.[1]?.headers.get("Authorization")).toBe(
      "Bearer protected-token",
    );
  });

  it("clears the session on an unauthorized protected response", async () => {
    createAuthSession({
      access_token: "expired-token",
      token_type: "bearer",
      role: "admin",
      ngo_id: null,
      expires_in_hours: 8,
    });
    render(
      <AuthProvider>
        <div>Authorized provider</div>
      </AuthProvider>,
    );
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ detail: "Login required" }),
      }),
    );

    const listener = vi.fn();
    window.addEventListener("trifair:unauthorized", listener);

    await expect(
      protectedApiFetch("/api/admin/queue"),
    ).rejects.toBeInstanceOf(UnauthorizedApiError);

    expect(listener).toHaveBeenCalled();
    await waitFor(() => {
      expect(getAuthSession()).toBeNull();
    });
    window.removeEventListener("trifair:unauthorized", listener);
  });

  it("keeps the session on a forbidden protected response", async () => {
    createAuthSession({
      access_token: "ngo-token",
      token_type: "bearer",
      role: "ngo",
      ngo_id: "ngo_s1",
      expires_in_hours: 8,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        json: async () => ({ detail: "Admin only" }),
      }),
    );

    await expect(
      protectedApiFetch("/api/admin/queue"),
    ).rejects.toMatchObject({ status: 403, detail: "Admin only" });
    expect(getAuthSession()?.role).toBe("ngo");
  });

  it("uses NGO and Admin dashboard endpoint paths", async () => {
    createAuthSession({
      access_token: "role-token",
      token_type: "bearer",
      role: "ngo",
      ngo_id: "ngo_s1",
      expires_in_hours: 8,
    });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [],
    });
    vi.stubGlobal("fetch", fetchMock);

    await getNgoArtisans();
    await getNgoProducts();
    await getNgoOrders();
    await getNgoPayouts();
    const paths = fetchMock.mock.calls.map((call) => String(call[0]));
    expect(paths).toContain("/api/ngo/artisans");
    expect(paths).toContain("/api/ngo/products");
    expect(paths).toContain("/api/ngo/orders");
    expect(paths).toContain("/api/ngo/payouts");

    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ngos: [], products: [], price_reviews: [] }),
    });
    await getAdminQueue();
    expect(fetchMock.mock.calls.at(-1)?.[0]).toBe("/api/admin/queue");
  });

  it("uses the existing payout and approval mutation paths", async () => {
    createAuthSession({
      access_token: "role-token",
      token_type: "bearer",
      role: "admin",
      ngo_id: null,
      expires_in_hours: 8,
    });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: "target", status: "VERIFIED" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await approveAdminTarget("prod_1", {
      type: "product",
      checklist: { craft_claim: true, evidence: true, price: true, consent: true },
    });
    await revokeAdminTarget("prod_1", { type: "product", reason: "Test revoke" });

    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/admin/approve/prod_1");
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("POST");
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/admin/revoke/prod_1");
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe("POST");
  });
});
