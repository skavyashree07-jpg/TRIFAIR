import { describe, expect, it, beforeEach, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import React from "react";
import i18n, { setLanguage } from "@/i18n";
import { getProduct, getCrafts, verifyToken } from "@/api";
import * as api from "@/api";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { ProductCard } from "@/components/shop/ProductCard";
import { QrPassportPanel } from "@/components/shop/QrPassportPanel";
import { VerificationStamp } from "@/components/verify/VerificationStamp";
import { VerificationView } from "@/components/verify/VerificationView";

// Mock TanStack Router
vi.mock("@tanstack/react-router", async () => {
  const actual =
    await vi.importActual<typeof import("@tanstack/react-router")>("@tanstack/react-router");
  return {
    ...actual,
    Link: ({
      to,
      params,
      search: _search,
      children,
      ...props
    }: React.AnchorHTMLAttributes<HTMLAnchorElement> & {
      to?: string | unknown;
      params?: Record<string, string>;
      search?: unknown;
    }) => {
      let href = typeof to === "string" ? to : "#";
      if (params && typeof to === "string") {
        Object.entries(params).forEach(([k, v]) => {
          href = href.replace(`$${k}`, v);
        });
      }
      return (
        <a href={href} {...props}>
          {children}
        </a>
      );
    },
    useNavigate: () => vi.fn(),
    useParams: () => ({ id: "p-101", token: "TF-SAMPLE-101" }),
    useSearch: () => ({ craft: undefined, status: undefined }),
  };
});

describe("StatusBadge Component", () => {
  beforeEach(() => {
    setLanguage("en");
  });

  it("renders status with text and icon, not color alone", () => {
    const { container, rerender } = render(<StatusBadge status="VERIFIED" />);
    expect(screen.getByText("Verified origin")).toBeInTheDocument();
    expect(container.querySelector("svg")).toBeInTheDocument();

    rerender(<StatusBadge status="PENDING" />);
    expect(screen.getByText("Pending verification")).toBeInTheDocument();
    expect(container.querySelector("svg")).toBeInTheDocument();

    rerender(<StatusBadge status="REVOKED" />);
    expect(screen.getByText("Revoked tag")).toBeInTheDocument();
    expect(container.querySelector("svg")).toBeInTheDocument();

    rerender(<StatusBadge status="NOT_FOUND" />);
    expect(screen.getByText("Not found")).toBeInTheDocument();
    expect(container.querySelector("svg")).toBeInTheDocument();
  });

  it("supports Hindi language for status badge", () => {
    setLanguage("hi");
    render(<StatusBadge status="VERIFIED" />);
    expect(screen.getByText("सत्यापित मूल")).toBeInTheDocument();
  });
});

describe("ProductCard Component (/shop)", () => {
  beforeEach(() => {
    setLanguage("en");
  });

  it("shows title, craft, status badge, and link to product page", async () => {
    const product = await getProduct("p-101");
    const crafts = await getCrafts();
    const craft = crafts.find((c) => c.id === product?.craft_id);

    expect(product).toBeTruthy();
    render(<ProductCard product={product!} craft={craft ?? null} />);

    expect(screen.getByText(product!.title)).toBeInTheDocument();
    expect(screen.getByText(craft!.name)).toBeInTheDocument();
    expect(screen.getByText("Verified origin")).toBeInTheDocument();

    // Link to product page
    const link = screen.getByRole("link", { name: /view craft details/i });
    expect(link).toHaveAttribute("href", "/shop/p-101");
  });

  it("shows product price and artisan wage share on each card", async () => {
    const product = await getProduct("p-101");
    const { container } = render(<ProductCard product={product!} />);

    expect(container.textContent).toContain("₹");
    expect(screen.getByText("Artisan wages")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Artisan wages" })).toBeInTheDocument();
  });
});

describe("QrPassportPanel Component (/shop/:id)", () => {
  beforeEach(() => {
    setLanguage("en");
  });

  it("shows verify state, qr token, and link to /verify/:token", async () => {
    const product = await getProduct("p-101");
    expect(product).toBeTruthy();

    render(<QrPassportPanel product={product!} />);

    expect(screen.getByText("QR Provenance Passport")).toBeInTheDocument();
    expect(screen.getByText(product!.qr_token)).toBeInTheDocument();
    expect(screen.getByText("Verified origin")).toBeInTheDocument();

    const link = screen.getByRole("link", { name: /verify this token on trifair/i });
    expect(link).toHaveAttribute("href", `/verify/${product!.qr_token}`);
  });
});

describe("VerificationStamp Component (/verify)", () => {
  beforeEach(() => {
    setLanguage("en");
  });

  it("renders VERIFIED stamp with required wording 'Traced to a verified artisan and NGO.' and aria-live", async () => {
    const result = await verifyToken("TF-SAMPLE-101");
    const { container } = render(<VerificationStamp result={result} token="TF-SAMPLE-101" />);

    // Text AND icon for stamp
    expect(screen.getByText("VERIFIED")).toBeInTheDocument();
    expect(container.querySelector("svg")).toBeInTheDocument();

    // Word-for-word required wording: "Traced to a verified artisan and NGO."
    expect(screen.getByText("Traced to a verified artisan and NGO.")).toBeInTheDocument();

    // Screen reader aria-live region
    const liveRegion = container.querySelector("[aria-live='polite']");
    expect(liveRegion).toBeInTheDocument();
    expect(liveRegion?.textContent).toContain("VERIFIED");
    expect(liveRegion?.textContent).toContain("Traced to a verified artisan and NGO.");

    // Details
    expect(screen.getByText(result.artisan!)).toBeInTheDocument();
    expect(screen.getByText(result.village!)).toBeInTheDocument();
    expect(screen.getByText(result.ngo!)).toBeInTheDocument();
    expect(screen.getByText(result.product_name!)).toBeInTheDocument();
    expect(screen.getByText("6 hours")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /view price breakdown/i })).toHaveAttribute(
      "href",
      "/shop/p-101",
    );
  });

  it("renders PENDING stamp with one-line explanation and icon", async () => {
    const result = await verifyToken("TF-SAMPLE-104");
    const { container } = render(<VerificationStamp result={result} token="TF-SAMPLE-104" />);

    const stampMatches = screen.getAllByText("PENDING");
    expect(stampMatches.length).toBeGreaterThanOrEqual(1);
    expect(container.querySelector("svg")).toBeInTheDocument();

    const descMatches = screen.getAllByText(
      /verification review is in progress with the partner ngo/i,
    );
    expect(descMatches.length).toBeGreaterThanOrEqual(1);
  });

  it("renders REVOKED stamp with one-line explanation and icon", async () => {
    const result = await verifyToken("TF-SAMPLE-111");
    const { container } = render(<VerificationStamp result={result} token="TF-SAMPLE-111" />);

    const stampMatches = screen.getAllByText("REVOKED");
    expect(stampMatches.length).toBeGreaterThanOrEqual(1);
    expect(container.querySelector("svg")).toBeInTheDocument();

    const descMatches = screen.getAllByText(/this craft verification token has been revoked/i);
    expect(descMatches.length).toBeGreaterThanOrEqual(1);
  });

  it("renders a red NOT VERIFIED stamp for unknown or non-consented tokens", async () => {
    const result = await verifyToken("UNKNOWN-999");
    const { container } = render(<VerificationStamp result={result} token="UNKNOWN-999" />);

    const stampMatches = screen.getAllByText("NOT VERIFIED");
    expect(stampMatches.length).toBeGreaterThanOrEqual(1);
    expect(container.querySelector("svg")).toBeInTheDocument();

    const descMatches = screen.getAllByText(/this code could not be verified/i);
    expect(descMatches.length).toBeGreaterThanOrEqual(1);
  });

  it("shows an expired demo code with a clear warning", async () => {
    const result = await verifyToken("TF-EXPIRED-001");
    render(<VerificationStamp result={result} token="TF-EXPIRED-001" />);
    expect(screen.getByText("EXPIRED")).toBeInTheDocument();
    expect(screen.getAllByText(/has expired/i).length).toBeGreaterThanOrEqual(1);
  });

  it("renders Hindi translations for verification stamp", () => {
    setLanguage("hi");
    const mockResult = {
      state: "VERIFIED" as const,
      artisan: "कारीगर १",
      village: "गाँव क",
      ngo: "एनजीओ १",
      verified_on: "2026-10-10",
      labels: ["sample"],
    };

    render(<VerificationStamp result={mockResult} token="TF-SAMPLE-101" />);

    const stampMatches = screen.getAllByText(/सत्यापित \(VERIFIED\)/i);
    expect(stampMatches.length).toBeGreaterThanOrEqual(1);

    const descMatches = screen.getAllByText("एक सत्यापित कारीगर और एनजीओ तक पता लगाया गया।");
    expect(descMatches.length).toBeGreaterThanOrEqual(1);
  });
});

