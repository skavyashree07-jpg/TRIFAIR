import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as api from "@/api";
import { AuthProvider } from "@/lib/auth";
import { createAuthSession } from "@/lib/auth-session";
import { ArtisanDashboardPage } from "@/routes/artisan/dashboard";
import { ArtisanRegistrationPage } from "@/routes/artisan/register";
import { LoginPage } from "@/routes/login";
import { ArtisanConsentPage } from "@/routes/artisan/consent";
import type { ArtisanOrder, ArtisanPayout, ArtisanProduct, ArtisanProfile } from "@/types";

const navigateMock = vi.hoisted(() => vi.fn());

vi.mock("@tanstack/react-router", async () => {
  const actual =
    await vi.importActual<typeof import("@tanstack/react-router")>("@tanstack/react-router");
  return {
    ...actual,
    useNavigate: () => navigateMock,
    Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
      <a href={to}>{children}</a>
    ),
  };
});

const profile: ArtisanProfile = {
  id: "art_portal_1",
  ngo_id: null,
  display_name: "Mira Sample",
  village: "Example Village",
  craft_id: "craft_warli",
  story: "A sample artisan story.",
  consent_status: "pending",
  endorsed_by: null,
  status: "ACTIVE",
  account_status: "ACTIVE",
  sample: false,
};

const product: ArtisanProduct = {
  id: "prod_portal_1",
  artisan_id: profile.id,
  craft_id: profile.craft_id,
  title: "Sample wall art",
  description: "",
  images: [],
  qr_token: "signed.public.token",
  status: "PENDING",
  price: {
    components: { materials: 50, labour: 100, ngo: 0, shipping: 0, fee: 0 },
    total: 150,
    artisan_share: 150,
    artisan_pct: 100,
    charged_total: 150,
  },
};

const order: ArtisanOrder = {
  id: "order_portal_1",
  product_id: product.id,
  product_title: product.title,
  quantity: 1,
  total: 150,
  artisan_share: 150,
  status: "PLACED",
  payment_status: "UNPAID",
  created_at: "2026-12-18T10:00:00Z",
};

const payout: ArtisanPayout = {
  id: "payout_portal_1",
  order_id: order.id,
  licence_id: null,
  kind: "SALE",
  amount: 150,
  status: "PENDING",
  paid_on: null,
};

function artisanSession() {
  createAuthSession({
    access_token: "artisan-session-token",
    token_type: "bearer",
    role: "artisan",
    ngo_id: null,
    artisan_id: profile.id,
    expires_in_hours: 8,
  });
}

beforeEach(() => {
  window.sessionStorage.clear();
  vi.restoreAllMocks();
  navigateMock.mockReset();
  vi.spyOn(api, "getArtisanEligibleNgos").mockResolvedValue([]);
  vi.spyOn(api, "getArtisanNgoRelationships").mockResolvedValue([]);
});

