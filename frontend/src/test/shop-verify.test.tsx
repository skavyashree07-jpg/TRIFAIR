import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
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
import { CraftSymbolChips, ProductPage, Route as ProductRoute } from "@/routes/shop.$id";
import {
  ArtisanDetailPage,
  Route as ArtisanRoute,
} from "@/routes/artisans.$id";

vi.mock("qrcode", () => ({
  default: {
    toString: vi.fn().mockResolvedValue(
      '<svg xmlns="http://www.w3.org/2000/svg" aria-label="qr"></svg>',
    ),
  },
}));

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

describe("Shop craft symbols", () => {
  beforeEach(() => {
    setLanguage("en");
  });

  it("renders string craft symbols", () => {
    render(<CraftSymbolChips symbols={["Circle", "Triangle"]} />);
    expect(screen.getByText("Circle")).toBeInTheDocument();
    expect(screen.getByText("Triangle")).toBeInTheDocument();
  });

  it("renders object craft symbols and meanings", () => {
    render(
      <CraftSymbolChips
        symbols={[{ name: "Circle", meaning: "Sun and moon" }]}
      />,
    );
    expect(screen.getByText("Circle")).toHaveAttribute("title", "Sun and moon");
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
    expect(screen.getByText("Sample record")).toBeInTheDocument();

    // Link to product page
    const link = screen.getByRole("link", { name: /view craft details/i });
    expect(link).toHaveAttribute("href", "/shop/p-101");
  });

  it("does not label a real product as sample", async () => {
    const product = await getProduct("p-101");
    render(
      <ProductCard
        product={{
          ...product!,
          sample: false,
          labels: product!.labels.filter((label) => label !== "sample"),
        }}
      />,
    );
    expect(screen.queryByText("Sample record")).not.toBeInTheDocument();
  });

  it("shows product price and artisan wage share on each card", async () => {
    const product = await getProduct("p-101");
    const { container } = render(<ProductCard product={product!} />);

    expect(container.textContent).toContain("₹");
    expect(screen.getByText("Artisan wages")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Artisan wages" })).toBeInTheDocument();
  });

  describe("Public product page reliability", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("shows a retryable backend error instead of a not-found page", async () => {
      vi.spyOn(api, "getProduct").mockRejectedValue(new Error("Backend unavailable"));
      vi.spyOn(ProductRoute, "useParams").mockReturnValue({ id: "p-101" });
      render(<ProductPage />);
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "We couldn't load the shop right now",
      );
    });

    it("shows a retryable artisan backend error instead of a not-found page", async () => {
      vi.spyOn(api, "getArtisan").mockRejectedValue(new Error("Backend unavailable"));
      vi.spyOn(ArtisanRoute, "useParams").mockReturnValue({ id: "art-1" });
      render(<ArtisanDetailPage />);
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "We couldn't load the shop right now",
      );
    });
  });

  it("renders a persisted product image when present", async () => {
    const product = await getProduct("p-101");
    const imageUrl = "data:image/png;base64,cersisted-image";

    render(<ProductCard product={{ ...product!, images: [imageUrl] }} />);

    expect(screen.getByRole("img", { name: product!.title })).toHaveAttribute(
      "src",
      imageUrl,
    );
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

  it("shows the actual QR image and verification explanation for a valid token", async () => {
    const product = await getProduct("p-101");
    render(<QrPassportPanel product={product!} />);

    expect(
      screen.getByRole("heading", { name: "Product Authenticity QR" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Scan this QR code to verify the product's origin and authenticity.",
      ),
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(
        screen.getByRole("img", {
          name: `Product authenticity QR for ${product!.title}`,
        }),
      ).toBeInTheDocument();
    });
  });

  it("shows a fallback when the product has no QR token", async () => {
    const product = await getProduct("p-101");
    expect(product).toBeTruthy();
    render(
      <QrPassportPanel
        product={{
          ...product!,
          qr_token: "",
        }}
      />,
    );

    expect(
      screen.getByRole("alert"),
    ).toHaveTextContent(
      "QR verification is not available for this product yet.",
    );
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

    const stampMatches = screen.getAllByText("NOT FOUND");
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

  it("reads a QR route token, verifies it, and shows product and craft details", async () => {
    const product = await getProduct("p-101");
    const craft = (await getCrafts()).find((item) => item.id === product?.craft_id);
    const verify = vi.spyOn(api, "verifyToken").mockResolvedValue({
      state: "VERIFIED",
      artisan: "Verified Artisan",
      village: "Verified Village",
      ngo: "Verified NGO",
      verified_on: "2026-12-18",
      labels: ["verified"],
      message: "Backend verified this product.",
    });

    render(<VerificationView initialToken={product!.qr_token} />);

    await waitFor(() => {
      expect(verify).toHaveBeenCalledWith(product!.qr_token);
      expect(screen.getByText(product!.title)).toBeInTheDocument();
      expect(screen.getByText(craft!.name)).toBeInTheDocument();
      expect(screen.getAllByText("Verified Artisan").length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText("Backend verified this product.")).toBeInTheDocument();
    });
    expect(document.querySelector("video")).not.toBeInTheDocument();
    verify.mockRestore();
  });

  it.each([
    ["dokra", "Lakshmi Aunty", "/videos/lakshmi-dokra.mp4"],
    ["mysore-silk", "Lakshmi Devi", "/videos/lakshmi-mysore-silk.mp4"],
  ] as const)("shows the allowlisted %s demo story video", async (videoId, artisanName, src) => {
    const verify = vi.spyOn(api, "verifyToken").mockResolvedValue({
      state: "PENDING",
      artisan: null,
      village: null,
      ngo: null,
      verified_on: null,
      labels: [],
      message: "Fictional demo story. This artisan identity and product origin are not verified.",
      demo_story: {
        demo: true,
        video_id: videoId,
        product: {
          title: `${artisanName}'s demo product`,
          description: "A fictional product description for demonstration.",
          image: null,
          craft_name: videoId === "dokra" ? "Dokra" : "Mysore Silk",
          origin: videoId === "dokra" ? "Chhattisgarh" : "Mysuru, Karnataka",
          materials: videoId === "dokra" ? ["Brass"] : ["Mysore silk", "Golden zari"],
          techniques: videoId === "dokra" ? ["Traditional lost-wax casting"] : [],
          pricing_inputs: {
            materials: 10,
            hours: 2,
            rate: 5,
            ngo: 1,
            shipping: 2,
            fee: 0.82,
          },
          calculation: {
            components: { materials: 10, labour: 10, ngo: 1, shipping: 2, fee: 0.82 },
            total: 23.82,
            artisan_share: 20,
            artisan_pct: 84,
          },
        },
        artisan: {
          name: artisanName,
          location: videoId === "dokra" ? "Chhattisgarh" : "Mysuru, Karnataka",
          story: "Fictional story for demonstration only.",
        },
      },
    });

    render(<VerificationView initialToken={`demo-${videoId}`} />);

    const video = await screen.findByLabelText(
      videoId === "dokra" ? "Lakshmi Aunty's Dokra story" : "Lakshmi Devi's Mysore Silk story",
    );
    expect(screen.getByText("Demo Story")).toBeInTheDocument();
    expect(screen.getByText(artisanName)).toBeInTheDocument();
    expect(
      screen.getAllByText(
        "This is fictional demonstration content. The artisan identity and product origin are not verified.",
      ),
    ).toHaveLength(2);
    expect(video).toHaveAttribute("controls");
    expect(video).toHaveAttribute("playsinline");
    expect(video).not.toHaveAttribute("autoplay");
    expect(video.querySelector("source")).toHaveAttribute("src", src);
    if (videoId === "mysore-silk") {
      expect(video.querySelector("track")).toHaveAttribute(
        "src",
        "/videos/lakshmi-mysore-silk.en.vtt",
      );
      expect(screen.getByText("English captions are available.")).toBeInTheDocument();
    } else {
      expect(screen.getByText("Captions are not available for this video.")).toBeInTheDocument();
    }
    verify.mockRestore();
  });

  it("shows a friendly fallback when a demo video cannot load", async () => {
    const verify = vi.spyOn(api, "verifyToken").mockResolvedValue({
      state: "PENDING",
      artisan: null,
      village: null,
      ngo: null,
      verified_on: null,
      labels: [],
      demo_story: {
        demo: true,
        video_id: "dokra",
        product: {
          title: "Traditional Dokra Brass Horse Figurine",
          description: "A fictional demo product.",
          image: null,
          craft_name: "Dokra",
          origin: "Chhattisgarh",
          materials: ["Brass"],
          techniques: ["Traditional lost-wax casting"],
          pricing_inputs: { materials: 10, hours: 2, rate: 5, ngo: 1, shipping: 2, fee: 0.82 },
          calculation: {
            components: { materials: 10, labour: 10, ngo: 1, shipping: 2, fee: 0.82 },
            total: 23.82,
            artisan_share: 20,
            artisan_pct: 84,
          },
        },
        artisan: {
          name: "Lakshmi Aunty",
          location: "Chhattisgarh",
          story: "Fictional story for demonstration only.",
        },
      },
    });

    render(<VerificationView initialToken="demo-video-error" />);
    fireEvent.error(await screen.findByLabelText("Lakshmi Aunty's Dokra story"));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This video could not be loaded. Please try again later.",
    );
    verify.mockRestore();
  });

  it("shows the backend invalid-token message for an unknown QR token", async () => {
    const verify = vi.spyOn(api, "verifyToken").mockResolvedValue({
      state: "NOT_FOUND",
      artisan: null,
      village: null,
      ngo: null,
      verified_on: null,
      labels: [],
      message: "This code is not recognised.",
    });

    render(<VerificationView initialToken="invalid-token" />);

    await waitFor(() => {
      expect(verify).toHaveBeenCalledWith("invalid-token");
      expect(screen.getByText("This code is not recognised.")).toBeInTheDocument();
      expect(screen.getByText("NOT FOUND")).toBeInTheDocument();
    });
    verify.mockRestore();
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
