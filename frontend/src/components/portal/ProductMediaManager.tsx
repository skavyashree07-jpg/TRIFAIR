import { useEffect, useState, type FormEvent } from "react";
import {
  archiveProductMedia,
  getProductMediaBlob,
  updateProductMedia,
  uploadProductMedia,
} from "@/api";
import type { ProductMediaItem } from "@/types";

function MediaPreview({ item }: { item: ProductMediaItem }) {
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setSrc(null);
    setError("");
    void getProductMediaBlob(item.url)
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch((reason: unknown) => {
        if (active) {
          setError(reason instanceof Error ? reason.message : "Preview unavailable.");
        }
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [item.url]);

  if (error) return <p role="status">{error}</p>;
  if (!src)
    return (
      <div className="notice" aria-busy="true">
        Loading preview…
      </div>
    );
  return item.media_type === "video" ? (
    <video className="w-full rounded-md" controls preload="metadata" src={src}>
      Video preview
    </video>
  ) : (
    <img className="w-full rounded-md object-cover" src={src} alt={item.alt_text} />
  );
}

export function ProductMediaManager({
  productId,
  media,
  legacyImages,
  onChanged,
  onRemoveLegacyImage,
}: {
  productId: string;
  media: ProductMediaItem[];
  onChanged: () => void;
  legacyImages: string[];
  onRemoveLegacyImage: (url: string) => Promise<void>;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [altText, setAltText] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [altTexts, setAltTexts] = useState<Record<string, string>>({});

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) return;
    const formElement = event.currentTarget;
    setBusy(true);
    setProgress(0);
    setError("");
    try {
      const position = Math.max(-1, ...media.map((item) => item.position)) + 1;
      await uploadProductMedia(productId, file, altText, position, setProgress);
      setFile(null);
      setAltText("");
      formElement.reset();
      onChanged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Media upload failed.");
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  async function update(
    item: ProductMediaItem,
    change: { alt_text?: string; is_primary?: boolean; position?: number },
  ) {
    setBusy(true);
    setError("");
    try {
      await updateProductMedia(productId, item.id, change);
      onChanged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Media could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  async function archive(item: ProductMediaItem) {
    if (
      !window.confirm(`Archive this ${item.media_type}? It will no longer be publicly visible.`)
    ) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      await archiveProductMedia(productId, item.id);
      onChanged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Media could not be archived.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card space-y-4" aria-label="Product media">
      <div>
        <h3>Product images and video</h3>
        <p className="text-sm text-muted-foreground">
          Persistent uploads require configured S3-compatible storage. Media remains private unless
          the Artisan has consented and the product is publicly approved.
        </p>
      </div>
      {error && (
        <p className="notice portal-error" role="alert">
          {error}
        </p>
      )}
      <form className="form" onSubmit={(event) => void submit(event)}>
        <div className="fields">
          <label>
            Choose image or video
            <input
              accept="image/png,image/jpeg,image/webp,video/mp4,video/webm"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              required
              type="file"
            />
          </label>
          <label>
            Accessible description
            <input
              maxLength={300}
              onChange={(event) => setAltText(event.target.value)}
              required
              value={altText}
            />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn primary" disabled={busy || !file} type="submit">
            {busy ? "Uploading…" : "Upload media"}
          </button>
          {progress !== null && <span role="status">Upload {progress}%</span>}
        </div>
      </form>
      {media.length === 0 ? (
        legacyImages.length === 0 && <p className="notice">No media is attached to this product.</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {media.map((item) => (
            <article className="space-y-3 rounded-md border border-border p-3" key={item.id}>
              <MediaPreview item={item} />
              <label>
                Accessible description
                <input
                  maxLength={300}
                  onChange={(event) => setAltTexts({ ...altTexts, [item.id]: event.target.value })}
                  value={altTexts[item.id] ?? item.alt_text}
                />
              </label>
              <p className="text-xs text-muted-foreground">
                {item.media_type} · consent {item.consent_status}
              </p>
              <div className="flex flex-wrap gap-1">
                <button
                  className="btn"
                  disabled={
                    busy ||
                    !altTexts[item.id]?.trim() ||
                    (altTexts[item.id] ?? item.alt_text) === item.alt_text
                  }
                  onClick={() => {
                    const altText = altTexts[item.id]?.trim();
                    if (altText) void update(item, { alt_text: altText });
                  }}
                  type="button"
                >
                  Save description
                </button>
                <button
                  className="btn"
                  disabled={busy || item.position === 0}
                  onClick={() => void update(item, { position: Math.max(0, item.position - 1) })}
                  type="button"
                >
                  Move earlier
                </button>
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => void update(item, { position: item.position + 1 })}
                  type="button"
                >
                  Move later
                </button>
                {item.media_type === "image" && (
                  <button
                    className="btn"
                    disabled={busy || item.is_primary}
                    onClick={() => void update(item, { is_primary: true })}
                    type="button"
                  >
                    {item.is_primary ? "Primary image" : "Set primary"}
                  </button>
                )}
                <button
                  className="btn danger"
                  disabled={busy}
                  onClick={() => void archive(item)}
                  type="button"
                >
                  Archive
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
      {legacyImages.length > 0 && (
        <div className="space-y-3">
          <h4>Existing product images</h4>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {legacyImages.map((url, index) => (
              <article
                className="space-y-2 rounded-md border border-border p-3"
                key={`${url}-${index}`}
              >
                <img
                  alt={`Existing product image ${index + 1}`}
                  className="max-h-60 w-full rounded-md object-cover"
                  src={url}
                />
                <button
                  className="btn danger"
                  disabled={busy}
                  onClick={() => {
                    if (
                      window.confirm(
                        "Remove this existing product image? This change will be recorded in the product audit history.",
                      )
                    ) {
                      setBusy(true);
                      setError("");
                      void onRemoveLegacyImage(url)
                        .catch((reason: unknown) => {
                          setError(
                            reason instanceof Error
                              ? reason.message
                              : "The existing image could not be removed.",
                          );
                        })
                        .finally(() => setBusy(false));
                    }
                  }}
                  type="button"
                >
                  Remove image
                </button>
              </article>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
