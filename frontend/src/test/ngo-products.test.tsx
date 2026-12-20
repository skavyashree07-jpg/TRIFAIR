import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { NgoProductsManager } from "@/components/ngo/NgoProductsManager";
import type { Craft, NgoArtisan, NgoProduct } from "@/types";

const api = vi.hoisted(() => ({
  createNgoProduct: vi.fn(),
  explainFairPriceWithAi: vi.fn(),
  updateNgoProduct: vi.fn(),
}));

vi.mock("@/api", () => api);
vi.mock("qrcode", () => ({
  default: {
    toString: vi
      .fn()
      .mockResolvedValue('<svg xmlns="http://www.w3.org/2000/svg" aria-label="qr"></svg>'),
  },
}));

const artisan: NgoArtisan = {
  id: "artisan-1",
  ngo_id: "ngo-1",
  display_name: "Mira Devi",
  village: "Sample Village",
  craft_id: "craft-1",
  story: "",
  consent_status: "consented",
  endorsed_by: null,
  status: "ACTIVE",
  sample: false,
};
const selectedArtisan: NgoArtisan = {
  ...artisan,
  id: "artisan-confirmed",
  craft_id: "craft-mysore-silk",
};
const suspendedArtisan: NgoArtisan = {
  ...artisan,
  id: "artisan-suspended",
  status: "SUSPENDED",
};

const craft: Craft = {
  id: "craft-1",
  name: "Warli painting",
  tribe: "Warli",
  region: "Maharashtra",
  history: "Community craft history.",
  steps: [],
  symbols: [],
  gi_status: { status: "unverified", registry_url: null, verified_on: null },
  consent_status: "consented",
  reviewed_on: "",
};

const product: NgoProduct = {
  id: "product-1",
  artisan_id: artisan.id,
  craft_id: craft.id,
  title: "Painted panel",
  description: "A hand-painted panel.",
  images: [],
  materials: 100,
  hours: 1,
  rate: 100,
  ngo_cost: 10,
  shipping: 10,
  platform_fee: 11,
  listed_price: null,
  price_review: "NONE",
  price_reason: null,
  qr_token: "signed-token",
  status: "PENDING",
  labels: [],
  verified_by: null,
  verified_on: null,
  sample: false,
  price: {
    components: { materials: 100, labour: 100, ngo: 10, shipping: 10, fee: 11 },
    total: 231,
    artisan_share: 200,
    artisan_pct: 86.58,
    charged_total: 231,
  },
};

const onReload = vi.fn().mockResolvedValue(true);

function renderManager(products: NgoProduct[] = [], artisans: NgoArtisan[] = [artisan]) {
  return render(
    <NgoProductsManager
      products={products}
      artisans={artisans}
      crafts={[craft]}
      onReload={onReload}
    />,
  );
}

