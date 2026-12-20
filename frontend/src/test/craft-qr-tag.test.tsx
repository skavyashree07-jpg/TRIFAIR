import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("qrcode", () => ({
  default: {
    toString: vi.fn().mockResolvedValue(
      '<svg xmlns="http://www.w3.org/2000/svg" aria-label="qr"></svg>',
    ),
  },
}));

import {
  CraftQrTag,
  generateProductQrSvg,
  getProductVerificationUrl,
  getPublicFrontendBaseUrl,
} from "@/components/shop/CraftQrTag";

describe("CraftQrTag", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("builds the existing public verification URL", () => {
    expect(
      getProductVerificationUrl("signed.token", "https://trifair.example"),
    ).toBe("https://trifair.example/verify/signed.token");
    expect(
      getProductVerificationUrl("signed/token", "https://trifair.example/site/"),
    ).toBe("https://trifair.example/site/verify/signed%2Ftoken");
  });

  it("uses the current frontend origin and not the API host", async () => {
    const qrCode = await import("qrcode");
    await generateProductQrSvg("signed.token");

    expect(qrCode.default.toString).toHaveBeenCalledWith(
      `${window.location.origin}/verify/signed.token`,
      expect.objectContaining({ type: "svg" }),
    );
    expect(getPublicFrontendBaseUrl("https://trifair.example")).toBe(
      "https://trifair.example",
    );
  });

  it("renders a printable tag with product, craft and artisan details", async () => {
    render(
      <CraftQrTag
        productId="prod-101"
        productName="Handwoven Basket"
        craftName="Bamboo and Cane"
        artisanName="Leela Devi"
        qrToken="signed.token"
        status="VERIFIED"
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("img", { name: "QR code for Handwoven Basket" })).toBeInTheDocument();
    });
    expect(screen.getByText("Handwoven Basket")).toBeInTheDocument();
    expect(screen.getByText("Craft: Bamboo and Cane")).toBeInTheDocument();
    expect(screen.getByText("Artisan: Leela Devi")).toBeInTheDocument();
    expect(screen.getByText("Product ID: prod-101")).toBeInTheDocument();
    expect(screen.getByText("Verification status: Verified")).toBeInTheDocument();
    expect(screen.getByText("Verified authenticity provenance")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Print QR Tag" })).toBeVisible();

    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    fireEvent.click(screen.getByRole("button", { name: "Print QR Tag" }));
    expect(print).toHaveBeenCalledOnce();
  });

  it("does not present pending or revoked products as verified", async () => {
    const { rerender } = render(
      <CraftQrTag
        productId="prod-pending"
        productName="Pending Basket"
        craftName="Warli"
        qrToken="pending.token"
        status="PENDING"
      />,
    );
    expect(await screen.findByText(/Verification pending - authenticity not yet confirmed/)).toBeInTheDocument();
    expect(screen.getByText("Verification status: Pending")).toBeInTheDocument();

    rerender(
      <CraftQrTag
        productId="prod-revoked"
        productName="Revoked Basket"
        craftName="Gond"
        qrToken="revoked.token"
        status="REVOKED"
      />,
    );
    expect(await screen.findByText(/Verification revoked - authenticity cannot be relied upon/)).toBeInTheDocument();
    expect(screen.getByText("Verification status: Revoked")).toBeInTheDocument();
  });

  it("shows explicit fallbacks for missing craft and artisan data", async () => {
    render(
      <CraftQrTag
        productId="prod-unknown"
        productName="Legacy Basket"
        craftName={null}
        artisanName={null}
        qrToken="legacy.token"
        status="PENDING"
      />,
    );

    expect(await screen.findByText("Craft: Not available")).toBeInTheDocument();
    expect(screen.getByText("Artisan: Not available")).toBeInTheDocument();
  });

  it("handles a product without a QR token safely", () => {
    render(
      <CraftQrTag
        productId="prod-no-token"
        productName="Legacy Product"
        craftName="Dokra"
        qrToken={null}
        status="PENDING"
      />,
    );

    expect(
      screen.getByRole("alert"),
    ).toHaveTextContent("does not have a QR token");
    expect(screen.getByRole("button", { name: "Print QR Tag" })).toBeDisabled();
  });
});
