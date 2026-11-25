import { useEffect, useState, type FormEvent } from "react";
import {
  getOperationsSession,
  recognizeCraftDescription,
  recognizeCraftImage,
  type AiCraftRecognition,
} from "@/api";
import { ImageIcon, LoaderCircle, ScanSearch } from "lucide-react";

export default function ImageRecognition() {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<AiCraftRecognition | null>(null);
  const [reviewStatus, setReviewStatus] = useState("");
  const authenticated = Boolean(getOperationsSession());

  useEffect(() => {
    if (!file) {
      setPreview("");
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  async function analyze(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const recognition = file
        ? await recognizeCraftImage(file, description)
        : await recognizeCraftDescription(description);
      setResult(recognition);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Image analysis could not be completed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="grid gap-6 lg:grid-cols-[minmax(0,.9fr)_minmax(0,1.1fr)]">
      <form
        onSubmit={(event) => void analyze(event)}
        className="space-y-4 rounded-xl border border-border bg-card p-6"
      >
        <div>
          <p className="text-sm font-semibold text-primary">Human-reviewed recognition</p>
          <h2 className="mt-2 font-heading text-2xl">Analyze a craft image</h2>
        </div>
        <label className="block space-y-2 text-sm font-medium">
          Image
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            className="block w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
          />
        </label>
        {preview ? (
          <img
            src={preview}
            alt="Preview of the craft image selected for analysis"
            className="aspect-[4/3] w-full rounded-lg object-cover"
          />
        ) : (
          <div className="grid aspect-[4/3] place-items-center rounded-lg border border-dashed border-border bg-muted">
            <div className="text-center text-muted-foreground">
              <ImageIcon aria-hidden className="mx-auto size-8" />
              <p className="mt-2 text-sm">Image preview</p>
            </div>
          </div>
        )}
        <label className="block space-y-2 text-sm font-medium">
          Optional description
          <textarea
            rows={4}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Describe colors, materials or technique"
            className="w-full rounded-lg border border-input bg-background px-3 py-2"
          />
        </label>
        <p className="text-xs text-muted-foreground">
          {!authenticated
            ? "Sign in to a staff account before uploading or running recognition."
            : "Maximum 5 MB. Uploaded images are sent through the configured authenticated vision API."}
        </p>
        <button
          type="submit"
          disabled={busy || (!file && !description.trim()) || !authenticated}
          className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 font-semibold text-primary-foreground disabled:opacity-60"
        >
          {busy ? (
            <LoaderCircle aria-hidden className="size-4 animate-spin" />
          ) : (
            <ScanSearch aria-hidden className="size-4" />
          )}
          {busy ? "Analyzing" : "Analyze image"}
        </button>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </form>

      <div className="min-h-80 rounded-xl border border-border bg-card p-6">
        <h3 className="font-heading text-xl">Recognition results</h3>
        {!result ? (
          <div className="grid min-h-64 place-items-center text-center text-sm text-muted-foreground">
            Upload a craft image and run analysis. No result is shown until the API responds.
          </div>
        ) : (
          <div className="mt-5 space-y-5">
            <div className="flex flex-wrap gap-2 text-xs">
              <span className="rounded-full border border-border px-3 py-1">
                Provider: {result.provider ?? "unknown"}
              </span>
              <span className="rounded-full border border-border px-3 py-1">
                {result.fallback_used ? "Fallback suggestions" : "External provider"}
              </span>
            </div>
            <div>
              <p className="text-sm font-semibold">Possible categories</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {result.possible_categories.join(", ") || "No category suggested"}
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold">Visual characteristics</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {result.visual_characteristics.join(", ") || "No characteristics supplied"}
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold">Suggested materials and tags</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {result.suggested_tags.join(", ") || "No tags supplied"}
              </p>
            </div>
            {(typeof result.confidence === "number" || result.uncertainty || result.message) && (
              <div className="rounded-lg border border-border bg-background p-4 text-sm">
                {typeof result.confidence === "number" && (
                  <p>
                    <strong>Confidence:</strong> {Math.round(result.confidence * 100)}%
                  </p>
                )}
                {result.uncertainty && (
                  <p className="mt-1">
                    <strong>Uncertainty:</strong> {result.uncertainty}
                  </p>
                )}
                {result.message && <p className="mt-1 text-muted-foreground">{result.message}</p>}
              </div>
            )}
            <p className="rounded-lg border border-border bg-background p-4 text-sm">
              {result.authenticity_warning}
            </p>
            <div className="border-t border-border pt-4">
              <p className="text-sm font-semibold">Human review</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {(["confirmed", "needs revision", "cannot determine"] as const).map((status) => (
                  <button
                    key={status}
                    type="button"
                    onClick={() => setReviewStatus(status)}
                    className={`rounded-lg border px-3 py-2 text-sm font-semibold ${reviewStatus === status ? "border-primary bg-primary text-primary-foreground" : "border-input"}`}
                  >
                    {status}
                  </button>
                ))}
              </div>
              {reviewStatus && (
                <p role="status" className="mt-2 text-sm text-muted-foreground">
                  Review recorded locally: {reviewStatus}
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
