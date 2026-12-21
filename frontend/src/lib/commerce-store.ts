import { useEffect, useState } from "react";
import type { Product } from "@/types";

const CART_KEY = "trifair.cart.v1";
const SAVED_KEY = "trifair.saved.v1";

export interface CartItem {
  productId: string;
  quantity: number;
}

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(key, JSON.stringify(value));
}

export function getCart(): CartItem[] {
  const value = readJson<unknown>(CART_KEY, []);
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is CartItem =>
      typeof item === "object" &&
      item !== null &&
      typeof (item as CartItem).productId === "string" &&
      Number.isInteger((item as CartItem).quantity) &&
      (item as CartItem).quantity > 0,
  );
}

export function getSavedProductIds(): string[] {
  const value = readJson<unknown>(SAVED_KEY, []);
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

export function setCart(items: CartItem[]) {
  writeJson(CART_KEY, items);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("trifair:cart"));
  }
}

export function setSavedProductIds(ids: string[]) {
  writeJson(SAVED_KEY, ids);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("trifair:saved"));
  }
}

export function addToCart(productId: string, quantity = 1) {
  const cart = getCart();
  const existing = cart.find((item) => item.productId === productId);
  setCart(
    existing
      ? cart.map((item) =>
          item.productId === productId
            ? { ...item, quantity: Math.min(100, item.quantity + quantity) }
            : item,
        )
      : [...cart, { productId, quantity: Math.min(100, quantity) }],
  );
}

export function updateCartQuantity(productId: string, quantity: number) {
  if (quantity < 1) {
    setCart(getCart().filter((item) => item.productId !== productId));
    return;
  }
  setCart(
    getCart().map((item) =>
      item.productId === productId
        ? { ...item, quantity: Math.min(100, quantity) }
        : item,
    ),
  );
}

export function removeFromCart(productId: string) {
  setCart(getCart().filter((item) => item.productId !== productId));
}

export function toggleSavedProduct(productId: string) {
  const saved = getSavedProductIds();
  setSavedProductIds(
    saved.includes(productId)
      ? saved.filter((id) => id !== productId)
      : [...saved, productId],
  );
}

export function useCart() {
  const [cart, setCartState] = useState<CartItem[]>(() => getCart());

  useEffect(() => {
    const refresh = () => setCartState(getCart());
    window.addEventListener("trifair:cart", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("trifair:cart", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  return cart;
}

export function useSavedProducts() {
  const [saved, setSavedState] = useState<string[]>(() =>
    getSavedProductIds(),
  );

  useEffect(() => {
    const refresh = () => setSavedState(getSavedProductIds());
    window.addEventListener("trifair:saved", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("trifair:saved", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  return saved;
}

export function cartProductCount(cart: CartItem[]) {
  return cart.reduce((total, item) => total + item.quantity, 0);
}

export function uniqueVerifiedCartProducts(
  cart: CartItem[],
  products: Product[],
) {
  return cart
    .map((item) => ({
      item,
      product: products.find((product) => product.id === item.productId),
    }))
    .filter(
      (
        entry,
      ): entry is {
        item: CartItem;
        product: Product;
      } => entry.product !== undefined && entry.product.status === "VERIFIED",
    );
}
