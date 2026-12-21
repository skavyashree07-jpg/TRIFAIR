import { createFileRoute } from "@tanstack/react-router";

import { NgoPortalRoute } from "@/components/portal/NgoPortalPages";

export const Route = createFileRoute("/ngo/orders")({
  head: () => ({ meta: [{ title: "NGO orders | TRIFAIR" }] }),
  component: () => <NgoPortalRoute page="orders" />,
});
