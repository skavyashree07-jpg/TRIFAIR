import { useEffect, useRef, useState, type FormEvent } from "react";

import { createNgoProduct, explainFairPriceWithAi, updateNgoProduct } from "@/api";
import { AiCraftRecognition } from "@/components/ai/AiCraftRecognition";
import { AiListingAssistant } from "@/components/ai/AiListingAssistant";
import { CraftQrTag } from "@/components/shop/CraftQrTag";
import type { AiFairPriceExplanationResponse, Craft, NgoArtisan, NgoProduct } from "@/types";

const MAX_IMAGE_BYTES = 1_048_576;
const MAX_PRODUCT_IMAGE_BYTES = 4 * MAX_IMAGE_BYTES;
const ACCEPTED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

interface ProductForm {
  artisanId: string;
  title: string;
  description: string;
  materials: string;
  hours: string;
  rate: string;
  ngoCost: string;
  shipping: string;
  listedPrice: string;
}

const emptyForm = (): ProductForm => ({
  artisanId: "",
  title: "",
  description: "",
  materials: "100",
  hours: "1",
  rate: "100",
  ngoCost: "10",
  shipping: "10",
  listedPrice: "",
});

function fileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error(`Could not read ${file.name} as an image.`));
    };
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

function numericValue(value: string, label: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`${label} must be a non-negative number.`);
  }
  return parsed;
}

function storedImageBytes(images: string[]): number {
  return images.reduce((total, image) => {
    const encoded = image.match(
      /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/,
    )?.[1];
    if (!encoded) return total;
    const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
    return total + Math.floor((encoded.length * 3) / 4) - padding;
  }, 0);
}

