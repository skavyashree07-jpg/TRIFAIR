import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AiCraftRecognition } from "@/components/ai/AiCraftRecognition";
import { AiListingAssistant } from "@/components/ai/AiListingAssistant";

const api = vi.hoisted(() => ({
  generateAiListingDraft: vi.fn(),
  recognizeCraftImage: vi.fn(),
}));

vi.mock("@/api", () => api);

const listingDraft = {
  title: "Hand-painted wall panel",
  description: "A panel painted with the materials confirmed by the artisan.",
  craft_details: "Warli painting, according to the supplied profile.",
  keywords: ["wall panel", "hand-painted"],
};

const recognition = {
  ai_generated: true as const,
  result: {
    likely_craft: "Warli" as const,
    visual_characteristics: ["Geometric figures"],
    possible_materials: ["Pigment"],
    possible_techniques: ["Painting"],
    confidence: "low" as const,
    uncertainty: "Only a small part of the craft is visible.",
  },
  caveat: "Image analysis cannot establish authenticity or artisan authorship.",
};

describe("AI assistance interfaces", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows loading state, permits editing, and only copies the reviewed listing draft", async () => {
    let resolveDraft!: (value: {
      ai_generated: true;
      editable: true;
      draft: typeof listingDraft;
    }) => void;
    api.generateAiListingDraft.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveDraft = resolve;
        }),
    );
    const onApply = vi.fn();
    render(<AiListingAssistant artisanId="artisan-1" onApply={onApply} />);

    fireEvent.change(screen.getByLabelText("Materials confirmed for this product"), {
      target: { value: "Cotton cloth" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Generate editable draft" }));
    expect(screen.getByRole("button", { name: "Generating draft…" })).toBeDisabled();
    expect(api.generateAiListingDraft).toHaveBeenCalledWith({
      artisan_id: "artisan-1",
      materials: "Cotton cloth",
      techniques: "",
      product_notes: "",
    });

    resolveDraft({ ai_generated: true, editable: true, draft: listingDraft });
    expect(await screen.findByRole("status")).toHaveTextContent(
      "AI-generated draft. Review every detail.",
    );
    fireEvent.change(screen.getByLabelText("Suggested title"), {
      target: { value: "Reviewed title" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Use title and description in product form" }),
    );

    expect(onApply).toHaveBeenCalledWith({
      title: "Reviewed title",
      description: listingDraft.description,
    });
    expect(await screen.findByText(/copied to the product form/)).toBeInTheDocument();
  });

  it("shows listing service errors without fabricating a draft", async () => {
    api.generateAiListingDraft.mockRejectedValue(new Error("AI is unavailable"));
    render(<AiListingAssistant />);

    fireEvent.click(screen.getByRole("button", { name: "Generate editable draft" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("AI is unavailable");
    expect(screen.queryByLabelText("Suggested title")).not.toBeInTheDocument();
  });

  it("shows image-analysis loading, result, uncertainty and authenticity caveat", async () => {
    let resolveRecognition!: (value: typeof recognition) => void;
    api.recognizeCraftImage.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRecognition = resolve;
        }),
    );
    render(<AiCraftRecognition image="data:image/png;base64,valid" />);

    fireEvent.click(screen.getByRole("button", { name: "Analyze image" }));
    expect(screen.getByRole("button", { name: "Analyzing image…" })).toBeDisabled();
    await waitFor(() =>
      expect(api.recognizeCraftImage).toHaveBeenCalledWith("data:image/png;base64,valid"),
    );

    resolveRecognition(recognition);
    expect(await screen.findByText("Warli")).toBeInTheDocument();
    expect(screen.getByText(/Only a small part/)).toBeInTheDocument();
    expect(screen.getByText(/cannot establish authenticity/)).toBeInTheDocument();
  });

  it("rejects unsupported image uploads and displays recognition errors", async () => {
    api.recognizeCraftImage.mockRejectedValue(new Error("Image recognition is unavailable."));
    render(<AiCraftRecognition allowUpload />);
    const imageInput = screen.getByLabelText(/Image for visual analysis/);

    fireEvent.change(imageInput, {
      target: { files: [new File(["not an image"], "craft.svg", { type: "image/svg+xml" })] },
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a PNG, JPEG or WebP image.");
    expect(screen.getByRole("button", { name: "Analyze image" })).toBeDisabled();

    fireEvent.change(imageInput, {
      target: { files: [new File(["image bytes"], "craft.webp", { type: "image/webp" })] },
    });
    fireEvent.click(screen.getByRole("button", { name: "Analyze image" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Image recognition is unavailable.");
  });
});
