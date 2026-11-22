import { createContext, useContext } from "react";

export type CartLine = { productId: string; quantity: number };
export type CartContextValue = {
  lines: CartLine[];
  itemCount: number;
  add: (productId: string) => void;
  remove: (productId: string) => void;
  clear: () => void;
};

export const CartContext = createContext<CartContextValue | null>(null);

export function useCart() {
  const cart = useContext(CartContext);
  if (!cart) throw new Error("useCart must be used within CartProvider");
  return cart;
}
