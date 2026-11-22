import { createFileRoute } from "@tanstack/react-router";
import { WishlistPageContent } from "@/components/shop/ProductShelf";

export const Route = createFileRoute("/wishlist")({
  head: () => ({
    meta: [
      { title: "Saved crafts | TRIFAIR" },
      { name: "description", content: "Your locally saved TRIFAIR craft items." },
    ],
  }),
  component: WishlistPageContent,
});
