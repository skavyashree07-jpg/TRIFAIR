import { createFileRoute } from "@tanstack/react-router";
import LiveOperations from "@/operations/LiveOperations";
import { RequireRole } from "@/lib/RequireRole";

export const Route = createFileRoute("/ngo-ai")({
  head: () => ({ meta: [{ title: "NGO Intelligence Assistant | TRIFAIR" }] }),
  component: () => (
    <RequireRole allowedRoles={["ngo"]}>
      <LiveOperations initialPage="ai" allowedRole="ngo" />
    </RequireRole>
  ),
});
