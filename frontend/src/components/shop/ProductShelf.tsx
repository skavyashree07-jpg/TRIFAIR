import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { getCrafts, getProducts, type Craft, type Product } from "@/api";
import { ProductCard } from "@/components/shop/ProductCard";
import { useRecentlyViewedIds, useWishlistIds } from "@/lib/saved-products";

function ProductGrid({ products, crafts }: { products: Product[]; crafts: Craft[] }) {
  const craftById = useMemo(() => new Map(crafts.map((craft) => [craft.id, craft])), [crafts]);
  return (
    <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
      {products.map((product) => (
        <ProductCard key={product.id} product={product} craft={craftById.get(product.craft_id)} />
      ))}
    </div>
  );
}

export function WishlistPageContent() {
  const { t } = useTranslation();
  const ids = useWishlistIds();
  const idKey = ids.join("|");
  const [products, setProducts] = useState<Product[]>([]);
  const [crafts, setCrafts] = useState<Craft[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    if (!ids.length) {
      setProducts([]);
      setCrafts([]);
      setLoading(false);
      setError(false);
      return () => {
        active = false;
      };
    }
    setLoading(true);
    Promise.all([getProducts(), getCrafts()])
      .then(([allProducts, allCrafts]) => {
        if (!active) return;
        const byId = new Map(allProducts.map((product) => [product.id, product]));
        setProducts(
          ids
            .map((id) => byId.get(id))
            .filter((product): product is Product => product !== undefined),
        );
        setCrafts(allCrafts);
        setError(false);
      })
      .catch((reason: unknown) => {
        console.error("Could not load wishlist products:", reason);
        if (active) setError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [idKey, ids]);

  return (
    <section className="space-y-6">
      <h1 className="font-heading text-4xl text-foreground">{t("wishlist.title")}</h1>
      {loading && <p role="status">{t("wishlist.loading")}</p>}
      {error && <p role="alert">{t("wishlist.error")}</p>}
      {!loading && !error && products.length === 0 && (
        <div className="village-wall-card uneven-corners p-6">
          <p className="text-muted-foreground">{t("wishlist.empty")}</p>
          <Link to="/shop" className="mt-3 inline-flex font-semibold text-primary underline">
            {t("wishlist.browse")}
          </Link>
        </div>
      )}
      {!loading && products.length > 0 && <ProductGrid products={products} crafts={crafts} />}
    </section>
  );
}

export function RecentlyViewed({ currentProductId }: { currentProductId: string }) {
  const { t } = useTranslation();
  const ids = useRecentlyViewedIds();
  const idKey = ids.join("|");
  const [products, setProducts] = useState<Product[]>([]);
  const [crafts, setCrafts] = useState<Craft[]>([]);

  useEffect(() => {
    let active = true;
    const recentIds = ids.filter((id) => id !== currentProductId);
    if (!recentIds.length) {
      setProducts([]);
      return () => {
        active = false;
      };
    }
    Promise.all([getProducts(), getCrafts()])
      .then(([allProducts, allCrafts]) => {
        if (!active) return;
        const byId = new Map(allProducts.map((product) => [product.id, product]));
        setProducts(
          recentIds
            .map((id) => byId.get(id))
            .filter((product): product is Product => product !== undefined),
        );
        setCrafts(allCrafts);
      })
      .catch((reason: unknown) => {
        console.error("Could not load recently viewed products:", reason);
      });
    return () => {
      active = false;
    };
  }, [currentProductId, idKey, ids]);

  if (!products.length) return null;
  return (
    <section aria-labelledby="recent-products-heading" className="space-y-5">
      <h2 id="recent-products-heading" className="font-heading text-2xl text-foreground">
        {t("wishlist.recentlyViewed")}
      </h2>
      <ProductGrid products={products} crafts={crafts} />
    </section>
  );
}
