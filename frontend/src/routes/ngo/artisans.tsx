import { createFileRoute } from "@tanstack/react-router";

import { NgoPortalRoute } from "@/components/portal/NgoPortalPages";

export const Route = createFileRoute("/ngo/artisans")({
  head: () => ({ meta: [{ title: "Artisan management | TRIFAIR" }] }),
  component: () => <NgoPortalRoute page="artisans" />,
});
