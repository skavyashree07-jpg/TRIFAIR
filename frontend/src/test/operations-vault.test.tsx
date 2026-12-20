import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { VaultDesign, VaultLicence } from "@/types";
import { DesignVault } from "@/operations/DesignVault";

const api = vi.hoisted(() => ({
  decideVaultLicence: vi.fn(),
  getManagedVaultDesigns: vi.fn(),
  getPublicVaultDesigns: vi.fn(),
  getVaultLicences: vi.fn(),
  registerVaultDesign: vi.fn(),
  requestVaultLicence: vi.fn(),
}));

vi.mock("@/api", () => api);

const publicDesign: VaultDesign = {
  id: "design-public",
  community: "Sample community",
  title: "Community pattern",
  meaning: "A sample description.",
  file_hash: "a".repeat(64),
  hash_algorithm: "SHA-256",
  registered_on: "2026-12-18",
  consent_status: "consented",
  licence_policy: "COMMERCIAL",
  licence_terms: "Available for commercial use on request and approval.",
  visibility: "public",
  note: "A dated record.",
  sample: false,
};

const requestedLicence: VaultLicence = {
  id: "licence-1",
  design_id: publicDesign.id,
  requester: "Sample organization",
  purpose: "Educational materials",
  quantity: 12,
  status: "REQUESTED",
  fee: null,
};

describe("NGO and Admin Design Vault integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getManagedVaultDesigns.mockResolvedValue([publicDesign]);
    api.getPublicVaultDesigns.mockResolvedValue([publicDesign]);
    api.getVaultLicences.mockResolvedValue([]);
    api.decideVaultLicence.mockResolvedValue({
      ...requestedLicence,
      status: "APPROVED",
      fee: 0,
    });
    api.registerVaultDesign.mockResolvedValue(publicDesign);
    api.requestVaultLicence.mockResolvedValue(requestedLicence);
  });

  it("renders passport data from the backend and shows an empty state when none exists", async () => {
    api.getPublicVaultDesigns.mockResolvedValueOnce([publicDesign]);
    const view = render(<DesignVault page="passport" role="ngo" />);

    expect(await screen.findByText("Community pattern")).toBeInTheDocument();
    expect(screen.getByText(publicDesign.file_hash)).toBeInTheDocument();
    expect(api.getManagedVaultDesigns).toHaveBeenCalledOnce();
    expect(api.getPublicVaultDesigns).toHaveBeenCalledOnce();
    expect(api.getVaultLicences).toHaveBeenCalledOnce();
    view.unmount();

    api.getPublicVaultDesigns.mockResolvedValueOnce([]);
    const emptyView = render(<DesignVault page="passport" role="ngo" />);
    expect(
      await emptyView.findByText("No consented public design passports are available."),
    ).toBeInTheDocument();
  });

  it("saves licence decisions through the API and refreshes the backend state", async () => {
    api.getVaultLicences
      .mockResolvedValueOnce([requestedLicence])
      .mockResolvedValueOnce([{ ...requestedLicence, status: "APPROVED", fee: 0 }]);
    render(<DesignVault page="licences" role="ngo" />);

    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(api.decideVaultLicence).toHaveBeenCalledWith("licence-1", {
        status: "APPROVED",
        fee: 0,
      });
    });
    expect(
      await screen.findByText("Approved. No royalty fee is due."),
    ).toBeInTheDocument();
  });

  it("requests a licence for the displayed default design", async () => {
    render(<DesignVault page="licences" role="ngo" />);

    fireEvent.change(await screen.findByLabelText("Requester"), {
      target: { value: "Sample organization" },
    });
    fireEvent.change(screen.getByLabelText("Purpose"), {
      target: { value: "Educational materials" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Submit request" }));

    await waitFor(() => {
      expect(api.requestVaultLicence).toHaveBeenCalledWith({
        design_id: publicDesign.id,
        requester: "Sample organization",
        purpose: "Educational materials",
        quantity: 1,
      });
    });
  });

  it("shows loading failures and allows retry", async () => {
    api.getManagedVaultDesigns
      .mockRejectedValueOnce(new Error("Vault request failed"))
      .mockResolvedValueOnce([]);
    render(<DesignVault page="register" role="ngo" />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Vault request failed");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(api.getManagedVaultDesigns).toHaveBeenCalledTimes(2);
    });
  });
});
