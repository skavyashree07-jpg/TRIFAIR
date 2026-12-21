import { createFileRoute } from "@tanstack/react-router";

import { AdminPortalRoute } from "@/components/portal/AdminPortalPages";

export const Route = createFileRoute("/admin/products")({
  head: () => ({ meta: [{ title: "Product verification | TRIFAIR" }] }),
  component: () => <AdminPortalRoute page="products" />,
});