describe("NGO product management", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.createNgoProduct.mockResolvedValue(product);
    api.updateNgoProduct.mockResolvedValue({
      ...product,
      title: "Updated panel",
      status: "PENDING",
    });
    api.explainFairPriceWithAi.mockResolvedValue({
      ai_generated: true,
      calculation: {
        components: { materials: 100, labour: 100, ngo: 10, shipping: 10, fee: 11 },
        total: 231,
        artisan_share: 200,
        artisan_pct: 86.58,
      },
      explanation: "Materials cover the inputs. Labour reflects the recorded hours and rate.",
    });
    onReload.mockResolvedValue(true);
  });

  it("requires an explicit active artisan profile ID and keeps image bytes in the selected product request", async () => {
    renderManager([], [artisan, selectedArtisan, suspendedArtisan]);
    expect(screen.getByText("No products are registered for this NGO.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Create product" }));
    const artisanSelect = screen.getByLabelText("Artisan");
    expect(artisanSelect).toHaveValue("");
    expect(screen.queryByRole("option", { name: /artisan-suspended/ })).not.toBeInTheDocument();
    fireEvent.change(artisanSelect, { target: { value: selectedArtisan.id } });
    fireEvent.change(screen.getByLabelText("Product name"), {
      target: { value: "New painted panel" },
    });
    const file = new File(["image bytes"], "panel.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText(/Product images/), {
      target: { files: [file] },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Create product" })[1]!);

    await waitFor(() => {
      expect(api.createNgoProduct).toHaveBeenCalledOnce();
    });
    const input = api.createNgoProduct.mock.calls[0]?.[0];
    expect(input).toMatchObject({
      artisan_id: selectedArtisan.id,
      craft_id: selectedArtisan.craft_id,
      title: "New painted panel",
    });
    expect(input.images[0]).toMatch(/^data:image\/png;base64,/);
    expect(onReload).toHaveBeenCalledOnce();
    expect(await screen.findByText("Product created and sent for review.")).toHaveTextContent(
      "Product created and sent for review.",
    );
  });

  it("edits details without changing artisan or craft relationships", async () => {
    renderManager([product]);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(
      screen.getByText(/These product relationships cannot be changed here/),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Product name"), {
      target: { value: "Updated panel" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save product" }));

    await waitFor(() => {
      expect(api.updateNgoProduct).toHaveBeenCalledWith(
        product.id,
        expect.objectContaining({ title: "Updated panel", images: [] }),
      );
    });
    const updatePayload = api.updateNgoProduct.mock.calls[0]?.[1];
    expect(updatePayload).not.toHaveProperty("artisan_id");
    expect(updatePayload).not.toHaveProperty("craft_id");
  });

  it("shows API failures instead of reporting a successful edit", async () => {
    api.updateNgoProduct.mockRejectedValueOnce(new Error("Product update denied"));
    renderManager([product]);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Save product" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Product update denied");
    expect(onReload).not.toHaveBeenCalled();
  });

  it("shows the product breakdown and generates an authorized AI explanation", async () => {
    let resolveExplanation!: (value: {
      ai_generated: true;
      calculation: NgoProduct["price"];
      explanation: string;
    }) => void;
    api.explainFairPriceWithAi.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveExplanation = resolve;
        }),
    );
    renderManager([product]);

    fireEvent.click(screen.getByRole("button", { name: "Pricing & AI explanation" }));
    expect(screen.getByText(/Calculated fair price \(TRIFAIR\)/).parentElement).toHaveTextContent(
      "₹231.00",
    );
    expect(screen.getByText(/Packaging:/).parentElement).toHaveTextContent(
      "Not recorded separately",
    );
    expect(screen.getByText(/Google Gemini/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Generate AI Explanation" }));
    expect(await screen.findByText(/This can take up to 90 seconds/)).toBeInTheDocument();
    expect(api.explainFairPriceWithAi).toHaveBeenCalledWith(
      { product_id: product.id },
      expect.any(AbortSignal),
    );

    resolveExplanation!({
      ai_generated: true,
      calculation: product.price,
      explanation: "Materials cover the inputs. Labour reflects the recorded hours and rate.",
    });
    expect(
      await screen.findByText(
        "Materials cover the inputs. Labour reflects the recorded hours and rate.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Regenerate AI Explanation" })).toBeInTheDocument();
  });

  it("blocks generation when required pricing fields are missing", () => {
    renderManager([{ ...product, shipping: Number.NaN }]);
    fireEvent.click(screen.getByRole("button", { name: "Pricing & AI explanation" }));

    expect(screen.getByRole("alert")).toHaveTextContent("transportation / shipping");
    expect(screen.getByRole("button", { name: "Generate AI Explanation" })).toBeDisabled();
    expect(api.explainFairPriceWithAi).not.toHaveBeenCalled();
  });

  it("shows AI service failures without hiding the authoritative calculation", async () => {
    api.explainFairPriceWithAi.mockRejectedValueOnce(
      new Error("Gemini is temporarily unavailable."),
    );
    renderManager([product]);
    fireEvent.click(screen.getByRole("button", { name: "Pricing & AI explanation" }));
    fireEvent.click(screen.getByRole("button", { name: "Generate AI Explanation" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Gemini is temporarily unavailable.",
    );
    expect(screen.getByText(/Calculated fair price \(TRIFAIR\)/).parentElement).toHaveTextContent(
      "₹231.00",
    );
  });
});
