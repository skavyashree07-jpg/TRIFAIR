import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

import { setLanguage } from "@/i18n";
import { CultureIndexPage } from "@/routes/culture.index";
import { CraftDetailPage } from "@/routes/culture.$id";
import * as api from "@/api";
import type { Craft, Product } from "@/types";

vi.mock("@/api", async () => {
  const actual = await vi.importActual<typeof import("@/api")>("@/api");
  return {
    ...actual,
    getCrafts: vi.fn(),
    getCraft: vi.fn(),
    getProducts: vi.fn(),
  };
});

vi.mock("@tanstack/react-router", async () => {
  const actual =
    await vi.importActual<typeof import("@tanstack/react-router")>("@tanstack/react-router");
  return {
    ...actual,
    createFileRoute: () => () => ({
      useParams: () => ({ id: "craft-warli" }),
    }),
    Link: ({
      to,
      params,
      search,
      children,
      ...props
    }: React.AnchorHTMLAttributes<HTMLAnchorElement> & {
      to?: string | unknown;
      params?: Record<string, string>;
      search?: unknown;
    }) => {
      let href = typeof to === "string" ? to : "#";
      if (params && typeof to === "string") {
        Object.entries(params).forEach(([key, value]) => {
          href = href.replace(`$${key}`, value);
        });
      }
      if (search && typeof search === "object" && "craft" in search) {
        href = `${href}?craft=${String(search.craft)}`;
      }
      return <a href={href} {...props}>{children}</a>;
    },
  };
});

const craftWarli: Craft = {
  id: "craft-warli",
  name: "Warli painting",
  tribe: "Warli",
  region: "Maharashtra",
  history: "Test craft history",
  steps: ["Step one"],
  symbols: [{ name: "Circle", meaning: "Community" }],
  gi_status: {
    status: "unverified",
    registry_url: null,
    verified_on: null,
  },
  consent_status: "consented",
  reviewed_on: "2026-09-01",
};

const warliProduct: Product = {
  id: "prod-warli",
  artisan_id: "art-s1",
  craft_id: "craft-warli",
  title: "Warli wall panel",
  description: "Verified Warli product",
  images: [],
  materials: 100,
  hours: 4,
  rate: 100,
  ngo_cost: 50,
  shipping: 50,
  platform_fee: 25,
  qr_token: "test-token",
  status: "VERIFIED",
  labels: ["NGO-verified"],
  verified_by: "admin",
  verified_on: "2026-09-01",
};

beforeEach(() => {
  setLanguage("en");
  vi.mocked(api.getCrafts).mockResolvedValue([craftWarli]);
  vi.mocked(api.getCraft).mockResolvedValue(craftWarli);
  vi.mocked(api.getProducts).mockResolvedValue([
    warliProduct,
    {
      ...warliProduct,
      id: "prod-gond",
      craft_id: "craft-gond",
      title: "Gond painting",
    },
  ]);
});

describe("Culture and Shop product integration", () => {
  it("shows only matching verified products on the culture index", async () => {
    render(<CultureIndexPage />);

    await waitFor(() => {
      expect(screen.getByText("Warli wall panel")).toBeInTheDocument();
    });
    expect(screen.queryByText("Gond painting")).not.toBeInTheDocument();

    const link = screen.getByRole("link", { name: /view craft details/i });
    expect(link).toHaveAttribute("href", "/shop/prod-warli");
  });

  it("shows matching products and Shop navigation on the craft detail page", async () => {
    render(<CraftDetailPage />);

    await waitFor(() => {
      expect(screen.getByText("Warli wall panel")).toBeInTheDocument();
    });
    expect(screen.queryByText("Gond painting")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View all in Shop" })).toBeInTheDocument();

    const detailLink = screen.getByRole("link", { name: /view craft details/i });
    expect(detailLink).toHaveAttribute("href", "/shop/prod-warli");
  });

  it("offers a craft-filtered Shop link for more than four products", async () => {
    vi.mocked(api.getProducts).mockResolvedValue(
      Array.from({ length: 5 }, (_, index) => ({
        ...warliProduct,
        id: `prod-warli-${index + 1}`,
      })),
    );
    render(<CultureIndexPage />);

    await waitFor(() => {
      expect(screen.getByRole("link", { name: "View all 5 products" })).toBeInTheDocument();
    });
    expect(
      screen.getByRole("link", { name: "View all 5 products" }),
    ).toHaveAttribute("href", "/shop?craft=craft-warli");
  });

  it("shows an empty state when no verified product matches the craft", async () => {
    vi.mocked(api.getProducts).mockResolvedValue([]);
    render(<CraftDetailPage />);

    await waitFor(() => {
      expect(
        screen.getByText("No verified products are available for this craft yet."),
      ).toBeInTheDocument();
    });
  });

  it("shows an error state when culture data fails", async () => {
    vi.mocked(api.getCrafts).mockRejectedValue(new Error("network"));
    vi.mocked(api.getProducts).mockRejectedValue(new Error("network"));
    render(<CultureIndexPage />);

    await waitFor(() => {
      expect(
        screen.getByText("We couldn't load the craft and product information."),
      ).toBeInTheDocument();
    });
  });
});
