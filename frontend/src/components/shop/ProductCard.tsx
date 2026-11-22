import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ArrowRight, Heart, Tag } from "lucide-react";
import { formatPrice, priceOf } from "@/api";
import type { Craft, Product } from "@/types";
import { CraftArtwork } from "@/components/art/CraftArtwork";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { toggleSavedProduct, useWishlistIds } from "@/lib/saved-products";

export interface ProductCardProps {
  product: Product;
  craft?: Craft | null | undefined;
}

export function ProductCard({ product, craft }: ProductCardProps) {
  const { t, i18n } = useTranslation();
  const savedIds = useWishlistIds();
  const isSaved = savedIds.includes(product.id);
  const price = priceOf(product);
  const wageShare = price.total > 0 ? Math.round((price.components.labour / price.total) * 100) : 0;

  return (
    <article className="village-wall-card uneven-corners flex flex-col justify-between overflow-hidden transition-all hover:-translate-y-0.5 hover:shadow-md">
      <div className="space-y-4">
        <div className="relative aspect-16/10 w-full overflow-hidden border-b border-border/80 bg-muted/40">
          {product.images?.[0] ? (
            <img
              src={product.images[0]}
              alt={product.title}
              className="h-full w-full object-cover"
              loading="lazy"
            />
          ) : (
            <CraftArtwork craftId={product.craft_id} title={product.title} />
          )}
          <div className="absolute right-3 top-3">
            <StatusBadge status={product.status} />
          </div>
          <button
            type="button"
            aria-label={t(isSaved ? "wishlist.remove" : "wishlist.save", { title: product.title })}
            aria-pressed={isSaved}
            onClick={() => toggleSavedProduct(product.id)}
            className="tap absolute left-3 top-3 inline-flex size-10 items-center justify-center rounded-full border border-border bg-background text-foreground shadow-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
          >
            <Heart
              aria-hidden="true"
              className={`size-5 ${isSaved ? "fill-current text-danger-text" : ""}`}
            />
          </button>
        </div>

        {/* Product Details */}
        <div className="space-y-2">
          {craft && (
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <span>{craft.name}</span>
              <span>&bull;</span>
              <span>{craft.region}</span>
            </div>
          )}

          <h3 className="font-heading text-xl text-foreground line-clamp-1">{product.title}</h3>

          <p className="text-sm text-muted-foreground line-clamp-2">{product.description}</p>

          {/* Labels chips */}
          {product.labels && product.labels.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {product.labels.map((lbl) => (
                <span
                  key={lbl}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded bg-secondary/80 text-secondary-foreground font-medium"
                >
                  <Tag className="size-2.5" aria-hidden="true" />
                  <span>{lbl}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="mt-5 border-t border-border/60 p-5 pt-4 space-y-4">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-sm text-muted-foreground">{t("shop.cardPrice")}</span>
          <span className="font-heading text-2xl font-bold text-foreground">
            {formatPrice(price.total, i18n.language)}
          </span>
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-foreground">{t("shop.wageShare")}</span>
            <span className="font-semibold text-primary">
              {formatPrice(price.components.labour, i18n.language)} ({wageShare}%)
            </span>
          </div>
          <div
            role="progressbar"
            aria-label={t("shop.wageShare")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={wageShare}
            className="h-2 overflow-hidden rounded-full bg-muted"
          >
            <div className="h-full rounded-full bg-primary" style={{ width: `${wageShare}%` }} />
          </div>
        </div>

        <Link
          to="/shop/$id"
          params={{ id: product.id }}
          className="tap w-full inline-flex items-center justify-between rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground uneven-corners-sm transition-all hover:bg-primary/90"
        >
          <span>{t("shop.viewDetails")}</span>
          <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </div>
    </article>
  );
}
