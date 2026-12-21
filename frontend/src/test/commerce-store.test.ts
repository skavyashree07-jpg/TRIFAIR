import { beforeEach, describe, expect, it } from "vitest";
import {
  addToCart,
  getCart,
  getSavedProductIds,
  removeFromCart,
  toggleSavedProduct,
  updateCartQuantity,
} from "@/lib/commerce-store";

describe("commerce store", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("adds, merges and updates persisted cart items", () => {
    addToCart("p-101", 1);
    addToCart("p-101", 2);
    addToCart("p-102", 3);
    expect(getCart()).toEqual([
      { productId: "p-101", quantity: 3 },
      { productId: "p-102", quantity: 3 },
    ]);

    updateCartQuantity("p-101", 5);
    expect(getCart().find((item) => item.productId === "p-101")?.quantity).toBe(5);

    removeFromCart("p-102");
    expect(getCart()).toEqual([{ productId: "p-101", quantity: 5 }]);
  });

  it("persists and toggles saved product IDs", () => {
    toggleSavedProduct("p-101");
    expect(getSavedProductIds()).toEqual(["p-101"]);
    toggleSavedProduct("p-101");
    expect(getSavedProductIds()).toEqual([]);
  });
});
