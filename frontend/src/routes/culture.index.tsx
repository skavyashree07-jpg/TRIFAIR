import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowRight, BookOpen, Sparkles, Layers, PackageOpen } from "lucide-react";
import { getCrafts, getProducts, type Craft, type Product } from "@/api";
import { GiChip } from "@/components/culture/GiChip";
import { TriangleMotifBand } from "@/components/art/TriangleMotifBand";
import { CraftRegionMap } from "@/components/culture/CraftRegionMap";
import { ServerWakeNotice } from "@/components/ui/ServerWakeNotice";
import { ProductCard } from "@/components/shop/ProductCard";

export const Route = createFileRoute("/culture/")({
  head: () => ({
    meta: [
      { title: "Culture Hub & Craft Traditions | TRIFAIR" },
      {
        name: "description",
        content:
          "Explore the living traditions, sacred symbolism, and creation techniques of tribal crafts.",
      },
      { property: "og:title", content: "Culture Hub & Craft Traditions | TRIFAIR" },
      {
        property: "og:description",
        content:
          "Explore the living traditions, sacred symbolism, and creation techniques of tribal crafts.",
      },
    ],
  }),
  component: CultureIndexPage,
});

export function CultureIndexPage() {
  const { t } = useTranslation();
  const [crafts, setCrafts] = useState<Craft[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([getCrafts(), getProducts()])
      .then(([craftData, productData]) => {
        if (active) {
          setCrafts(craftData);
          setProducts(productData);
          setLoadError(false);
          setLoading(false);
        }
      })
      .catch((err) => {
        console.error("Failed to load crafts:", err);
        if (active) {
          setLoadError(true);
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="space-y-10">
      <section className="village-wall-card uneven-corners-lg p-6 sm:p-10 space-y-4">
        <div className="size-12 rounded-xl bg-accent/20 text-accent-foreground flex items-center justify-center uneven-corners-sm">
          <BookOpen className="size-6" aria-hidden="true" />
        </div>
        <h1 className="font-heading text-4xl sm:text-5xl text-foreground">{t("culture.title")}</h1>
        <p className="text-base sm:text-lg text-muted-foreground max-w-2xl">
          {t("culture.subtitle")}
        </p>
      </section>

      <TriangleMotifBand height={14} variant="alternating" />

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 animate-pulse" aria-busy="true">
          <ServerWakeNotice />
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-64 bg-muted/60 rounded-2xl uneven-corners" />
          ))}
        </div>
      ) : loadError ? (
        <div
          role="alert"
          className="village-wall-card uneven-corners text-center p-10 space-y-4"
        >
          <p className="text-lg text-muted-foreground">
            We couldn't load the craft and product information.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="tap inline-flex items-center justify-center rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground"
          >
            Try again
          </button>
        </div>
      ) : crafts.length === 0 ? (
        <div className="village-wall-card uneven-corners text-center p-10 space-y-3">
          <PackageOpen className="mx-auto size-8 text-muted-foreground" aria-hidden="true" />
          <p className="text-lg text-muted-foreground">No crafts are available right now.</p>
        </div>
      ) : (
        <>
          <CraftRegionMap crafts={crafts} />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {crafts.map((craft) => (
              <article
                key={craft.id}
                className="village-wall-card uneven-corners p-6 sm:p-8 flex flex-col justify-between space-y-6 transition-all hover:-translate-y-0.5 hover:shadow-md"
              >
                <div className="space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/80 pb-4">
                    <div>
                      <h2 className="font-heading text-2xl text-foreground">{craft.name}</h2>
                      <p className="text-xs text-muted-foreground font-medium mt-0.5">
                        {craft.tribe} &bull; {craft.region}
                      </p>
                    </div>

                    <GiChip giStatus={craft.gi_status} />
                  </div>

                  <p className="text-sm text-muted-foreground leading-relaxed line-clamp-3">
                    {craft.history}
                  </p>

                  <div className="flex flex-wrap gap-4 text-xs text-muted-foreground pt-1">
                    <span className="flex items-center gap-1.5 font-medium">
                      <Sparkles className="size-3.5 text-accent" aria-hidden="true" />
                      <span>
                        {craft.symbols.length} {t("culture.symbolsHeading").toLowerCase()}
                      </span>
                    </span>
                    <span className="flex items-center gap-1.5 font-medium">
                      <Layers className="size-3.5 text-primary" aria-hidden="true" />
                      <span>
                        {craft.steps.length} {t("culture.stepsHeading").toLowerCase()}
                      </span>
                    </span>
                  </div>
                </div>

                <div className="pt-4 border-t border-border/60 flex items-center justify-between">
                  <Link
                    to="/culture/$id"
                    params={{ id: craft.id }}
                    className="tap inline-flex items-center gap-2 font-semibold text-primary hover:text-primary/80"
                  >
                    <span>{t("culture.viewTradition")}</span>
                    <ArrowRight className="size-4" aria-hidden="true" />
                  </Link>

                  <Link
                    to="/shop"
                    search={{ craft: craft.id }}
                    className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
                  >
                    {t("culture.exploreCrafts")}
                  </Link>
                </div>
                {(() => {
                  const craftProducts = products.filter(
                    (product) => product.craft_id === craft.id && product.status === "VERIFIED",
                  );
                  if (craftProducts.length === 0) {
                    return (
                      <p className="border-t border-border/60 pt-4 text-sm text-muted-foreground">
                        No verified products are available for this craft yet.
                      </p>
                    );
                  }
                  return (
                    <div className="border-t border-border/60 pt-4 space-y-3">
                      <div className="flex items-center justify-between gap-3">
                        <h3 className="font-heading text-lg text-foreground">Verified products</h3>
                        <span className="text-xs text-muted-foreground">{craftProducts.length}</span>
                      </div>
                      <div className="grid gap-4 sm:grid-cols-2">
                        {craftProducts.slice(0, 4).map((product) => (
                          <ProductCard key={product.id} product={product} craft={craft} />
                        ))}
                      </div>
                      {craftProducts.length > 4 && (
                        <Link
                          to="/shop"
                          search={{ craft: craft.id }}
                          className="tap inline-flex items-center justify-center rounded-lg border border-primary px-4 py-2 text-sm font-semibold text-primary hover:bg-primary/5"
                        >
                          View all {craftProducts.length} products
                        </Link>
                      )}
                    </div>
                  );
                })()}
              </article>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
