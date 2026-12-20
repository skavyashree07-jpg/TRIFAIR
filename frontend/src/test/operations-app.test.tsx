import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { NgoArtisan, NgoProduct } from "@/types";
import OperationsApp from "@/operations/OperationsApp";

const api = vi.hoisted(() => ({
  approveAdminTarget: vi.fn(),
  createNgoArtisan: vi.fn(),
  createNgoProduct: vi.fn(),
  getAdminAudit: vi.fn(),
  getAdminQueue: vi.fn(),
  getAdminScanAlerts: vi.fn(),
  getNgoArtisans: vi.fn(),
  getNgoOrders: vi.fn(),
  getNgoPayouts: vi.fn(),
  getNgoProducts: vi.fn(),
  revokeAdminTarget: vi.fn(),
  updateNgoPayout: vi.fn(),
  verifyAdminAudit: vi.fn(),
}));

vi.mock("@/api", () => api);

const artisanA: NgoArtisan = {
  id: "art_duplicate_name_a",
  ngo_id: "ngo_one",
  display_name: "Lakshmi Devi",
  village: "Village A",
  craft_id: "craft_warli",
  story: "",
  consent_status: "pending",
  endorsed_by: null,
  status: "ACTIVE",
  sample: false,
};
const artisanB: NgoArtisan = {
  ...artisanA,
  id: "art_confirmed_profile_b",
  village: "Village B",
  craft_id: "craft_mysore_silk",
  consent_status: "consented",
};
const suspendedArtisan: NgoArtisan = {
  ...artisanA,
  id: "art_suspended",
  status: "SUSPENDED",
};

describe("NGO Operations product selection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    api.getNgoArtisans.mockResolvedValue([artisanA, artisanB, suspendedArtisan]);
    api.getNgoProducts.mockResolvedValue([]);
    api.getNgoOrders.mockResolvedValue([]);
    api.getNgoPayouts.mockResolvedValue([]);
    api.createNgoProduct.mockResolvedValue({
      id: "prod_selected_profile",
      artisan_id: artisanB.id,
      craft_id: artisanB.craft_id,
    } as NgoProduct);
  });

  it("submits the explicitly selected active profile ID and its craft despite duplicate names", async () => {
    render(<OperationsApp role="ngo" />);

    fireEvent.click(await screen.findByRole("button", { name: "Product wizard" }));
    const profileSelect = await screen.findByLabelText("Artisan profile");
    expect(profileSelect).toHaveValue("");
    expect(screen.queryByRole("option", { name: /art_suspended/ })).not.toBeInTheDocument();

    fireEvent.change(profileSelect, { target: { value: artisanB.id } });
    fireEvent.change(screen.getByLabelText("Product title"), {
      target: { value: "Mysore Silk" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Submit for admin review" }));

    await waitFor(() => {
      expect(api.createNgoProduct).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Mysore Silk",
          artisan_id: artisanB.id,
          craft_id: artisanB.craft_id,
        }),
      );
    });
  });
});
