import { createFileRoute } from "@tanstack/react-router";

import { AdminPortalRoute } from "@/components/portal/AdminPortalPages";

export const Route = createFileRoute("/admin/audit")({
  head: () => ({ meta: [{ title: "Audit and security | TRIFAIR" }] }),
  component: () => <AdminPortalRoute page="audit" />,
});