describe("VerificationView Component", () => {
  beforeEach(() => {
    setLanguage("en");
  });

  it("provides code input form and sample test token buttons", async () => {
    render(<VerificationView initialToken="TF-SAMPLE-101" />);

    expect(screen.getByLabelText(/qr token code/i)).toBeInTheDocument();
    expect(screen.getByText("TF-SAMPLE-101")).toBeInTheDocument();
    expect(screen.getByText("TF-SAMPLE-104")).toBeInTheDocument();
    expect(screen.getByText("TF-SAMPLE-111")).toBeInTheDocument();
    expect(screen.getByText("TF-UNKNOWN-999")).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText("VERIFIED")).toBeInTheDocument();
      expect(screen.getByText("Traced to a verified artisan and NGO.")).toBeInTheDocument();
    });
  });

  it("shows a loading state and keeps network failures distinct from NOT_FOUND", async () => {
    let rejectVerification!: (reason: Error) => void;
    const verify = vi
      .spyOn(api, "verifyToken")
      .mockImplementation(() => new Promise((_resolve, reject) => (rejectVerification = reject)));

    render(<VerificationView initialToken="TF-SAMPLE-101" />);
    expect(screen.getByText(/Verification Stamp Result/)).toBeInTheDocument();
    expect(screen.getByText(/Verification Stamp Result/).closest("div")).toHaveAttribute(
      "aria-busy",
      "true",
    );

    rejectVerification(new Error("offline"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We couldn't reach the verification service.",
    );
    expect(screen.queryByText("NOT FOUND")).not.toBeInTheDocument();
    verify.mockRestore();
  });
});
