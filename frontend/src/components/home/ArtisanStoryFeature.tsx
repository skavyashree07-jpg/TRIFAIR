import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { MapPin, Sparkles } from "lucide-react";
import { getArtisans, getCraft, getProducts, type Artisan, type Craft, type Product } from "@/api";

export function ArtisanStoryFeature() {
  const [artisan, setArtisan] = useState<Artisan | null>(null);
  const [craft, setCraft] = useState<Craft | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    getArtisans()
      .then(async (rows) => {
        const demoArtisan = rows.find((row) => row.consent_status === "consented") ?? null;
        if (!demoArtisan) return;
        const [craftRow, productRows] = await Promise.all([
          getCraft(demoArtisan.craft_id),
          getProducts(),
        ]);
        if (!active) return;
        setArtisan(demoArtisan);
        setCraft(craftRow);
        setProducts(
          productRows.filter((product) => product.artisan_id === demoArtisan.id).slice(0, 3),
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <section
      aria-labelledby="artisan-story-heading"
      className="overflow-hidden rounded-[28px] border border-[#d7c6a4] bg-[#12342f] text-[#fffaf0]"
    >
      <div className="grid lg:grid-cols-[.9fr_1.1fr]">
        <div className="relative min-h-[360px] overflow-hidden">
          {products[0]?.images?.[0] ? (
            <img
              src={products[0].images[0]}
              alt={`Demonstration image associated with ${artisan?.display_name ?? "this artisan"}`}
              className="absolute inset-0 h-full w-full object-cover opacity-90"
            />
          ) : (
            <div className="absolute inset-0 grid place-items-center bg-[#1b4a42] px-8 text-center">
              <p className="max-w-sm text-lg text-[#e8efe9]">
                Demonstration portrait awaiting a consented artisan photograph
              </p>
            </div>
          )}
          <div className="absolute left-5 top-5 rounded-full border border-white/50 bg-[#12342f]/90 px-3 py-1.5 text-xs font-bold tracking-wide">
            DEMO PROFILE
          </div>
        </div>
        <div className="flex flex-col justify-center p-7 sm:p-10 lg:p-12">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#f1c96b]">
            Artisan story
          </p>
          <h2 id="artisan-story-heading" className="mt-3 font-heading text-4xl leading-tight">
            {loading ? "Loading artisan story" : (artisan?.display_name ?? "Demo artisan profile")}
          </h2>
          <p className="mt-2 flex items-center gap-2 text-sm text-[#d9e3dc]">
            <MapPin aria-hidden="true" className="size-4" />
            {artisan?.village ?? "Location awaiting consent"}
          </p>
          <p className="mt-4 text-sm text-[#d9e3dc]">
            {craft?.name ?? "Craft specialization unavailable"} ·{" "}
            {artisan?.years_experience != null
              ? `${artisan.years_experience} years recorded`
              : "Experience not recorded"}
          </p>
          <p className="mt-5 max-w-xl text-base leading-relaxed text-[#f9f5e9]">
            {artisan?.story ??
              "This fictional demonstration profile is a sample record. Its story is available only when an authorized demo artisan profile is loaded."}
          </p>
          <blockquote className="mt-5 border-l-2 border-[#e3a82b] pl-4 text-lg italic">
            &quot;
            {artisan?.story
              ? "This demonstration story is shared only as a sample artisan narrative."
              : "Artisan story awaiting consent."}
            &quot;
          </blockquote>
          <div className="mt-5 flex items-start gap-3 text-sm text-[#d9e3dc]">
            <Sparkles aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[#f1c96b]" />
            <p>
              Cultural significance:{" "}
              {craft?.history ??
                "Available only after a consented craft heritage record is loaded."}
            </p>
          </div>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link
              to={artisan ? "/artisans/$id" : "/artisans"}
              {...(artisan ? { params: { id: artisan.id } } : {})}
              className="inline-flex items-center justify-center rounded-lg bg-[#f1c96b] px-5 py-3 text-sm font-bold text-[#12342f]"
            >
              Learn more
            </Link>
            {products[0] ? (
              <Link
                to="/shop/$id"
                params={{ id: products[0].id }}
                className="inline-flex items-center justify-center rounded-lg border border-white/50 px-5 py-3 text-sm font-bold text-white"
              >
                View artisan product
              </Link>
            ) : (
              <Link
                to="/shop"
                className="inline-flex items-center justify-center rounded-lg border border-white/50 px-5 py-3 text-sm font-bold text-white"
              >
                Browse demo products
              </Link>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
