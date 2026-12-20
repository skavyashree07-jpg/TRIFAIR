import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  createNgoArtisan: vi.fn(),
  generateAiNgoSummary: vi.fn(),
  getCrafts: vi.fn(),
  getNgoArtisans: vi.fn(),
  getNgoOrders: vi.fn(),
  getNgoPayouts: vi.fn(),
  getNgoProducts: vi.fn(),
  updateNgoOrderStatus: vi.fn(),
  updateNgoPayout: vi.fn(),
}));

vi.mock("@/api", () => ({
  ...api,
  ForbiddenApiError: class ForbiddenApiError extends Error {},
}));

vi.mock("@/operations/DesignVault", () => ({
  DesignVault: ({ page }: { page: string }) => <p data-testid="vault-page">{page}</p>,
}));

import { NgoPortalPageContent } from "@/components/portal/NgoPortalPages";
import type { Craft, NgoArtisan, NgoOrder } from "@/types";

const crafts: Craft[] = [
  {
    id: "craft_warli",
    name: "Warli painting",
    tribe: "Warli",
    region: "Maharashtra",
    history: "",
    steps: [],
    symbols: [],
    gi_status: { status: "unverified", registry_url: null, verified_on: null },
    consent_status: "consented",
    reviewed_on: "",
  },
];

const artisan: NgoArtisan = {
  id: "artisan_1",
  ngo_id: "ngo_1",
  display_name: "Mira Dhurve",
  village: "Dahanu",
  craft_id: "craft_warli",
  story: "",
  consent_status: "pending",
  endorsed_by: null,
  status: "ACTIVE",
  sample: false,
};

const order: NgoOrder = {
  id: "order_1",
  product_id: "product_1",
  quantity: 2,
  total: 1400,
  artisan_share: 1200,
  buyer_label: null,
  status: "PLACED",
  payment_status: "UNPAID",
  created_at: "2025-01-03T10:00:00Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  api.createNgoArtisan.mockResolvedValue(artisan);
  api.generateAiNgoSummary.mockResolvedValue({
    ai_generated: true,
    source: "authenticated_ngo_records",
    data_snapshot: {
      artisans_by_status: { ACTIVE: 1 },
      products_by_status: { PENDING: 2 },
      orders_by_status: { PLACED: 1 },
      recent_orders: [],
    },
    generated: {
      summary: "One artisan and two products are in the current records.",
      suggestions: ["Review pending products."],
    },
  });
  api.getCrafts.mockResolvedValue(crafts);
  api.getNgoArtisans.mockResolvedValue([artisan]);
  api.getNgoOrders.mockResolvedValue([order]);
  api.getNgoPayouts.mockResolvedValue([]);
  api.getNgoProducts.mockResolvedValue([]);
  api.updateNgoOrderStatus.mockResolvedValue({ ...order, status: "NGO_CONFIRMED" });
  api.updateNgoPayout.mockResolvedValue({});
});

