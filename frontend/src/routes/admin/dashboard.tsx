import { createFileRoute } from "@tanstack/react-router";

import { AdminPortalRoute } from "@/components/portal/AdminPortalPages";

export { AdminDashboardContent } from "@/components/portal/AdminPortalPages";

export const Route = createFileRoute("/admin/dashboard")({
  head: () => ({ meta: [{ title: "Admin overview | TRIFAIR" }] }),
  component: AdminDashboardPage,
});

function AdminDashboardPage() {
  return <AdminPortalRoute page="overview" />;
}
