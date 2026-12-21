import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  approveAdminTarget: vi.fn(),
  archiveAdminArtisanRecords: vi.fn(),
  getAdminArtisanRemovalPreview: vi.fn(),
  getAdminAudit: vi.fn(),
  getAdminOverview: vi.fn(),
  getAdminQueue: vi.fn(),
  getAdminScanAlerts: vi.fn(),
  getArtisans: vi.fn(),
  getCrafts: vi.fn(),
  linkAdminArtisanAccount: vi.fn(),
  provisionAdminNgoAccount: vi.fn(),
  reconcileAdminProductArtisan: vi.fn(),
  formatPrice: vi.fn((amount: number) => `₹${amount}`),
  revokeAdminTarget: vi.fn(),
  verifyAdminAudit: vi.fn(),
}));

vi.mock("@/api", () => ({
  ...api,
  ForbiddenApiError: class ForbiddenApiError extends Error {},
}));

import { AdminDashboardContent } from "@/routes/admin/dashboard";
import {
  AdminArtisanApprovalContent,
  AdminNgoAccountManagementContent,
  AdminProductVerificationContent,
} from "@/components/portal/AdminPortalPages";

const emptyQueue = {
  ngos: [],
  ngo_accounts: [],
  products: [],
  products_all: [],
  artisan_accounts: [],
  price_reviews: [],
};
const emptyOverview = {
  artisans: { total: 0, active: 0, suspended: 0 },
  ngos: { total: 0, pending: 0, active: 0, revoked: 0 },
  products: { total: 0, pending: 0, verified: 0, revoked: 0 },
  artisan_accounts: { total: 0, pending: 0, active: 0, rejected: 0 },
};
const removalPreview = {
  artisan_ids: ["art_3ae823db68", "art_64150b92e6"],
  product_id: "prod_1b25712299",
  profiles: [
    {
      id: "art_3ae823db68",
      display_name: "Lakshmi Devi",
      ngo_id: null,
      craft_id: "craft_dokra",
      status: "ACTIVE",
      archived_at: null,
      consent_status: "consented",
      consent_updated_at: "2026-12-20T06:41:31+00:00",
      linked_accounts: [
        {
          id: "user_a06c5c6a3d",
          username: "lakshmi_devi",
          role: "artisan",
          account_status: "ACTIVE",
          disabled_at: null,
        },
      ],
    },
    {
      id: "art_64150b92e6",
      display_name: "Lakshmi Devi",
      ngo_id: "ngo_s1",
      craft_id: "craft_bodo",
      status: "ACTIVE",
      archived_at: null,
      consent_status: "pending",
      consent_updated_at: null,
      linked_accounts: [],
    },
  ],
  accounts: [
    {
      id: "user_a06c5c6a3d",
      username: "lakshmi_devi",
      role: "artisan",
      artisan_id: "art_3ae823db68",
      account_status: "ACTIVE",
      disabled_at: null,
    },
  ],
  products: [
    {
      id: "prod_1b25712299",
      title: "Mysore Silk",
      artisan_id: "art_64150b92e6",
      status: "PENDING",
      owner_ngo_id: null,
      archived_at: null,
      qr_active: true,
    },
  ],
  related_records: {
    orders: [],
    payouts: [],
    payment_events: [],
    scan_logs: [{ product_id: "prod_1b25712299", count: 0 }],
    ngo_relationships: [
      {
        artisan_id: "art_3ae823db68",
        ngo_id: "ngo_s1",
        status: "ACTIVE",
        granted_on: "2026-12-20T07:52:43+00:00",
        revoked_on: null,
      },
    ],
    disputes: {
      tracked: false,
      note: "The current schema has no disputes table; external disputes are not represented.",
    },
    hard_deletion: "Never performed; all financial and audit records are retained.",
  },
  audit_chain: { ok: true, first_bad_id: null },
  audit_head_id: 39,
  blockers: [],
  can_archive: true,
  confirmation_phrase: "ARCHIVE art_3ae823db68 art_64150b92e6 prod_1b25712299",
  preview_fingerprint: "a".repeat(64),
};

function makePendingProduct() {
  return {
    id: "prod_review",
    artisan_id: "art_review",
    craft_id: "craft_review",
    title: "Test woven panel",
    description: "A hand-woven panel made for review.",
    images: ["/images/test-woven-panel.jpg"],
    materials: 10,
    hours: 2,
    rate: 10,
    ngo_cost: 1,
    shipping: 1,
    platform_fee: 1,
    listed_price: null,
    price_review: "NONE" as const,
    price_reason: null,
    qr_token: "signed-token",
    status: "PENDING" as const,
    labels: [],
    verified_by: null,
    verified_on: null,
    sample: false,
    price: {
      components: { materials: 10, labour: 20, ngo: 1, shipping: 1, fee: 1 },
      total: 33,
      artisan_share: 30,
      artisan_pct: 90,
      charged_total: 33,
    },
  };
}

