import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import {
  getApprovedCulturalKnowledge,
  getArtisans,
  getHeritageCrafts,
  getProducts,
  type CulturalKnowledge,
  type HeritageCraft,
} from "@/api";
import type { Artisan, Product } from "@/types";
import { CraftArtwork } from "@/components/art/CraftArtwork";
import VoiceAssistant from "@/components/ai/VoiceAssistant";
import { ArrowRight, MapPin, Search } from "lucide-react";

export const Route = createFileRoute("/heritage-guide")({
  head: () => ({
    meta: [
      { title: "Heritage Guide | TRIFAIR" },
      {
        name: "description",
        content:
          "Discover craft regions, techniques, care guidance and authorized artisan stories.",
      },
    ],
  }),
  component: HeritageGuidePage,
});

function HeritageGuidePage() {
  const [crafts, setCrafts] = useState<HeritageCraft[]>([]);
  const [knowledge, setKnowledge] = useState<CulturalKnowledge[]>([]);
  const [artisans, setArtisans] = useState<Artisan[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [query, setQuery] = useState("");
  const [assistantQuery, setAssistantQuery] = useState("");
  const [language, setLanguage] = useState<"en" | "hi" | "kn">("en");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([getHeritageCrafts(), getApprovedCulturalKnowledge(), getArtisans(), getProducts()])
      .then(([craftRows, knowledgeRows, artisanRows, productRows]) => {
        if (!active) return;
        setCrafts(craftRows);
        setKnowledge(knowledgeRows);
        setArtisans(artisanRows);
        setProducts(productRows);
      })
      .catch((reason: unknown) => {
        if (active)
          setError(reason instanceof Error ? reason.message : "Could not load the heritage guide.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const filtered = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    if (!normalized) return crafts;
    return crafts.filter((craft) =>
      [craft.name, craft.tribe, craft.region, craft.history, ...craft.steps]
        .join(" ")
        .toLocaleLowerCase()
        .includes(normalized),
    );
  }, [crafts, query]);

  const assistantAnswer = useMemo(() => {
    const normalized = assistantQuery.trim().toLocaleLowerCase();
    if (!normalized) return "";
    const knowledgeMatch = knowledge.find((record) =>
      [record.title, record.content, record.region]
        .join(" ")
        .toLocaleLowerCase()
        .includes(normalized),
    );
    if (knowledgeMatch) {
      return `${knowledgeMatch.title}: ${knowledgeMatch.content} Source: ${knowledgeMatch.source_attribution}.`;
    }
    const matches = crafts.filter((craft) =>
      [craft.name, craft.tribe, craft.region, craft.history, ...craft.steps]
        .join(" ")
        .toLocaleLowerCase()
        .includes(normalized),
    );
    if (!matches.length) {
      return "No authorized heritage record matches that question. Try a craft name, region or technique.";
    }
    const craft = matches[0];
    if (!craft) {
      return "No authorized heritage record matches that question. Try a craft name, region or technique.";
    }
    return `${craft.name} is recorded in ${craft.region}. History: ${craft.history} Care: ${craft.care_instructions.join("; ") || "No care guidance is recorded."}`;
  }, [assistantQuery, crafts, knowledge]);

  return (
    <div className="space-y-10">
      <header className="grid gap-8 border-b border-border pb-10 lg:grid-cols-[1.2fr_.8fr] lg:items-end">
        <div>
          <p className="text-sm font-semibold text-primary">Customer heritage guide</p>
          <h1 className="mt-3 max-w-3xl font-heading text-4xl leading-tight sm:text-5xl">
            Understand the hands, places and skills behind a craft
          </h1>
          <p className="mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground">
            Search authorized heritage records, explore regional traditions and find marketplace
            products connected to each craft.
          </p>
        </div>
        <div className="rounded-xl border border-border bg-card p-5">
          <label htmlFor="heritage-language" className="block text-sm font-semibold">
            Guide language
          </label>
          <select
            id="heritage-language"
            value={language}
            onChange={(event) => setLanguage(event.target.value as "en" | "hi" | "kn")}
            className="mt-2 w-full rounded-lg border border-input bg-background px-3 py-2"
          >
            <option value="en">English</option>
            <option value="hi">Hindi</option>
            <option value="kn">Kannada</option>
          </select>
          <p className="mt-2 text-xs text-muted-foreground">
            Language selection currently changes the guide interface. Live translation depends on
            configured provider credentials.
          </p>
        </div>
      </header>

      {error && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 p-4 text-sm text-destructive"
        >
          {error}
        </p>
      )}

      <section className="grid gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(280px,.65fr)]">
        <div className="space-y-4">
          <label htmlFor="craft-search" className="block text-sm font-semibold">
            Search craft, region or technique
          </label>
          <div className="relative">
            <Search
              aria-hidden
              className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <input
              id="craft-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Try Warli, Gond or Madhya Pradesh"
              className="w-full rounded-lg border border-input bg-background py-3 pl-10 pr-4"
            />
          </div>
        </div>
        <div className="rounded-xl border border-border bg-card p-5">
          <label htmlFor="heritage-assistant" className="block text-sm font-semibold">
            Ask the heritage guide
          </label>
          <input
            id="heritage-assistant"
            value={assistantQuery}
            onChange={(event) => setAssistantQuery(event.target.value)}
            placeholder="Ask about Gond care"
            className="mt-2 w-full rounded-lg border border-input bg-background px-3 py-2"
          />
          {assistantAnswer && (
            <p role="status" className="mt-3 text-sm leading-relaxed text-muted-foreground">
              {assistantAnswer}
            </p>
          )}
          {!assistantAnswer && (
            <p className="mt-3 text-xs text-muted-foreground">
              Answers use authorized heritage records only. This is a local record search, not a
              generative AI answer.
            </p>
          )}
        </div>
      </section>

      {loading ? (
        <div className="grid gap-4 md:grid-cols-2" aria-busy="true">
          {[1, 2, 3, 4].map((item) => (
            <div key={item} className="h-72 animate-pulse rounded-xl bg-muted" />
          ))}
        </div>
      ) : (
        <section aria-label="Regional craft exploration" className="grid gap-5 md:grid-cols-2">
          {filtered.map((craft) => {
            const relatedArtisan = artisans.find((artisan) => artisan.craft_id === craft.id);
            const relatedProduct = products.find((product) => product.craft_id === craft.id);
            return (
              <article
                key={craft.id}
                className="overflow-hidden rounded-xl border border-border bg-card"
              >
                <div className="aspect-[16/9] border-b border-border bg-muted">
                  <CraftArtwork craftId={craft.id} title={craft.name} />
                </div>
                <div className="space-y-4 p-5">
                  <div>
                    <h2 className="font-heading text-2xl">{craft.name}</h2>
                    <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
                      <MapPin aria-hidden className="size-4" /> {craft.region}
                    </p>
                  </div>
                  <p className="line-clamp-3 text-sm leading-relaxed text-muted-foreground">
                    {craft.history}
                  </p>
                  {craft.care_instructions.length > 0 && (
                    <p className="border-t border-border pt-3 text-sm">
                      <strong>Care:</strong> {craft.care_instructions[0]}
                    </p>
                  )}
                  {relatedArtisan && (
                    <p className="text-sm text-muted-foreground">
                      Authorized artisan story:{" "}
                      <Link
                        to="/artisans/$id"
                        params={{ id: relatedArtisan.id }}
                        className="font-semibold text-foreground underline underline-offset-4"
                      >
                        {relatedArtisan.display_name}
                      </Link>
                    </p>
                  )}
                  <div className="flex flex-wrap gap-3">
                    <Link
                      to="/culture/$id"
                      params={{ id: craft.id }}
                      className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
                    >
                      Explore craft <ArrowRight aria-hidden className="size-4" />
                    </Link>
                    {relatedProduct && (
                      <Link
                        to="/shop/$id"
                        params={{ id: relatedProduct.id }}
                        className="rounded-lg border border-input px-4 py-2 text-sm font-semibold"
                      >
                        View related product
                      </Link>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      )}

      {knowledge.length > 0 && (
        <section className="space-y-4 border-t border-border pt-8">
          <h2 className="font-heading text-2xl">Community-reviewed knowledge</h2>
          <div className="grid gap-4 md:grid-cols-2">
            {knowledge.map((record) => (
              <article key={record.id} className="rounded-xl border border-border p-5">
                <p className="text-xs font-semibold text-muted-foreground">
                  {record.region} · {record.language.toUpperCase()}
                </p>
                <h3 className="mt-2 font-heading text-xl">{record.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  {record.content}
                </p>
                <p className="mt-3 text-xs text-muted-foreground">
                  Source: {record.source_attribution}
                </p>
              </article>
            ))}
          </div>
        </section>
      )}

      <VoiceAssistant />
    </div>
  );
}
