import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ShoppingCart, Trash2 } from "lucide-react";
import { formatPrice, getProducts, priceOf, type Product } from "@/api";
import { useCart } from "@/lib/cart-store";
import { ServerWakeNotice } from "@/components/ui/ServerWakeNotice";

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
  const { lines, remove, clear } = useCart();
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [checkedOut, setCheckedOut] = useState(false);

  useEffect(() => {
    let active = true;
    getProducts()
      .then((items) => {
        if (active) setProducts(items);
      })
      .catch((error) => {
        console.error("Failed to load cart products:", error);
        if (active) setLoadError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const cartProducts = useMemo(
    () =>
      lines
        .map((line) => ({
          ...line,
          product: products.find((product) => product.id === line.productId),
        }))
        .filter((line): line is typeof line & { product: Product } => Boolean(line.product)),
    [lines, products],
  );
  const total = cartProducts.reduce(
    (sum, line) => sum + priceOf(line.product).total * line.quantity,
    0,
  );

  if (loading) {
    return (
      <div className="space-y-2 py-16 text-center text-muted-foreground" aria-busy="true">
        <p>{t("cart.loading")}</p>
        <ServerWakeNotice />
      </div>
    );
  }
  if (loadError) {
    return (
      <p role="alert" className="py-16 text-center text-danger-text">
        {t("cart.loadError")}
      </p>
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

      {checkedOut ? (
        <section
          role="status"
          className="village-wall-card uneven-corners space-y-4 p-8 text-center"
        >
          <ShoppingCart className="mx-auto size-9 text-primary" aria-hidden="true" />
          <h2 className="font-heading text-2xl text-foreground">{t("cart.checkoutComplete")}</h2>
          <p className="text-muted-foreground">{t("cart.noPayment")}</p>
          <Link
            to="/shop"
            className="tap inline-flex rounded-md bg-primary px-4 py-2 font-semibold text-primary-foreground"
          >
            {t("cart.continueShopping")}
          </Link>
        </section>
      ) : cartProducts.length === 0 ? (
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
            {cartProducts.map(({ product, quantity }) => (
              <li
                key={product.id}
                className="village-wall-card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <h2 className="font-heading text-lg font-semibold text-foreground">
                    {product.title}
                  </h2>
                  <p className="text-sm text-muted-foreground">
                    {t("cart.quantity")}: {quantity}
                  </p>
                  <p className="font-semibold text-foreground">
                    {formatPrice(priceOf(product).total * quantity, i18n.language)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => remove(product.id)}
                  className="tap inline-flex items-center gap-2 self-start rounded-md border border-input px-3 py-2 text-sm text-foreground hover:bg-muted sm:self-center"
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                  {t("cart.remove")}
                </button>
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
            onClick={() => {
              clear();
              setCheckedOut(true);
            }}
            className="tap w-full rounded-md bg-primary px-5 py-3 font-semibold text-primary-foreground hover:bg-primary/90"
          >
            {t("cart.simulateCheckout")}
          </button>
        </section>
      )}
    </div>
  );
}
