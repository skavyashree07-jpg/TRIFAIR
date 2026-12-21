import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Minus, Plus, ShoppingCart, Trash2 } from "lucide-react";
import { createPublicOrder, formatPrice, getProducts, priceOf } from "@/api";
import type { Product } from "@/types";
import { ServerWakeNotice } from "@/components/ui/ServerWakeNotice";
import {
  removeFromCart,
  setCart,
  uniqueVerifiedCartProducts,
  updateCartQuantity,
  useCart,
} from "@/lib/commerce-store";

export const Route = createFileRoute("/cart")({
  head: () => ({
    meta: [
      { title: "Demo Cart | TRIFAIR" },
      { name: "description", content: "Review a sample cart and try the simulated checkout." },
    ],
  }),
  component: CartPage,
});

export function CartPage() {
  const { t, i18n } = useTranslation();
  const cart = useCart();
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [orders, setOrders] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    getProducts()
      .then((items) => {
        if (active) setProducts(items);
      })
      .catch((error: unknown) => {
        console.error("Failed to load cart products:", error);
        if (active) {
          setLoadError(error instanceof Error ? error.message : t("cart.loadError"));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [t]);

  const entries = useMemo(() => uniqueVerifiedCartProducts(cart, products), [cart, products]);
  const total = entries.reduce(
    (sum, entry) => sum + priceOf(entry.product).total * entry.item.quantity,
    0,
  );

  async function checkout() {
    if (!entries.length || submitting) return;
    setSubmitting(true);
    setLoadError(null);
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
    } catch (error: unknown) {
      setOrders(created);
      setLoadError(
        error instanceof Error ? error.message : "Sandbox checkout could not be completed.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-2 py-16 text-center text-muted-foreground" aria-busy="true">
        <p>{t("cart.loading")}</p>
        <ServerWakeNotice />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <header className="space-y-2">
        <Link
          to="/shop"
          className="tap inline-flex items-center gap-2 text-sm font-semibold text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {t("product.backToShop")}
        </Link>
        <h1 className="font-heading text-4xl text-foreground">{t("cart.title")}</h1>
      </header>

      <p className="rounded-lg border border-accent/50 bg-accent/10 p-4 text-sm font-medium text-foreground">
        {t("cart.demoNotice")}
      </p>

      {loadError && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-foreground"
        >
          {loadError}
        </p>
      )}
      {orders.length > 0 && (
        <p
          role="status"
          className="rounded-lg border border-success/40 bg-success/10 p-4 text-sm text-foreground"
        >
          Sandbox order created: {orders.join(", ")}. No payment was collected.
        </p>
      )}

      {entries.length === 0 ? (
        <section className="village-wall-card uneven-corners space-y-4 p-8 text-center">
          <ShoppingCart className="mx-auto size-9 text-muted-foreground" aria-hidden="true" />
          <h2 className="font-heading text-2xl text-foreground">{t("cart.empty")}</h2>
          <Link
            to="/shop"
            className="tap inline-flex rounded-md bg-primary px-4 py-2 font-semibold text-primary-foreground"
          >
            {t("cart.continueShopping")}
          </Link>
        </section>
      ) : (
        <section className="space-y-4">
          <ul className="space-y-3">
            {entries.map(({ item, product }) => (
              <li
                key={product.id}
                className="village-wall-card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <h2 className="font-heading text-lg font-semibold text-foreground">
                    {product.title}
                  </h2>
                  <p className="text-sm text-muted-foreground">{product.description}</p>
                  <p className="text-sm text-muted-foreground">
                    {t("cart.quantity")}: {item.quantity}
                  </p>
                  <p className="font-semibold text-foreground">
                    {formatPrice(priceOf(product).total * item.quantity, i18n.language)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label={`Decrease ${product.title} quantity`}
                    onClick={() => updateCartQuantity(product.id, item.quantity - 1)}
                    className="tap inline-flex size-9 items-center justify-center rounded-lg border border-input"
                  >
                    <Minus className="size-4" aria-hidden="true" />
                  </button>
                  <span className="w-8 text-center font-semibold">{item.quantity}</span>
                  <button
                    type="button"
                    aria-label={`Increase ${product.title} quantity`}
                    onClick={() => updateCartQuantity(product.id, item.quantity + 1)}
                    className="tap inline-flex size-9 items-center justify-center rounded-lg border border-input"
                  >
                    <Plus className="size-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${product.title}`}
                    onClick={() => removeFromCart(product.id)}
                    className="tap inline-flex size-9 items-center justify-center rounded-lg border border-destructive/40 text-destructive"
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between border-t border-border pt-4">
            <span className="font-semibold text-foreground">{t("cart.total")}</span>
            <span className="font-heading text-2xl font-bold text-foreground">
              {formatPrice(total, i18n.language)}
            </span>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void checkout()}
            className="tap w-full rounded-md bg-primary px-5 py-3 font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
          >
            {submitting ? "Creating sandbox orders..." : t("cart.simulateCheckout")}
          </button>
          <p className="text-xs text-muted-foreground">
            This creates sandbox order records through the existing backend. No payment is
            collected.
          </p>
        </section>
      )}
    </div>
  );
}
