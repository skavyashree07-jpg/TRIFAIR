import { createFileRoute } from "@tanstack/react-router";

import { NgoPortalRoute } from "@/components/portal/NgoPortalPages";

export { NgoDashboardContent } from "@/components/portal/NgoPortalPages";

export const Route = createFileRoute("/ngo/dashboard")({
  head: () => ({ meta: [{ title: "NGO overview | TRIFAIR" }] }),
  component: NgoDashboardPage,
});

function NgoDashboardPage() {
  return <NgoPortalRoute page="overview" />;
}
