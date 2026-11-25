import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Heart, ShoppingCart, ArrowRight } from "lucide-react";
import { useCart } from "@/lib/cart-store";
import { toggleSavedProduct, useWishlistIds } from "@/lib/saved-products";
import {
  formatPrice,
  getArtisans,
  getCrafts,
  getProducts,
  priceOf,
  type Artisan,
  type Craft,
  type Product,
} from "@/api";
import { CraftArtwork } from "@/components/art/CraftArtwork";

const DEMO_IMAGE_BY_CRAFT: Record<string, string> = {
  "craft-warli":
    "https://images.unsplash.com/photo-1610030469983-98e550d6193c?auto=format&fit=crop&w=900&q=85",
  "craft-gond":
    "https://images.unsplash.com/photo-1586023492125-27b2c045efd7?auto=format&fit=crop&w=900&q=85",
  "craft-dokra":
    "https://images.unsplash.com/photo-1582562124811-c90e0de8efc8?auto=format&fit=crop&w=900&q=85",
  "craft-bodo":
    "https://images.unsplash.com/photo-1533090481720-856c6e3c1fdc?auto=format&fit=crop&w=900&q=85",
};

export function FeaturedCraftShowcase() {
  const savedIds = useWishlistIds();
  const { add } = useCart();
  const [addedId, setAddedId] = useState<string | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [artisans, setArtisans] = useState<Artisan[]>([]);
  const [crafts, setCrafts] = useState<Craft[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    Promise.all([getProducts(), getArtisans(), getCrafts()])
      .then(([productRows, artisanRows, craftRows]) => {
        if (!active) return;
        setProducts(productRows.filter((product) => product.status === "VERIFIED").slice(0, 7));
        setArtisans(artisanRows);
        setCrafts(craftRows);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const artisanById = useMemo(
    () => new Map(artisans.map((artisan) => [artisan.id, artisan])),
    [artisans],
  );
  const craftById = useMemo(() => new Map(crafts.map((craft) => [craft.id, craft])), [crafts]);

  return (
    <section aria-labelledby="featured-crafts-heading" className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">
            Curated demonstration catalogue
          </p>
          <h2
            id="featured-crafts-heading"
            className="mt-2 font-heading text-3xl sm:text-4xl text-foreground"
          >
            Featured handcrafted pieces
          </h2>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            Concept showcase names and prices are clearly labeled sample data. Product links open
            the corresponding demonstration marketplace record.
          </p>
        </div>
        <Link
          to="/shop"
          className="inline-flex items-center gap-2 text-sm font-semibold text-primary"
        >
          Browse marketplace
          <ArrowRight aria-hidden="true" className="size-4" />
        </Link>
      </div>

      {loading ? (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" aria-busy="true">
          {[1, 2, 3, 4].map((item) => (
            <div key={item} className="h-96 animate-pulse rounded-2xl bg-muted" />
          ))}
        </div>
      ) : products.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-8 text-sm text-muted-foreground">
          No verified marketplace products are available in the sample catalogue.
        </p>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {products.map((product) => {
            const artisan = artisanById.get(product.artisan_id);
            const craft = craftById.get(product.craft_id);
            const price = priceOf(product);
            const isSaved = savedIds.includes(product.id);
            return (
              <article
                key={product.id}
                className="overflow-hidden rounded-2xl border border-border bg-card shadow-[0_12px_35px_-22px_rgba(20,16,31,.45)] transition-transform hover:-translate-y-1"
              >
                <div className="relative aspect-[4/3] overflow-hidden bg-muted">
                  {product.images?.[0] ? (
                    <img
                      src={product.images[0]}
                      alt={`${product.title}, marketplace craft product`}
                      className="h-full w-full object-cover"
                      loading="lazy"
                    />
                  ) : DEMO_IMAGE_BY_CRAFT[product.craft_id] ? (
                    <img
                      src={DEMO_IMAGE_BY_CRAFT[product.craft_id]}
                      alt={`${product.title}, demonstration craft image`}
                      className="h-full w-full object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <CraftArtwork craftId={product.craft_id} title={product.title} />
                  )}
                  <button
                    type="button"
                    aria-label={
                      isSaved
                        ? `Remove ${product.title} from wishlist`
                        : `Save ${product.title} to wishlist`
                    }
                    aria-pressed={isSaved}
                    onClick={() => toggleSavedProduct(product.id)}
                    className="absolute right-3 top-3 grid size-10 place-items-center rounded-full border border-white/70 bg-white/95 text-[#231a47] shadow-sm"
                  >
                    <Heart
                      aria-hidden="true"
                      className={`size-5 ${isSaved ? "fill-current" : ""}`}
                    />
                  </button>
                </div>
                <div className="space-y-4 p-5">
                  <div>
                    <p className="text-xs font-semibold text-primary">
                      {craft?.name ?? "Marketplace craft"}
                    </p>
                    <h3 className="mt-1 font-heading text-xl text-foreground">{product.title}</h3>
                    {artisan ? (
                      <Link
                        to="/artisans/$id"
                        params={{ id: artisan.id }}
                        className="mt-1 block text-sm font-semibold text-primary underline-offset-4 hover:underline"
                      >
                        by {artisan.display_name}
                      </Link>
                    ) : (
                      <p className="mt-1 text-sm text-muted-foreground">
                        Artisan details unavailable
                      </p>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {product.status === "VERIFIED"
                      ? "Verified origin"
                      : "Verification status unavailable"}
                  </p>
                  <p className="font-heading text-2xl text-foreground">
                    {formatPrice(price.total, "en")}
                  </p>
                  <div className="grid grid-cols-[1fr_auto] gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        add(product.id);
                        setAddedId(product.id);
                      }}
                      className="inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2.5 text-sm font-semibold text-primary-foreground"
                    >
                      <ShoppingCart aria-hidden="true" className="size-4" />
                      {addedId === product.id ? "Added" : "Add to cart"}
                    </button>
                    <Link
                      to="/shop/$id"
                      params={{ id: product.id }}
                      aria-label={`View ${product.title} details`}
                      className="grid size-11 place-items-center rounded-lg border border-input"
                    >
                      <ArrowRight aria-hidden="true" className="size-4" />
                    </Link>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
