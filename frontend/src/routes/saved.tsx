import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Heart } from "lucide-react";
import { getProducts } from "@/api";
import type { Product } from "@/types";
import { toggleSavedProduct, useSavedProducts } from "@/lib/commerce-store";
import { ProductCard } from "@/components/shop/ProductCard";

export const Route = createFileRoute("/saved")({
  component: SavedPage,
});

export function SavedPage() {
  const saved = useSavedProducts();
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    getProducts()
      .then((value) => {
        if (active) setProducts(value);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const savedProducts = products.filter((product) => saved.includes(product.id));

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Your collection</p>
        <h1 className="font-heading text-4xl text-foreground">Saved Crafts</h1>
      </div>

      {loading ? (
        <div className="h-48 animate-pulse rounded-lg bg-muted" aria-busy="true" />
      ) : savedProducts.length === 0 ? (
        <div className="village-wall-card uneven-corners p-10 text-center space-y-4">
          <Heart className="mx-auto size-8 text-muted-foreground" aria-hidden />
          <h2 className="font-heading text-2xl text-foreground">No saved crafts yet</h2>
          <Link to="/shop" className="tap inline-flex rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground">
            Explore the shop
          </Link>
        </div>
      ) : (
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {savedProducts.map((product) => (
            <div key={product.id} className="space-y-2">
              <ProductCard product={product} />
              <button type="button" onClick={() => toggleSavedProduct(product.id)} className="tap w-full text-sm font-medium text-muted-foreground hover:text-foreground">
                Remove from Saved Crafts
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