function resolveDashboard(queue = emptyQueue) {
  api.getAdminQueue.mockResolvedValue(queue);
  api.getAdminOverview.mockResolvedValue(emptyOverview);
  api.getAdminAudit.mockResolvedValue([]);
  api.verifyAdminAudit.mockResolvedValue({ ok: true, first_bad_id: null });
  api.getAdminScanAlerts.mockResolvedValue([]);
  api.getArtisans.mockResolvedValue([]);
  api.getCrafts.mockResolvedValue([]);
  api.getAdminArtisanRemovalPreview.mockResolvedValue({
    ...removalPreview,
    profiles: [],
    accounts: [],
    products: [],
    blockers: ["Target profiles are not present in this test queue."],
    can_archive: false,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  resolveDashboard();
});

describe("Admin dashboard", () => {
  it("shows loading then backend-derived overview metrics and recent activity", async () => {
    let finishOverview!: (value: typeof emptyOverview) => void;
    api.getAdminOverview.mockReturnValue(
      new Promise((resolve) => {
        finishOverview = resolve;
      }),
    );

    render(<AdminDashboardContent />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading portal data");

    finishOverview(emptyOverview);
    expect(await screen.findByRole("heading", { name: "Platform overview" })).toBeInTheDocument();
    expect(screen.getByText("Artisan account requests (0)")).toBeInTheDocument();
    expect(screen.getByText("NGO accounts awaiting review (0)")).toBeInTheDocument();
    expect(screen.getByText("Products awaiting review (0)")).toBeInTheDocument();
    expect(screen.getByText("No audit records are available.")).toBeInTheDocument();
  });

  it("shows the backend error and supports retry", async () => {
    api.getAdminOverview
      .mockRejectedValueOnce(new Error("Admin data unavailable"))
      .mockResolvedValueOnce(emptyOverview);

    render(<AdminDashboardContent />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Admin data unavailable");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("heading", { name: "Platform overview" })).toBeInTheDocument();
  });

  it("validates NGO login provisioning, reports API errors, and refreshes the linked account", async () => {
    const ngo = {
      id: "ngo_provisioning_test",
      name: "Provisioning Test NGO",
      region: "Test Region",
      status: "ACTIVE",
      login_account: null,
    };
    const ngoWithAccount = {
      ...ngo,
      login_account: { username: "provisioning_ngo", role: "ngo" },
    };
    api.getAdminQueue
      .mockResolvedValueOnce({ ...emptyQueue, ngo_accounts: [ngo] })
      .mockResolvedValue({ ...emptyQueue, ngo_accounts: [ngoWithAccount] });
    api.provisionAdminNgoAccount
      .mockRejectedValueOnce(new Error("Username is already in use."))
      .mockResolvedValueOnce({
        id: "user_provisioned",
        username: "provisioning_ngo",
        role: "ngo",
        ngo_id: ngo.id,
        must_change_password: true,
      });

    render(<AdminNgoAccountManagementContent />);
    fireEvent.click(await screen.findByRole("button", { name: "Create login account" }));
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "provisioning_ngo" },
    });
    fireEvent.change(screen.getByLabelText("Temporary password"), {
      target: { value: "OneTime-NGO-Password-2026" },
    });
    fireEvent.change(screen.getByLabelText("Confirm temporary password"), {
      target: { value: "Different-Temporary-Password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Temporary passwords do not match.");
    expect(api.provisionAdminNgoAccount).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Confirm temporary password"), {
      target: { value: "OneTime-NGO-Password-2026" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Username is already in use.");
    expect(api.provisionAdminNgoAccount).toHaveBeenLastCalledWith(ngo.id, {
      username: "provisioning_ngo",
      temporary_password: "OneTime-NGO-Password-2026",
    });

    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(
      await screen.findByRole("status"),
    ).toHaveTextContent("TRIFAIR does not email it.");
    expect(await screen.findByText("provisioning_ngo (ngo)")).toBeInTheDocument();
    expect(screen.queryByLabelText("Temporary password")).not.toBeInTheDocument();
  });

  it("approves a pending Artisan account and refreshes the displayed status", async () => {
    const pendingAccount = {
      id: "user_pending",
      username: "artisan_pending",
      status: "PENDING",
      artisan_id: "art_pending",
      display_name: "Test Artisan",
      village: "Sample Village",
      craft_id: "craft_warli",
      craft_name: "Warli",
      profile_status: "PENDING",
      consent_status: "pending",
      consent_updated_at: null,
      ngo_id: null,
      ngo_name: null,
      profile_type: "independent" as const,
    };
    const approvedAccount = {
      ...pendingAccount,
      status: "ACTIVE",
      profile_status: "ACTIVE",
    };
    api.getAdminQueue
      .mockResolvedValueOnce({ ...emptyQueue, artisan_accounts: [pendingAccount] })
      .mockResolvedValue({ ...emptyQueue, artisan_accounts: [approvedAccount] });
    api.approveAdminTarget.mockResolvedValue({ id: pendingAccount.id, status: "ACTIVE" });
    vi.spyOn(window, "confirm").mockReturnValue(true);

    render(<AdminArtisanApprovalContent />);
    expect(await screen.findByText("Test Artisan (independent)")).toBeInTheDocument();
    expect(screen.getByText("Warli")).toBeInTheDocument();
    expect(screen.getByText("Consent: pending")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(api.approveAdminTarget).toHaveBeenCalledWith(pendingAccount.id, {
        type: "artisan_account",
      });
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Artisan account approved.");
    expect(screen.getAllByText("Active")).toHaveLength(2);
    expect(screen.getByText("Profile ID: art_pending")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reconcile profile link" })).toBeInTheDocument();
  });

  it("reconciles an account link only after explicit confirmation and refreshes the profile ID", async () => {
    const account = {
      id: "user_active",
      username: "artisan_active",
      status: "ACTIVE",
      artisan_id: "art_old",
      display_name: "Test Artisan",
      village: "Sample Village",
      craft_id: "craft_warli",
      craft_name: "Warli",
      profile_status: "ACTIVE",
      consent_status: "consented",
      consent_updated_at: "2026-12-20T08:00:00+00:00",
      ngo_id: null,
      ngo_name: null,
      profile_type: "independent" as const,
    };
    const reconciledAccount = { ...account, artisan_id: "art_confirmed" };
    api.getAdminQueue
      .mockResolvedValueOnce({ ...emptyQueue, artisan_accounts: [account] })
      .mockResolvedValue({ ...emptyQueue, artisan_accounts: [reconciledAccount] });
    api.linkAdminArtisanAccount.mockResolvedValue({
      id: account.id,
      artisan_id: reconciledAccount.artisan_id,
      status: "ACTIVE",
    });
    vi.spyOn(window, "prompt")
      .mockReturnValueOnce(reconciledAccount.artisan_id)
      .mockReturnValueOnce("Confirmed exact profile with the artisan.");
    vi.spyOn(window, "confirm").mockReturnValue(true);

    render(<AdminArtisanApprovalContent />);
    fireEvent.click(await screen.findByRole("button", { name: "Reconcile profile link" }));

    await waitFor(() => {
      expect(api.linkAdminArtisanAccount).toHaveBeenCalledWith(account.id, {
        artisan_id: reconciledAccount.artisan_id,
        expected_artisan_id: account.artisan_id,
        artisan_confirmed: true,
        reason: "Confirmed exact profile with the artisan.",
      });
    });
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Artisan profile link reconciled. Existing consent was not changed.",
    );
    expect(screen.getByText("Profile ID: art_confirmed")).toBeInTheDocument();
    expect(screen.getByText("Consent: consented")).toBeInTheDocument();
  });

  it("rejects a pending Artisan account with a reason and refreshes its status", async () => {
    const pendingAccount = {
      id: "user_pending",
      username: "artisan_pending",
      status: "PENDING",
      artisan_id: "art_pending",
      display_name: "Test Artisan",
      village: "Sample Village",
      craft_id: "craft_warli",
      craft_name: "Warli",
      profile_status: "PENDING",
      consent_status: "pending",
      consent_updated_at: null,
      ngo_id: null,
      ngo_name: null,
      profile_type: "independent" as const,
    };
    const rejectedAccount = {
      ...pendingAccount,
      status: "REJECTED",
      artisan_id: null,
      display_name: null,
      village: null,
      craft_id: null,
      craft_name: null,
      profile_status: null,
      consent_status: null,
      consent_updated_at: null,
      profile_type: null,
    };
    api.getAdminQueue
      .mockResolvedValueOnce({ ...emptyQueue, artisan_accounts: [pendingAccount] })
      .mockResolvedValue({ ...emptyQueue, artisan_accounts: [rejectedAccount] });
    api.revokeAdminTarget.mockResolvedValue({
      id: pendingAccount.id,
      type: "artisan_account",
      status: "REJECTED",
    });
    vi.spyOn(window, "prompt").mockReturnValue("Profile details could not be verified.");
    vi.spyOn(window, "confirm").mockReturnValue(true);

    render(<AdminArtisanApprovalContent />);
    fireEvent.click(await screen.findByRole("button", { name: "Reject" }));

    await waitFor(() => {
      expect(api.revokeAdminTarget).toHaveBeenCalledWith(pendingAccount.id, {
        type: "artisan_account",
        reason: "Profile details could not be verified.",
      });
    });
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Artisan account request declined.",
    );
    expect(screen.getByText("Rejected")).toBeInTheDocument();
  });

  it("requires each review checklist item before product approval", async () => {
    const pendingProduct = makePendingProduct();
    const queueWithProduct = {
      ...emptyQueue,
      products: [pendingProduct],
      products_all: [pendingProduct],
    };
    api.getAdminQueue.mockResolvedValueOnce(queueWithProduct).mockResolvedValue(emptyQueue);
    api.approveAdminTarget.mockResolvedValue({ id: pendingProduct.id, status: "VERIFIED" });
    vi.spyOn(window, "confirm").mockReturnValue(true);

    render(<AdminProductVerificationContent />);
    fireEvent.click(await screen.findByText("Product details and pricing"));
    expect(screen.getByRole("img", { name: "Test woven panel" })).toHaveAttribute(
      "src",
      "/images/test-woven-panel.jpg",
    );
    expect(screen.getByText("A hand-woven panel made for review.")).toBeInTheDocument();
    expect(screen.getByText("Materials")).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Review & approve" }));
    const approveButton = screen.getByRole("button", { name: "Approve verification" });
    expect(approveButton).toBeDisabled();

    for (const label of [
      "Craft claim checked",
      "Product evidence checked",
      "Price checked",
      "Required consent confirmed",
    ]) {
      fireEvent.click(screen.getByLabelText(label));
    }

    expect(approveButton).toBeEnabled();
    fireEvent.click(approveButton);
    await waitFor(() => {
      expect(api.approveAdminTarget).toHaveBeenCalledWith(pendingProduct.id, {
        type: "product",
        checklist: {
          craft_claim: true,
          evidence: true,
          price: true,
          consent: true,
        },
      });
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Product verified");
  });

  it("offers an explicitly confirmed, audited product Artisan-link correction", async () => {
    const pendingProduct = makePendingProduct();
    const queueWithProduct = {
      ...emptyQueue,
      products: [pendingProduct],
      products_all: [pendingProduct],
    };
    api.getAdminQueue.mockResolvedValueOnce(queueWithProduct).mockResolvedValue(emptyQueue);
    api.reconcileAdminProductArtisan.mockResolvedValue({
      ...pendingProduct,
      artisan_id: "art_confirmed",
    });
    vi.spyOn(window, "prompt")
      .mockReturnValueOnce("art_confirmed")
      .mockReturnValueOnce("Verified original submission and confirmed with artisan.");
    vi.spyOn(window, "confirm").mockReturnValue(true);

    render(<AdminProductVerificationContent />);
    fireEvent.click(await screen.findByRole("button", { name: "Correct Artisan link" }));

    await waitFor(() => {
      expect(api.reconcileAdminProductArtisan).toHaveBeenCalledWith(pendingProduct.id, {
        expected_artisan_id: pendingProduct.artisan_id,
        artisan_id: "art_confirmed",
        original_submission_verified: true,
        artisan_identity_verified: true,
        reason: "Verified original submission and confirmed with artisan.",
      });
    });
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Product Artisan link corrected. Consent and approval status were not changed.",
    );
  });

  it("requires review and the exact phrase before archiving verified linked records", async () => {
    api.getAdminArtisanRemovalPreview.mockResolvedValue(removalPreview);
    api.archiveAdminArtisanRecords.mockResolvedValue({
      archived: true,
      artisan_ids: removalPreview.artisan_ids,
      account_ids: ["user_a06c5c6a3d"],
      product_ids: ["prod_1b25712299"],
      preserved_order_ids: [],
      preserved_payout_ids: [],
      audit_chain: { ok: true },
    });

    render(<AdminProductVerificationContent />);
    expect(await screen.findByText(/Login account user_a06c5c6a3d/)).toBeInTheDocument();
    expect(screen.getByText(/No login account is linked by profile ID/)).toBeInTheDocument();
    expect(screen.getAllByText(/prod_1b25712299/).length).toBeGreaterThanOrEqual(1);

    const archiveButton = screen.getByRole("button", { name: "Archive reviewed records" });
    expect(archiveButton).toBeDisabled();
    fireEvent.click(
      screen.getByLabelText(
        "I reviewed the exact profile, account, product, and retained-record list above.",
      ),
    );
    fireEvent.change(screen.getByLabelText(/Type the exact confirmation phrase/), {
      target: { value: removalPreview.confirmation_phrase },
    });
    fireEvent.change(screen.getByLabelText("Administrative reason"), {
      target: { value: "Duplicates and product ownership verified against audit history." },
    });
    expect(archiveButton).toBeEnabled();
    fireEvent.click(archiveButton);

    await waitFor(() => {
      expect(api.archiveAdminArtisanRecords).toHaveBeenCalledWith({
        artisan_ids: removalPreview.artisan_ids,
        account_ids: ["user_a06c5c6a3d"],
        product_ids: ["prod_1b25712299"],
        preview_fingerprint: removalPreview.preview_fingerprint,
        confirmation_phrase: removalPreview.confirmation_phrase,
        reason: "Duplicates and product ownership verified against audit history.",
      });
    });
    expect(await screen.findByRole("status")).toHaveTextContent(
      "The verified Artisan accounts and records were archived; historical records were preserved.",
    );
  });

  it("shows archival API errors without reporting success", async () => {
    api.getAdminArtisanRemovalPreview.mockResolvedValue(removalPreview);
    api.archiveAdminArtisanRecords.mockRejectedValue(
      new Error("Records changed since preview; refresh and review again."),
    );

    render(<AdminProductVerificationContent />);
    fireEvent.click(
      await screen.findByLabelText(
        "I reviewed the exact profile, account, product, and retained-record list above.",
      ),
    );
    fireEvent.change(screen.getByLabelText(/Type the exact confirmation phrase/), {
      target: { value: removalPreview.confirmation_phrase },
    });
    fireEvent.change(screen.getByLabelText("Administrative reason"), {
      target: { value: "Duplicates and product ownership verified against audit history." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Archive reviewed records" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Records changed since preview; refresh and review again.",
    );
    expect(screen.queryByText(/were archived;/)).not.toBeInTheDocument();
  });

  it("keeps product review selections and reports an approval error", async () => {
    const pendingProduct = makePendingProduct();
    const queueWithProduct = {
      ...emptyQueue,
      products: [pendingProduct],
      products_all: [pendingProduct],
    };
    api.getAdminQueue.mockResolvedValue(queueWithProduct);
    api.approveAdminTarget.mockRejectedValue(new Error("The product is no longer eligible."));
    vi.spyOn(window, "confirm").mockReturnValue(true);

    render(<AdminProductVerificationContent />);
    fireEvent.click(await screen.findByRole("button", { name: "Review & approve" }));
    for (const label of [
      "Craft claim checked",
      "Product evidence checked",
      "Price checked",
      "Required consent confirmed",
    ]) {
      fireEvent.click(screen.getByLabelText(label));
    }
    fireEvent.click(screen.getByRole("button", { name: "Approve verification" }));

    expect(await screen.findByText("The product is no longer eligible.")).toBeInTheDocument();
    expect(screen.getByLabelText("Craft claim checked")).toBeChecked();
    expect(screen.getByRole("button", { name: "Approve verification" })).toBeEnabled();
  });

  it("renders admin products with missing, null, or empty optional data", async () => {
    const incompleteProducts = [
      { id: "prod_missing", status: "PENDING" as const, title: "Missing optional fields" },
      {
        id: "prod_null",
        status: "PENDING" as const,
        title: "Null optional fields",
        images: null,
        price: null,
      },
      {
        id: "prod_empty",
        status: "PENDING" as const,
        title: "Empty image list",
        images: [],
        price: { components: null, total: null },
      },
    ];
    api.getAdminQueue.mockResolvedValue({
      ...emptyQueue,
      products: incompleteProducts,
      products_all: incompleteProducts,
    });

    render(<AdminProductVerificationContent />);
    expect(await screen.findByText("Missing optional fields")).toBeInTheDocument();
    expect(screen.getByText("Null optional fields")).toBeInTheDocument();
    expect(screen.getByText("Empty image list")).toBeInTheDocument();

    for (const summary of screen.getAllByText("Product details and pricing")) {
      fireEvent.click(summary);
    }

    expect(screen.getAllByText("No product image provided.")).toHaveLength(3);
    expect(screen.getAllByText("Not available").length).toBeGreaterThanOrEqual(3);
  });
});
