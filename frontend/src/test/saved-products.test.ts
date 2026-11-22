import { beforeEach, describe, expect, it } from "vitest";
import { recordProductView, toggleSavedProduct } from "@/lib/saved-products";

describe("saved product storage", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("adds and removes wishlist product IDs", () => {
    toggleSavedProduct("p-101");
    expect(JSON.parse(window.localStorage.getItem("trifair.wishlist.v1") ?? "[]")).toEqual([
      "p-101",
    ]);

    toggleSavedProduct("p-101");
    expect(JSON.parse(window.localStorage.getItem("trifair.wishlist.v1") ?? "[]")).toEqual([]);
  });

  it("keeps the eight most recently viewed product IDs in newest-first order", () => {
    for (let id = 1; id <= 10; id += 1) recordProductView(`p-${id}`);
    recordProductView("p-8");

    expect(JSON.parse(window.localStorage.getItem("trifair.recent-products.v1") ?? "[]")).toEqual([
      "p-8",
      "p-10",
      "p-9",
      "p-7",
      "p-6",
      "p-5",
      "p-4",
      "p-3",
    ]);
  });
});
