import { createFileRoute } from "@tanstack/react-router";

import { AdminPortalRoute } from "@/components/portal/AdminPortalPages";

export const Route = createFileRoute("/admin/artisans")({
  head: () => ({ meta: [{ title: "Artisan management | TRIFAIR" }] }),
  component: () => <AdminPortalRoute page="artisans" />,
});
