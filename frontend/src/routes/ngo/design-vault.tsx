import { createFileRoute } from "@tanstack/react-router";

import { NgoPortalRoute } from "@/components/portal/NgoPortalPages";

export const Route = createFileRoute("/ngo/design-vault")({
  head: () => ({ meta: [{ title: "Design Vault | TRIFAIR" }] }),
  component: () => <NgoPortalRoute page="vault" />,
});
