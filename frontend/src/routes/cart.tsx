import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Minus, Plus, ShoppingCart, Trash2 } from "lucide-react";
import { createPublicOrder, getProducts, priceOf } from "@/api";
import type { Product } from "@/types";
import {
  removeFromCart,
  setCart,
  uniqueVerifiedCartProducts,
  updateCartQuantity,
  useCart,
} from "@/lib/commerce-store";

export const Route = createFileRoute("/cart")({
  component: CartPage,
});

export function CartPage() {
  const cart = useCart();
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [orders, setOrders] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    getProducts()
      .then((value) => {
        if (active) setProducts(value);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Could not load cart.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const entries = useMemo(
    () => uniqueVerifiedCartProducts(cart, products),
    [cart, products],
  );

  const total = entries.reduce(
    (sum, entry) => sum + priceOf(entry.product).total * entry.item.quantity,
    0,
  );

  async function checkout() {
    if (!entries.length || submitting) return;
    setSubmitting(true);
    setError(null);
    const created: string[] = [];
    try {
      for (const entry of entries) {
        const order = await createPublicOrder(
          entry.product.id,
          entry.item.quantity,
          "TRIFAIR website cart",
        );
        created.push(order.id);
      }
      setOrders(created);
      setCart([]);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Sandbox checkout could not be completed.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Marketplace</p>
          <h1 className="font-heading text-4xl text-foreground">Your cart</h1>
        </div>
        <Link to="/shop" className="tap inline-flex items-center gap-2 text-sm font-semibold text-foreground">
          <ArrowLeft className="size-4" />
          Continue shopping
        </Link>
      </div>

      {orders.length > 0 && (
        <div role="status" className="rounded-lg border border-success/40 bg-success/10 p-4 text-sm text-foreground">
          Sandbox order created: {orders.join(", ")}. No payment was collected.
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-foreground">
          {error}
        </div>
      )}

      {loading ? (
        <div className="h-48 animate-pulse rounded-lg bg-muted" aria-busy="true" />
      ) : entries.length === 0 ? (
        <div className="village-wall-card uneven-corners p-10 text-center space-y-4">
          <ShoppingCart className="mx-auto size-8 text-muted-foreground" aria-hidden />
          <h2 className="font-heading text-2xl text-foreground">Your cart is empty</h2>
          <Link to="/shop" className="tap inline-flex rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground">
            Browse the shop
          </Link>
        </div>
      ) : (
        <div className="grid gap-8 lg:grid-cols-[1fr_320px]">
          <div className="space-y-3">
            {entries.map(({ item, product }) => (
              <article key={product.id} className="village-wall-card uneven-corners flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
                <div className="flex-1">
                  <Link to="/shop/$id" params={{ id: product.id }} className="font-heading text-xl text-foreground hover:underline">
                    {product.title}
                  </Link>
                  <p className="text-sm text-muted-foreground">{product.description}</p>
                </div>
                <div className="flex items-center gap-2">
                  <button type="button" aria-label={`Decrease ${product.title} quantity`} onClick={() => updateCartQuantity(product.id, item.quantity - 1)} className="tap inline-flex size-9 items-center justify-center rounded-lg border border-input">
                    <Minus className="size-4" />
                  </button>
                  <span className="w-8 text-center font-semibold">{item.quantity}</span>
                  <button type="button" aria-label={`Increase ${product.title} quantity`} onClick={() => updateCartQuantity(product.id, item.quantity + 1)} className="tap inline-flex size-9 items-center justify-center rounded-lg border border-input">
                    <Plus className="size-4" />
                  </button>
                  <button type="button" aria-label={`Remove ${product.title}`} onClick={() => removeFromCart(product.id)} className="tap inline-flex size-9 items-center justify-center rounded-lg border border-destructive/40 text-destructive">
                    <Trash2 className="size-4" />
                  </button>
                </div>
                <strong className="sm:w-28 sm:text-right">₹{(priceOf(product).total * item.quantity).toLocaleString("en-IN")}</strong>
              </article>
            ))}
          </div>
          <aside className="village-wall-card uneven-corners h-fit space-y-4 p-5">
            <h2 className="font-heading text-2xl text-foreground">Order summary</h2>
            <div className="flex justify-between border-t border-border pt-4">
              <span>Sandbox total</span>
              <strong>₹{total.toLocaleString("en-IN")}</strong>
            </div>
            <button type="button" disabled={submitting} onClick={() => void checkout()} className="tap w-full rounded-lg bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground disabled:opacity-60">
              {submitting ? "Creating sandbox orders..." : "Create sandbox orders"}
            </button>
            <p className="text-xs text-muted-foreground">This creates real sandbox order records through the existing backend. It does not collect payment.</p>
          </aside>
        </div>
      )}
    </div>
  );
}
