import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowRight, BookOpen, Layers, MapPin } from "lucide-react";
import {
  getApprovedCulturalKnowledge,
  getHeritageCrafts,
  type CulturalKnowledge,
  type HeritageCraft,
} from "@/api";
import { CraftArtwork } from "@/components/art/CraftArtwork";
import { ServerWakeNotice } from "@/components/ui/ServerWakeNotice";

export const Route = createFileRoute("/heritage")({
  head: () => ({
    meta: [
      { title: "Explore the Heritage | TRIFAIR" },
      {
        name: "description",
        content:
          "Learn about craft traditions, communities, techniques and sample heritage stories.",
      },
    ],
  }),
  component: HeritagePage,
});

export function HeritagePage() {
  const { t } = useTranslation();
  const [crafts, setCrafts] = useState<HeritageCraft[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [verifiedKnowledge, setVerifiedKnowledge] = useState<CulturalKnowledge[]>([]);

  useEffect(() => {
    let active = true;
    Promise.all([getHeritageCrafts(), getApprovedCulturalKnowledge()])
      .then(([rows, knowledge]) => {
        if (active) {
          setCrafts(rows);
          setVerifiedKnowledge(knowledge);
        }
      })
      .catch((reason: unknown) => {
        if (active) {
          setError(reason instanceof Error ? reason.message : "Unable to load heritage records.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const filteredCrafts = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    if (!normalized) return crafts;
    return crafts.filter((craft) =>
      [craft.name, craft.tribe, craft.region, craft.history, ...craft.steps]
        .join(" ")
        .toLocaleLowerCase()
        .includes(normalized),
    );
  }, [crafts, query]);

  return (
    <div className="space-y-10">
      <section className="grid gap-8 border-b border-border pb-10 md:grid-cols-[1.35fr_.65fr] md:items-end">
        <div className="space-y-5">
          <p className="text-sm font-semibold text-primary">Learn & Discover</p>
          <h1 className="max-w-3xl font-heading text-4xl leading-tight text-foreground sm:text-5xl">
            Explore the heritage behind every craft
          </h1>
          <p className="max-w-2xl text-base leading-relaxed text-muted-foreground">
            Learn about traditions, materials, production and artisan journeys without leaving the
            cultural learning experience.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border">
          <div className="bg-card p-5">
            <BookOpen className="mb-4 size-5 text-primary" aria-hidden />
            <p className="text-2xl font-heading text-foreground">{crafts.length}</p>
            <p className="text-xs text-muted-foreground">Craft traditions</p>
          </div>
          <div className="bg-card p-5">
            <Layers className="mb-4 size-5 text-primary" aria-hidden />
            <p className="text-2xl font-heading text-foreground">
              {crafts.reduce((sum, craft) => sum + craft.steps.length, 0)}
            </p>
            <p className="text-xs text-muted-foreground">Making steps</p>
          </div>
        </div>
      </section>

      <section aria-label="Heritage search" className="space-y-3">
        <label htmlFor="heritage-search" className="block text-sm font-semibold text-foreground">
          Search crafts, regions, techniques or history
        </label>
        <input
          id="heritage-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Try Dokra, Maharashtra or weaving"
          className="w-full rounded-lg border border-input bg-background px-4 py-3 text-base text-foreground"
        />
        {query && (
          <p role="status" className="text-sm text-muted-foreground">
            {filteredCrafts.length} matching demonstration records
          </p>
        )}
      </section>

      {verifiedKnowledge.length > 0 && (
        <section className="space-y-4 border-y border-border py-8">
          <h2 className="font-heading text-2xl text-foreground">Community-reviewed knowledge</h2>
          <div className="grid gap-4 md:grid-cols-2">
            {verifiedKnowledge.map((record) => (
              <article key={record.id} className="rounded-xl border border-border bg-card p-5">
                <p className="text-xs font-semibold text-muted-foreground">
                  {record.region} · {record.language.toUpperCase()}
                </p>
                <h3 className="mt-2 font-heading text-xl text-foreground">{record.title}</h3>
                <p className="mt-2 line-clamp-4 text-sm leading-relaxed text-muted-foreground">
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

      {loading ? (
        <div className="grid gap-6 md:grid-cols-2" aria-busy="true">
          <ServerWakeNotice />
          {[1, 2].map((item) => (
            <div key={item} className="h-72 animate-pulse rounded-xl bg-muted" />
          ))}
        </div>
      ) : error ? (
        <p
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/5 p-5 text-destructive"
        >
          {error}
        </p>
      ) : filteredCrafts.length ? (
        <div className="grid gap-6 md:grid-cols-2">
          {filteredCrafts.map((craft) => (
            <article
              key={craft.id}
              className="overflow-hidden rounded-xl border border-border bg-card"
            >
              <div className="aspect-[16/9] overflow-hidden border-b border-border bg-muted">
                <CraftArtwork craftId={craft.id} title={craft.name} />
              </div>
              <div className="space-y-4 p-6">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h2 className="font-heading text-2xl text-foreground">{craft.name}</h2>
                    <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
                      <MapPin className="size-4" aria-hidden />
                      {craft.region}
                    </p>
                  </div>
                  {craft.sample && (
                    <span className="shrink-0 rounded-full border border-border px-3 py-1 text-xs font-semibold text-muted-foreground">
                      Sample
                    </span>
                  )}
                </div>
                <p className="line-clamp-3 text-sm leading-relaxed text-muted-foreground">
                  {craft.history}
                </p>
                <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
                  <Link
                    to="/culture/$id"
                    params={{ id: craft.id }}
                    className="tap inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground"
                  >
                    Explore craft
                    <ArrowRight className="size-4" aria-hidden />
                  </Link>
                  <Link
                    to="/shop"
                    search={{ craft: craft.id }}
                    className="tap inline-flex items-center rounded-md px-3 py-2.5 text-sm font-semibold text-foreground underline-offset-4 hover:underline"
                  >
                    Related products
                  </Link>
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <section className="rounded-xl border border-dashed border-border p-8 text-center">
          <h2 className="font-heading text-xl text-foreground">No matching heritage records</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Try a craft name, region or making technique.
          </p>
          <button
            type="button"
            onClick={() => setQuery("")}
            className="mt-4 rounded-lg border border-input px-4 py-2 text-sm font-semibold"
          >
            Clear search
          </button>
        </section>
      )}
    </div>
  );
}
