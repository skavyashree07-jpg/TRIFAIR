import { createFileRoute } from "@tanstack/react-router";

import { NgoPortalRoute } from "@/components/portal/NgoPortalPages";

export const Route = createFileRoute("/ngo/payouts")({
  head: () => ({ meta: [{ title: "NGO payouts | TRIFAIR" }] }),
  component: () => <NgoPortalRoute page="payouts" />,
});