describe("Artisan dashboard", () => {
  it("shows loading state before real API data resolves", async () => {
    artisanSession();
    let resolveProfile!: (value: ArtisanProfile) => void;
    vi.spyOn(api, "getArtisanProfile").mockReturnValue(
      new Promise((resolve) => {
        resolveProfile = resolve;
      }),
    );
    vi.spyOn(api, "getArtisanProducts").mockResolvedValue([]);
    vi.spyOn(api, "getArtisanOrders").mockResolvedValue([]);
    vi.spyOn(api, "getArtisanPayouts").mockResolvedValue([]);

    render(
      <AuthProvider>
        <ArtisanDashboardPage />
      </AuthProvider>,
    );
    expect(screen.getByText("Loading Artisan records…")).toBeInTheDocument();
    resolveProfile(profile);
    expect(await screen.findByText("Account overview")).toBeInTheDocument();
  });

  it("shows owned profile, products, orders and payout information", async () => {
    artisanSession();
    vi.spyOn(api, "getArtisanProfile").mockResolvedValue(profile);
    vi.spyOn(api, "getArtisanProducts").mockResolvedValue([product]);
    vi.spyOn(api, "getArtisanOrders").mockResolvedValue([order]);
    vi.spyOn(api, "getArtisanPayouts").mockResolvedValue([payout]);

    render(
      <AuthProvider>
        <ArtisanDashboardPage />
      </AuthProvider>,
    );
    expect(await screen.findByText("Mira Sample")).toBeInTheDocument();
    expect(screen.getByText("Independent")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Consent & Privacy" })).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "My Products" }));
    expect(screen.getByText("Sample wall art")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "My Orders" }));
    expect(screen.getByText("order_portal_1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Earnings / Payouts" }));
    expect(screen.getByText("payout_portal_1")).toBeInTheDocument();
    expect(screen.getByText(/read-only for payout records/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "My Profile" }));
    fireEvent.change(screen.getByLabelText("Display name"), {
      target: { value: "Mira Updated" },
    });
    vi.spyOn(api, "updateArtisanProfile").mockResolvedValue({
      ...profile,
      display_name: "Mira Updated",
    });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByText("Profile changes saved.")).toBeInTheDocument();
    expect(api.updateArtisanProfile).toHaveBeenCalledWith({
      display_name: "Mira Updated",
      village: profile.village,
      story: profile.story,
    });
  });

  it("shows API failures and provides retry", async () => {
    artisanSession();
    vi.spyOn(api, "getArtisanProfile").mockRejectedValue(new Error("Service unavailable"));
    vi.spyOn(api, "getArtisanProducts").mockRejectedValue(new Error("Service unavailable"));
    vi.spyOn(api, "getArtisanOrders").mockRejectedValue(new Error("Service unavailable"));
    vi.spyOn(api, "getArtisanPayouts").mockRejectedValue(new Error("Service unavailable"));

    render(
      <AuthProvider>
        <ArtisanDashboardPage />
      </AuthProvider>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Service unavailable");
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});

describe("Artisan consent and privacy", () => {
  it("loads the saved consent decision and records withdrawal without losing it on revisit", async () => {
    artisanSession();
    const savedConsent = {
      consent_status: "consented" as const,
      consent_updated_at: "2026-12-19T10:30:00+00:00",
    };
    vi.spyOn(api, "getArtisanConsent").mockResolvedValue(savedConsent);
    vi.spyOn(api, "updateArtisanConsent").mockResolvedValue({
      consent_status: "withdrawn",
      consent_updated_at: "2026-12-20T08:00:00+00:00",
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);

    render(
      <AuthProvider>
        <ArtisanConsentPage />
      </AuthProvider>,
    );

    expect(await screen.findByText("Current status: Consent active")).toBeInTheDocument();
    expect(screen.getByText(/Last decision recorded/)).toBeInTheDocument();
    expect(screen.getByText(/display name, village, craft and story/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Withdraw consent" }));
    expect(await screen.findByText("Current status: Withdrawn")).toBeInTheDocument();
    expect(api.updateArtisanConsent).toHaveBeenCalledWith("withdraw");
    expect(window.confirm).toHaveBeenCalled();
  });

  it("shows accept and decline for an undecided artisan and persists decline", async () => {
    artisanSession();
    vi.spyOn(api, "getArtisanConsent").mockResolvedValue({
      consent_status: "pending",
      consent_updated_at: null,
    });
    vi.spyOn(api, "updateArtisanConsent")
      .mockResolvedValueOnce({
        consent_status: "declined",
        consent_updated_at: "2026-12-20T08:00:00+00:00",
      })
      .mockResolvedValueOnce({
        consent_status: "consented",
        consent_updated_at: "2026-12-20T08:30:00+00:00",
      });

    render(
      <AuthProvider>
        <ArtisanConsentPage />
      </AuthProvider>,
    );

    expect(await screen.findByText("Current status: No decision recorded")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Decline consent" }));
    expect(await screen.findByText("Current status: Declined")).toBeInTheDocument();
    expect(api.updateArtisanConsent).toHaveBeenCalledWith("decline");
    expect(screen.getByRole("status")).toHaveTextContent("decision to decline has been recorded");
    fireEvent.click(screen.getByRole("button", { name: "Accept consent" }));
    expect(await screen.findByText("Current status: Consent active")).toBeInTheDocument();
    expect(api.updateArtisanConsent).toHaveBeenNthCalledWith(2, "accept");
  });
});

describe("Artisan registration and login", () => {
  it("submits a new profile request and clearly shows pending approval", async () => {
    vi.spyOn(api, "getCrafts").mockResolvedValue([
      {
        id: "craft_warli",
        name: "Warli painting",
        tribe: "Sample",
        region: "Sample region",
        history: "",
        steps: [],
        symbols: [],
        gi_status: { status: "unverified", registry_url: null, verified_on: null },
        consent_status: "consented",
        reviewed_on: "",
      },
    ]);
    vi.spyOn(api, "registerArtisanAccount").mockResolvedValue({
      status: "PENDING",
      message: "Registration submitted. An administrator must approve the account before sign-in.",
    });
    render(<ArtisanRegistrationPage />);
    const submitButton = screen.getByRole("button", { name: "Submit account request" });
    await waitFor(() => expect(submitButton).toBeEnabled());

    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Mira Sample" } });
    fireEvent.change(screen.getByLabelText("Village"), { target: { value: "Example Village" } });
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "mira_sample" } });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "a-long-test-password" },
    });
    fireEvent.click(submitButton);

    expect(await screen.findByRole("status")).toHaveTextContent("administrator must approve");
    expect(api.registerArtisanAccount).toHaveBeenCalledWith({
      username: "mira_sample",
      password: "a-long-test-password",
      display_name: "Mira Sample",
      village: "Example Village",
      craft_id: "craft_warli",
    });
  });

  it("shows the backend pending-approval response during login", async () => {
    vi.spyOn(api, "login").mockRejectedValue(
      new api.AuthApiError(403, "Artisan account is pending administrator approval."),
    );
    render(
      <AuthProvider>
        <LoginPage />
      </AuthProvider>,
    );
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "mira_sample" } });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "a-long-test-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("pending administrator approval");
    });
  });

  it.each([
    ["admin", null, undefined, "/admin/dashboard"],
    ["ngo", "ngo_sample", undefined, "/ngo/dashboard"],
    ["artisan", null, "art_sample", "/artisan/dashboard"],
  ] as const)(
    "routes a successful %s login to its role dashboard",
    async (role, ngoId, artisanId, path) => {
      vi.spyOn(api, "login").mockResolvedValue({
        access_token: "successful-login-token",
        token_type: "bearer",
        role,
        ngo_id: ngoId,
        ...(artisanId ? { artisan_id: artisanId } : {}),
        expires_in_hours: 8,
      });
      render(
        <AuthProvider>
          <LoginPage />
        </AuthProvider>,
      );
      fireEvent.change(screen.getByLabelText("Username"), { target: { value: "sample_user" } });
      fireEvent.change(screen.getByLabelText("Password"), { target: { value: "sample-password" } });
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

      await waitFor(() => expect(navigateMock).toHaveBeenCalledWith({ to: path }));
    },
  );
});