describe("NGO portal pages", () => {
  it("shows loading and then real overview totals and recent orders", async () => {
    let finishOrders!: (value: NgoOrder[]) => void;
    api.getNgoOrders.mockReturnValue(
      new Promise((resolve) => {
        finishOrders = resolve;
      }),
    );

    render(<NgoPortalPageContent page="overview" />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading portal data");
    finishOrders([order]);

    expect(await screen.findByRole("heading", { name: "NGO overview" })).toBeInTheDocument();
    expect(screen.getByText("Recent orders")).toBeInTheDocument();
    expect(screen.getByText("order_1")).toBeInTheDocument();
    expect(api.getNgoProducts).toHaveBeenCalledOnce();
    expect(api.getNgoPayouts).toHaveBeenCalledOnce();
  });

  it("shows NGO-scoped AI summary loading, actual records, and suggestions", async () => {
    let finishSummary!: (value: Awaited<ReturnType<typeof api.generateAiNgoSummary>>) => void;
    api.generateAiNgoSummary.mockReturnValue(
      new Promise((resolve) => {
        finishSummary = resolve;
      }),
    );
    render(<NgoPortalPageContent page="overview" />);
    await screen.findByRole("heading", { name: "NGO overview" });
    fireEvent.click(screen.getByRole("button", { name: "Generate summary" }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Generating an AI summary from your records",
    );
    finishSummary({
      ai_generated: true,
      source: "authenticated_ngo_records",
      data_snapshot: {
        artisans_by_status: { ACTIVE: 1 },
        products_by_status: { PENDING: 2 },
        orders_by_status: { PLACED: 1 },
        recent_orders: [],
      },
      generated: {
        summary: "One artisan and two products are in the current records.",
        suggestions: ["Review pending products."],
      },
    });

    expect(await screen.findByText("AI-generated summary")).toBeInTheDocument();
    expect(
      screen.getByText("One artisan and two products are in the current records."),
    ).toBeInTheDocument();
    expect(screen.getByText("Products: 2 PENDING")).toBeInTheDocument();
    expect(screen.getByText("Review pending products.")).toBeInTheDocument();
  });

  it("shows NGO AI summary errors without presenting a generated result", async () => {
    api.generateAiNgoSummary.mockRejectedValue(new Error("Summary service unavailable"));
    render(<NgoPortalPageContent page="overview" />);
    await screen.findByRole("heading", { name: "NGO overview" });
    fireEvent.click(screen.getByRole("button", { name: "Generate summary" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Summary service unavailable");
    expect(screen.queryByText("AI-generated summary")).not.toBeInTheDocument();
  });

  it("creates NGO artisan profiles with consent pending", async () => {
    api.getNgoArtisans.mockResolvedValueOnce([]).mockResolvedValue([artisan]);
    render(<NgoPortalPageContent page="artisans" />);
    fireEvent.click(await screen.findByRole("button", { name: "Create artisan profile" }));

    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Mira Dhurve" } });
    fireEvent.change(screen.getByLabelText("Village"), { target: { value: "Dahanu" } });
    fireEvent.change(screen.getByLabelText("Craft"), { target: { value: "craft_warli" } });
    fireEvent.click(screen.getByRole("button", { name: "Create profile" }));

    await waitFor(() => {
      expect(api.createNgoArtisan).toHaveBeenCalledWith({
        display_name: "Mira Dhurve",
        village: "Dahanu",
        craft_id: "craft_warli",
        story: "",
      });
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Artisan profile created");
  });

  it("advances orders only through the supported next status", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<NgoPortalPageContent page="orders" />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirm order" }));

    await waitFor(() => {
      expect(api.updateNgoOrderStatus).toHaveBeenCalledWith("order_1", "NGO_CONFIRMED");
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Order updated to NGO_CONFIRMED");
  });

  it("shows an API error with a retry action", async () => {
    api.getNgoPayouts
      .mockRejectedValueOnce(new Error("Payout service unavailable"))
      .mockResolvedValueOnce([]);

    render(<NgoPortalPageContent page="payouts" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Payout service unavailable");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("heading", { name: "Earnings & payouts" })).toBeInTheDocument();
    expect(screen.getByText("No payouts are available.")).toBeInTheDocument();
  });

  it("keeps the existing Design Vault views available as tabs", async () => {
    render(<NgoPortalPageContent page="vault" />);
    expect(screen.getByTestId("vault-page")).toHaveTextContent("register");
    fireEvent.click(screen.getByRole("tab", { name: "Public passports" }));
    expect(screen.getByTestId("vault-page")).toHaveTextContent("passport");
    fireEvent.click(screen.getByRole("tab", { name: "Licence desk" }));
    expect(screen.getByTestId("vault-page")).toHaveTextContent("licences");
    expect(api.getNgoOrders).not.toHaveBeenCalled();
  });
});
