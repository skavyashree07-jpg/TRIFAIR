import { useState } from "react";

import { recognizeCraftImage } from "@/api";
import type { AiCraftRecognitionResponse } from "@/types";

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const ACCEPTED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

function fileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("The selected image could not be read."));
    };
    reader.onerror = () => reject(new Error("The selected image could not be read."));
    reader.readAsDataURL(file);
  });
}

interface AiCraftRecognitionProps {
  image?: File | string | null;
  allowUpload?: boolean;
}

export function AiCraftRecognition({ image = null, allowUpload = false }: AiCraftRecognitionProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [result, setResult] = useState<AiCraftRecognitionResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sourceImage = image ?? selectedFile;

  const chooseImage = (file: File | undefined) => {
    setResult(null);
    if (!file) {
      setSelectedFile(null);
      setError(null);
      return;
    }
    if (!ACCEPTED_IMAGE_TYPES.has(file.type)) {
      setSelectedFile(null);
      setError("Choose a PNG, JPEG or WebP image.");
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setSelectedFile(null);
      setError("The image must be 2 MiB or smaller.");
      return;
    }
    setSelectedFile(file);
    setError(null);
  };

  const analyze = async () => {
    if (!sourceImage) return;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const imageData =
        typeof sourceImage === "string" ? sourceImage : await fileAsDataUrl(sourceImage);
      setResult(await recognizeCraftImage(imageData));
    } catch (analysisError) {
      setError(
        analysisError instanceof Error
          ? analysisError.message
          : "Image recognition is unavailable.",
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="card space-y-3" aria-labelledby="ai-craft-recognition-heading">
      <div>
        <h3 id="ai-craft-recognition-heading">AI craft image recognition</h3>
        <p className="notice">
          Gemini offers visual suggestions only. Image analysis cannot verify authenticity,
          community origin or artisan authorship.
        </p>
      </div>
      {allowUpload && (
        <label>
          Image for visual analysis
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(event) => chooseImage(event.currentTarget.files?.[0])}
          />
          <small>
            PNG, JPEG or WebP, up to 2 MiB. The image is sent to Google Gemini for analysis.
          </small>
        </label>
      )}
      {!allowUpload && !sourceImage && (
        <p className="notice">Select a product image above before requesting visual suggestions.</p>
      )}
      <button
        className="btn"
        disabled={!sourceImage || loading}
        onClick={() => void analyze()}
        type="button"
      >
        {loading ? "Analyzing image…" : "Analyze image"}
      </button>
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      {result && (
        <div className="space-y-2" aria-live="polite">
          <p role="status">
            <strong>AI-generated visual suggestion</strong>
          </p>
          <p>
            <strong>Likely resemblance:</strong> {result.result.likely_craft}
          </p>
          <p>
            <strong>Visible characteristics:</strong>{" "}
            {result.result.visual_characteristics.join(", ") || "Not clear"}
          </p>
          <p>
            <strong>Possible materials:</strong>{" "}
            {result.result.possible_materials.join(", ") || "Not clear"}
          </p>
          <p>
            <strong>Possible techniques:</strong>{" "}
            {result.result.possible_techniques.join(", ") || "Not clear"}
          </p>
          <p>
            <strong>Confidence:</strong> {result.result.confidence}. {result.result.uncertainty}
          </p>
          <p className="notice">{result.caveat}</p>
        </div>
      )}
    </section>
  );
}
