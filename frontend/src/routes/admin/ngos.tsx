import { createFileRoute } from "@tanstack/react-router";

import { AdminPortalRoute } from "@/components/portal/AdminPortalPages";

export const Route = createFileRoute("/admin/ngos")({
  head: () => ({ meta: [{ title: "NGO management | TRIFAIR" }] }),
  component: () => <AdminPortalRoute page="ngos" />,
});
