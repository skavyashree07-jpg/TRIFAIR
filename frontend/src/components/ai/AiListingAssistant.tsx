import { useState } from "react";

import { generateAiListingDraft } from "@/api";
import type { AiListingDraft } from "@/types";

interface AiListingAssistantProps {
  artisanId?: string;
  onApply?: (draft: Pick<AiListingDraft, "title" | "description">) => void;
}

export function AiListingAssistant({ artisanId, onApply }: AiListingAssistantProps) {
  const [materials, setMaterials] = useState("");
  const [techniques, setTechniques] = useState("");
  const [productNotes, setProductNotes] = useState("");
  const [draft, setDraft] = useState<AiListingDraft | null>(null);
  const [keywords, setKeywords] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const generate = async () => {
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const response = await generateAiListingDraft({
        ...(artisanId ? { artisan_id: artisanId } : {}),
        materials,
        techniques,
        product_notes: productNotes,
      });
      setDraft(response.draft);
      setKeywords(response.draft.keywords.join(", "));
    } catch (generationError) {
      setError(
        generationError instanceof Error
          ? generationError.message
          : "The AI listing draft could not be generated.",
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="card space-y-3" aria-labelledby="ai-listing-assistant-heading">
      <div>
        <h3 id="ai-listing-assistant-heading">AI listing assistant</h3>
        <p className="notice">
          Product facts entered here are sent to Google Gemini. Provide only details confirmed with
          the artisan. Generated text is an editable draft, not a published or approved listing.
        </p>
      </div>
      <div className="fields">
        <label>
          Materials confirmed for this product
          <textarea
            maxLength={800}
            value={materials}
            onChange={(event) => setMaterials(event.target.value)}
          />
        </label>
        <label>
          Techniques confirmed for this product
          <textarea
            maxLength={800}
            value={techniques}
            onChange={(event) => setTechniques(event.target.value)}
          />
        </label>
        <label>
          Product facts or notes
          <textarea
            maxLength={1600}
            value={productNotes}
            onChange={(event) => setProductNotes(event.target.value)}
          />
        </label>
      </div>
      <button className="btn" disabled={loading} onClick={() => void generate()} type="button">
        {loading ? "Generating draft…" : "Generate editable draft"}
      </button>
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      {draft && (
        <div className="space-y-3" aria-label="Editable AI-generated listing draft">
          <p role="status">
            <strong>AI-generated draft. Review every detail.</strong>
          </p>
          <label>
            Suggested title
            <input
              maxLength={160}
              value={draft.title}
              onChange={(event) => setDraft({ ...draft, title: event.target.value })}
            />
          </label>
          <label>
            Suggested description
            <textarea
              maxLength={1600}
              value={draft.description}
              onChange={(event) => setDraft({ ...draft, description: event.target.value })}
            />
          </label>
          <label>
            Craft details
            <textarea
              maxLength={800}
              value={draft.craft_details}
              onChange={(event) => setDraft({ ...draft, craft_details: event.target.value })}
            />
          </label>
          <label>
            Keywords
            <textarea
              value={keywords}
              onChange={(event) => {
                const nextKeywords = event.target.value;
                setKeywords(nextKeywords);
                setDraft({
                  ...draft,
                  keywords: nextKeywords
                    .split(",")
                    .map((keyword) => keyword.trim())
                    .filter(Boolean),
                });
              }}
            />
          </label>
          {onApply ? (
            <button
              className="btn"
              onClick={() => {
                onApply({ title: draft.title, description: draft.description });
                setNotice("Draft text copied to the product form. Review and submit it yourself.");
              }}
              type="button"
            >
              Use title and description in product form
            </button>
          ) : (
            <p className="notice">
              This Artisan draft is not submitted or published. Share reviewed text with your NGO.
            </p>
          )}
          {notice && (
            <p className="notice" role="status">
              {notice}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
