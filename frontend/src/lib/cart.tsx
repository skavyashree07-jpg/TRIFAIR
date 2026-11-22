import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { CartContext, type CartLine } from "@/lib/cart-store";

const STORAGE_KEY = "trifair.demo-cart";

export function CartProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<CartLine[]>([]);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed: unknown = JSON.parse(saved);
        if (
          Array.isArray(parsed) &&
          parsed.every(
            (line) =>
              typeof line?.productId === "string" &&
              Number.isInteger(line.quantity) &&
              line.quantity > 0,
          )
        ) {
          setLines(parsed);
        }
      }
    } catch (error) {
      console.error("Could not restore the demo cart:", error);
    } finally {
      setHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(lines));
    } catch (error) {
      console.error("Could not save the demo cart:", error);
    }
  }, [hydrated, lines]);

  const add = useCallback((productId: string) => {
    setLines((current) => {
      const existing = current.find((line) => line.productId === productId);
      return existing
        ? current.map((line) =>
            line.productId === productId ? { ...line, quantity: line.quantity + 1 } : line,
          )
        : [...current, { productId, quantity: 1 }];
    });
  }, []);
  const remove = useCallback((productId: string) => {
    setLines((current) => current.filter((line) => line.productId !== productId));
  }, []);
  const clear = useCallback(() => setLines([]), []);
  const value = useMemo(
    () => ({
      lines,
      itemCount: lines.reduce((sum, line) => sum + line.quantity, 0),
      add,
      remove,
      clear,
    }),
    [lines, add, remove, clear],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}
