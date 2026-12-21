import { createFileRoute } from "@tanstack/react-router";
import LiveOperations from "@/operations/LiveOperations";
import { RequireRole } from "@/lib/RequireRole";

export const Route = createFileRoute("/admin-ai")({
  head: () => ({ meta: [{ title: "Admin AI Workspace | TRIFAIR" }] }),
  component: () => (
    <RequireRole allowedRoles={["admin"]}>
      <LiveOperations initialPage="ai" allowedRole="admin" />
    </RequireRole>
  ),
});
