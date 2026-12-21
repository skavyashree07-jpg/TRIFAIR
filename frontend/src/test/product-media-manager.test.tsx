import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  archiveProductMedia: vi.fn(),
  getProductMediaBlob: vi.fn(),
  updateProductMedia: vi.fn(),
  uploadProductMedia: vi.fn(),
}));

vi.mock("@/api", () => api);

import { ProductMediaManager } from "@/components/portal/ProductMediaManager";
import type { ProductMediaItem } from "@/types";

const mediaItem: ProductMediaItem = {
  id: "media-image-1",
  media_type: "image",
  url: "/api/media/media-image-1",
  content_type: "image/png",
  alt_text: "A painted textile detail",
  is_primary: true,
  consent_status: "pending",
  position: 0,
  status: "ACTIVE",
};

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("ProductMediaManager", () => {
  it("reports storage configuration failures without hiding the upload error", async () => {
    api.uploadProductMedia.mockRejectedValue(
      new Error("Persistent product media storage is not configured."),
    );
    render(
      <ProductMediaManager
        productId="product-1"
        media={[]}
        legacyImages={[]}
        onChanged={vi.fn()}
        onRemoveLegacyImage={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Choose image or video"), {
      target: { files: [new File(["image"], "image.png", { type: "image/png" })] },
    });
    fireEvent.change(screen.getByLabelText("Accessible description"), {
      target: { value: "A painted textile detail" },
    });
    fireEvent.submit(screen.getByRole("button", { name: "Upload media" }).closest("form")!);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Persistent product media storage is not configured.",
    );
    expect(api.uploadProductMedia).toHaveBeenCalledWith(
      "product-1",
      expect.any(File),
      "A painted textile detail",
      0,
      expect.any(Function),
    );
  });

  it("requires confirmation before archiving media and surfaces archive failures", async () => {
    api.getProductMediaBlob.mockResolvedValue(new Blob(["preview"]));
    api.archiveProductMedia.mockRejectedValue(new Error("Media archive failed."));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(
      <ProductMediaManager
        productId="product-1"
        media={[mediaItem]}
        legacyImages={[]}
        onChanged={vi.fn()}
        onRemoveLegacyImage={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    expect(confirm).toHaveBeenCalled();
    expect(api.archiveProductMedia).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    await waitFor(() =>
      expect(api.archiveProductMedia).toHaveBeenCalledWith("product-1", mediaItem.id),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Media archive failed.");
  });
});
