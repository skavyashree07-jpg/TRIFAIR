import { createFileRoute } from "@tanstack/react-router";

import { NgoPortalRoute } from "@/components/portal/NgoPortalPages";

export const Route = createFileRoute("/ngo/products")({
  head: () => ({ meta: [{ title: "Product management | TRIFAIR" }] }),
  component: () => <NgoPortalRoute page="products" />,
});