function formatPrice(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "Not available";
  return value.toLocaleString("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function missingPricingFields(product: NgoProduct): string[] {
  const values: Array<[string, number]> = [
    ["materials cost", product.materials],
    ["labour hours", product.hours],
    ["hourly rate", product.rate],
    ["NGO / other costs", product.ngo_cost],
    ["transportation / shipping", product.shipping],
    ["platform fee", product.platform_fee],
  ];
  const missing = values
    .filter(([, value]) => !Number.isFinite(value) || value < 0)
    .map(([label]) => label);
  const components = product.price?.components;
  if (
    !components ||
    !Number.isFinite(components.materials) ||
    !Number.isFinite(components.labour) ||
    !Number.isFinite(components.ngo) ||
    !Number.isFinite(components.shipping) ||
    !Number.isFinite(components.fee) ||
    !Number.isFinite(product.price.total)
  ) {
    missing.push("calculated fair-price breakdown");
  }
  return missing;
}

interface NgoProductsManagerProps {
  products: NgoProduct[];
  artisans: NgoArtisan[];
  crafts: Craft[];
  onReload: () => Promise<boolean>;
}

export function NgoProductsManager({
  products,
  artisans,
  crafts,
  onReload,
}: NgoProductsManagerProps) {
  const [formMode, setFormMode] = useState<string | "create" | null>(null);
  const [form, setForm] = useState<ProductForm>(() => emptyForm());
  const [existingImages, setExistingImages] = useState<string[]>([]);
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [selectedQr, setSelectedQr] = useState<string | null>(null);
  const [selectedPricingProductId, setSelectedPricingProductId] = useState<string | null>(null);
  const [priceExplanation, setPriceExplanation] = useState<{
    productId: string;
    response: AiFairPriceExplanationResponse;
  } | null>(null);
  const [priceExplanationLoading, setPriceExplanationLoading] = useState(false);
  const [priceExplanationError, setPriceExplanationError] = useState<string | null>(null);
  const priceExplanationSequence = useRef(0);
  const activePriceExplanation = useRef<AbortController | null>(null);

  const editingProduct =
    formMode && formMode !== "create"
      ? (products.find((product) => product.id === formMode) ?? null)
      : null;
  const activeArtisans = artisans.filter((artisan) => artisan.status === "ACTIVE");
  const selectedArtisan = artisans.find((artisan) => artisan.id === form.artisanId);
  const selectedPricingProduct =
    products.find((product) => product.id === selectedPricingProductId) ?? null;
  const currentPriceExplanation =
    priceExplanation && selectedPricingProduct?.id === priceExplanation.productId
      ? priceExplanation.response
      : null;
  const currentCalculation =
    currentPriceExplanation?.calculation ?? selectedPricingProduct?.price ?? null;
  const missingPricing = selectedPricingProduct ? missingPricingFields(selectedPricingProduct) : [];
  const craftName = (craftId: string) =>
    crafts.find((craft) => craft.id === craftId)?.name ?? craftId;
  const artisanName = (artisanId: string) =>
    artisans.find((artisan) => artisan.id === artisanId)?.display_name ?? artisanId;

  useEffect(
    () => () => {
      priceExplanationSequence.current += 1;
      activePriceExplanation.current?.abort();
    },
    [],
  );

  const togglePricingProduct = (productId: string) => {
    priceExplanationSequence.current += 1;
    activePriceExplanation.current?.abort();
    activePriceExplanation.current = null;
    setPriceExplanationLoading(false);
    setPriceExplanationError(null);
    setPriceExplanation(null);
    setSelectedPricingProductId((current) => (current === productId ? null : productId));
  };

  const generatePriceExplanation = async (product: NgoProduct) => {
    const sequence = ++priceExplanationSequence.current;
    activePriceExplanation.current?.abort();
    const controller = new AbortController();
    activePriceExplanation.current = controller;
    setPriceExplanationLoading(true);
    setPriceExplanationError(null);
    setPriceExplanation(null);
    try {
      const response = await explainFairPriceWithAi({ product_id: product.id }, controller.signal);
      if (sequence === priceExplanationSequence.current) {
        setPriceExplanation({ productId: product.id, response });
      }
    } catch (requestError) {
      if (sequence !== priceExplanationSequence.current) return;
      if (requestError instanceof Error && requestError.name === "AbortError") return;
      setPriceExplanationError(
        requestError instanceof Error
          ? requestError.message
          : "The AI explanation service is unavailable. Please try again.",
      );
    } finally {
      if (sequence === priceExplanationSequence.current) {
        activePriceExplanation.current = null;
        setPriceExplanationLoading(false);
      }
    }
  };

  const startCreate = () => {
    setForm(emptyForm());
    setExistingImages([]);
    setNewFiles([]);
    setError(null);
    setSuccess(null);
    setFormMode("create");
  };

  const startEdit = (product: NgoProduct) => {
    setForm({
      artisanId: product.artisan_id,
      title: product.title,
      description: product.description,
      materials: String(product.materials),
      hours: String(product.hours),
      rate: String(product.rate),
      ngoCost: String(product.ngo_cost),
      shipping: String(product.shipping),
      listedPrice: product.listed_price == null ? "" : String(product.listed_price),
    });
    setExistingImages([...(product.images ?? [])]);
    setNewFiles([]);
    setError(null);
    setSuccess(null);
    setFormMode(product.id);
  };

  const closeForm = () => {
    setFormMode(null);
    setExistingImages([]);
    setNewFiles([]);
    setFileInputKey((key) => key + 1);
    setError(null);
  };

  const chooseFiles = (files: FileList | null) => {
    const selected = Array.from(files ?? []);
    const combinedBytes = selected.reduce((total, file) => total + file.size, 0);
    if (selected.some((file) => !ACCEPTED_IMAGE_TYPES.has(file.type))) {
      setError("Choose PNG, JPEG or WebP images.");
      setNewFiles([]);
      setFileInputKey((key) => key + 1);
      return;
    }
    if (selected.some((file) => file.size > MAX_IMAGE_BYTES)) {
      setError("Each image must be 1 MiB or smaller.");
      setNewFiles([]);
      setFileInputKey((key) => key + 1);
      return;
    }
    if (
      existingImages.length + selected.length > 12 ||
      storedImageBytes(existingImages) + combinedBytes > MAX_PRODUCT_IMAGE_BYTES
    ) {
      setError("A product can store up to 12 images and 4 MiB of uploaded image data.");
      setNewFiles([]);
      setFileInputKey((key) => key + 1);
      return;
    }
    setError(null);
    setNewFiles(selected);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!formMode) return;
    if (formMode === "create" && (!selectedArtisan || selectedArtisan.status !== "ACTIVE")) {
      setError("Select an active artisan profile managed by this NGO before creating a product.");
      return;
    }

    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const uploadedImages = await Promise.all(newFiles.map(fileAsDataUrl));
      const images = [...existingImages, ...uploadedImages];
      if (images.length > 12) {
        throw new Error("A product can have up to 12 images.");
      }
      const fields = {
        title: form.title.trim(),
        description: form.description.trim(),
        images,
        materials: numericValue(form.materials, "Materials"),
        hours: numericValue(form.hours, "Hours"),
        rate: numericValue(form.rate, "Rate"),
        ngo_cost: numericValue(form.ngoCost, "NGO cost"),
        shipping: numericValue(form.shipping, "Shipping"),
        listed_price:
          form.listedPrice.trim() === "" ? null : numericValue(form.listedPrice, "Listed price"),
      };

      if (formMode === "create") {
        if (!selectedArtisan || selectedArtisan.status !== "ACTIVE") {
          throw new Error("The selected active artisan profile is no longer available.");
        }
        await createNgoProduct({
          ...fields,
          artisan_id: selectedArtisan.id,
          craft_id: selectedArtisan.craft_id,
        });
      } else {
        await updateNgoProduct(formMode, fields);
      }

      setFormMode(null);
      setExistingImages([]);
      setNewFiles([]);
      setFileInputKey((key) => key + 1);
      const refreshed = await onReload();
      setSuccess(
        refreshed
          ? formMode === "create"
            ? "Product created and sent for review."
            : "Product updated. It must be approved again before it is public."
          : "Product saved, but the product list could not be refreshed.",
      );
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Product could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  const formView = formMode ? (
    <form className="card form" onSubmit={(event) => void submit(event)}>
      <h2>{formMode === "create" ? "Create product" : "Edit product"}</h2>
      {editingProduct ? (
        <p className="notice">
          Artisan: {artisanName(editingProduct.artisan_id)}. Craft:{" "}
          {craftName(editingProduct.craft_id)}. These product relationships cannot be changed here.
        </p>
      ) : (
        <label>
          Artisan
          <select
            disabled={busy || activeArtisans.length === 0}
            required
            value={form.artisanId}
            onChange={(event) =>
              setForm((current) => ({ ...current, artisanId: event.target.value }))
            }
          >
            <option value="" disabled>
              Select an active NGO artisan
            </option>
            {activeArtisans.map((artisan) => (
              <option value={artisan.id} key={artisan.id}>
                {artisan.display_name} ({craftName(artisan.craft_id)}) · {artisan.id}
              </option>
            ))}
          </select>
        </label>
      )}
      {!editingProduct && activeArtisans.length === 0 && (
        <p className="notice">No active artisan profiles are available for product creation.</p>
      )}
      <div className="fields">
        <label>
          Product name
          <input
            required
            maxLength={160}
            value={form.title}
            onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))}
          />
        </label>
        <label>
          Description
          <textarea
            maxLength={4000}
            value={form.description}
            onChange={(event) =>
              setForm((current) => ({ ...current, description: event.target.value }))
            }
          />
        </label>
        {(
          [
            ["materials", "Materials cost"],
            ["hours", "Labour hours"],
            ["rate", "Rate per hour"],
            ["ngoCost", "NGO cost"],
            ["shipping", "Shipping"],
          ] as const
        ).map(([name, label]) => (
          <label key={name}>
            {label} (₹)
            <input
              type="number"
              min={0}
              step="0.01"
              required
              value={form[name]}
              onChange={(event) =>
                setForm((current) => ({ ...current, [name]: event.target.value }))
              }
            />
          </label>
        ))}
        <label>
          Requested listed price (₹), optional
          <input
            type="number"
            min={0}
            step="0.01"
            value={form.listedPrice}
            onChange={(event) =>
              setForm((current) => ({ ...current, listedPrice: event.target.value }))
            }
          />
          <small>A below-minimum price stays hidden until Admin review.</small>
        </label>
        <label>
          Product images
          <input
            key={fileInputKey}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            multiple
            onChange={(event) => chooseFiles(event.target.files)}
          />
          <small>PNG, JPEG or WebP. Up to 1 MiB each and 4 MiB total.</small>
        </label>
      </div>
      {existingImages.length > 0 && (
        <div className="fields" aria-label="Saved product images">
          {existingImages.map((image, index) => (
            <div className="card" key={`${image.slice(0, 40)}-${index}`}>
              <img src={image} alt={`Saved product image ${index + 1}`} loading="lazy" />
              <button
                className="btn"
                type="button"
                disabled={busy}
                onClick={() =>
                  setExistingImages((current) => current.filter((_, i) => i !== index))
                }
              >
                Remove image {index + 1}
              </button>
            </div>
          ))}
        </div>
      )}
      {newFiles.length > 0 && (
        <p className="notice" role="status">
          Selected: {newFiles.map((file) => file.name).join(", ")}
        </p>
      )}
      {selectedArtisan && (
        <AiListingAssistant
          artisanId={selectedArtisan.id}
          onApply={(draft) =>
            setForm((current) => ({
              ...current,
              title: draft.title,
              description: draft.description,
            }))
          }
        />
      )}
      <AiCraftRecognition image={newFiles[0] ?? existingImages[0] ?? null} />
      <div>
        <button
          className="btn primary"
          type="submit"
          disabled={busy || (formMode === "create" && !artisans.length)}
        >
          {busy ? "Saving…" : formMode === "create" ? "Create product" : "Save product"}
        </button>
        <button className="btn" type="button" disabled={busy} onClick={closeForm}>
          Cancel
        </button>
      </div>
    </form>
  ) : null;

  return (
    <section aria-labelledby="ngo-products-heading">
      <div className="heading">
        <div>
          <h2 id="ngo-products-heading">Products</h2>
          <p>Products are private until the required consent and Admin review are complete.</p>
        </div>
        <button
          className="btn primary"
          disabled={busy || artisans.length === 0}
          onClick={startCreate}
        >
          Create product
        </button>
      </div>
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      {success && (
        <p className="notice" role="status">
          {success}
        </p>
      )}
      {formView}
      {products.length === 0 ? (
        <p className="notice">No products are registered for this NGO.</p>
      ) : (
        <div className="card">
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th>Artisan / craft</th>
                <th>Status</th>
                <th>Price</th>
                <th>Images</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {products.map((product) => (
                <tr key={product.id}>
                  <td>
                    {product.title}
                    <small>{product.id}</small>
                  </td>
                  <td>
                    {artisanName(product.artisan_id)}
                    <small>{craftName(product.craft_id)}</small>
                  </td>
                  <td>
                    {product.status}
                    <small>Price review: {product.price_review}</small>
                  </td>
                  <td>₹{product.price.charged_total.toLocaleString("en-IN")}</td>
                  <td>
                    {product.images?.[0] ? (
                      <img
                        src={product.images[0]}
                        alt={`${product.title} product`}
                        width={72}
                        height={54}
                        loading="lazy"
                      />
                    ) : (
                      "None"
                    )}
                  </td>
                  <td>
                    <button
                      className="btn"
                      disabled={busy || product.status === "REVOKED"}
                      onClick={() => startEdit(product)}
                    >
                      Edit
                    </button>
                    <button
                      className="btn"
                      type="button"
                      aria-expanded={selectedPricingProductId === product.id}
                      aria-controls="ngo-ai-price-explanation"
                      onClick={() => togglePricingProduct(product.id)}
                    >
                      {selectedPricingProductId === product.id
                        ? "Hide pricing"
                        : "Pricing & AI explanation"}
                    </button>
                    <button
                      className="btn"
                      disabled={busy || !product.qr_token}
                      onClick={() => setSelectedQr(selectedQr === product.id ? null : product.id)}
                    >
                      {selectedQr === product.id ? "Close QR tag" : "View QR tag"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {selectedQr &&
            (() => {
              const product = products.find((item) => item.id === selectedQr);
              if (!product) return null;
              const artisan = artisans.find((item) => item.id === product.artisan_id);
              return (
                <CraftQrTag
                  productId={product.id}
                  productName={product.title}
                  craftName={craftName(product.craft_id)}
                  artisanName={artisan?.display_name ?? null}
                  qrToken={product.qr_token}
                  status={product.status}
                />
              );
            })()}
        </div>
      )}
      <section
        id="ngo-ai-price-explanation"
        className="card form"
        aria-labelledby="ngo-ai-price-heading"
      >
        <h3 id="ngo-ai-price-heading">AI Fair Price Explanation</h3>
        {!selectedPricingProduct ? (
          <p className="notice" role="status">
            {products.length
              ? "Select Pricing & AI explanation for a product to review its breakdown."
              : "Create a product with pricing information to use this feature."}
          </p>
        ) : (
          <>
            <h4>{selectedPricingProduct.title}</h4>
            <div className="fields" aria-label="Product pricing details">
              <p>
                <strong>Materials:</strong> {formatPrice(currentCalculation?.components.materials)}
              </p>
              <p>
                <strong>Labour:</strong> {selectedPricingProduct.hours}{" "}
                {selectedPricingProduct.hours === 1 ? "hour" : "hours"} ×{" "}
                {formatPrice(selectedPricingProduct.rate)} per hour ={" "}
                {formatPrice(currentCalculation?.components.labour)}
              </p>
              <p>
                <strong>NGO / other costs:</strong>{" "}
                {formatPrice(currentCalculation?.components.ngo)}
              </p>
              <p>
                <strong>Transportation / shipping:</strong>{" "}
                {formatPrice(currentCalculation?.components.shipping)}
              </p>
              <p>
                <strong>Platform fee:</strong> {formatPrice(currentCalculation?.components.fee)}
              </p>
              <p>
                <strong>Calculated fair price (TRIFAIR):</strong>{" "}
                {formatPrice(currentCalculation?.total)}
              </p>
              <p>
                <strong>Current charged total:</strong>{" "}
                {formatPrice(selectedPricingProduct.price?.charged_total)}
              </p>
              {selectedPricingProduct.listed_price !== null && (
                <p>
                  <strong>Requested listed price:</strong>{" "}
                  {formatPrice(selectedPricingProduct.listed_price)}
                </p>
              )}
              <p>
                <strong>Packaging:</strong> Not recorded separately. Confirm any packaging cost is
                included in NGO / other costs if applicable.
              </p>
            </div>
            {missingPricing.length > 0 && (
              <p className="notice" role="alert">
                Missing pricing information: {missingPricing.join(", ")}. Update the product before
                generating an explanation.
              </p>
            )}
            <p className="notice">
              Generating sends the product ID to TRIFAIR. The backend checks your NGO access and
              sends the calculated pricing breakdown, not product images or artisan identity, to
              Google Gemini. The AI response is an explanation, not an official price decision;
              TRIFAIR-calculated amounts remain authoritative.
            </p>
            <button
              className="btn primary"
              type="button"
              disabled={priceExplanationLoading || missingPricing.length > 0}
              onClick={() => void generatePriceExplanation(selectedPricingProduct)}
            >
              {priceExplanationLoading
                ? "Generating explanation…"
                : currentPriceExplanation
                  ? "Regenerate AI Explanation"
                  : "Generate AI Explanation"}
            </button>
            {priceExplanationLoading && (
              <p className="notice" role="status" aria-live="polite">
                Generating an explanation. This can take up to 90 seconds.
              </p>
            )}
            {priceExplanationError && (
              <p className="notice" role="alert">
                {priceExplanationError}
              </p>
            )}
            {currentPriceExplanation && (
              <div aria-live="polite">
                <h4>AI-generated explanation</h4>
                <p className="notice" role="status" style={{ whiteSpace: "pre-line" }}>
                  {currentPriceExplanation.explanation}
                </p>
              </div>
            )}
          </>
        )}
      </section>
    </section>
  );
}
