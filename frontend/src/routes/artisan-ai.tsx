import { createFileRoute } from "@tanstack/react-router";
import LiveOperations from "@/operations/LiveOperations";
import { RequireRole } from "@/lib/RequireRole";

export const Route = createFileRoute("/artisan-ai")({
  head: () => ({ meta: [{ title: "Artisan AI Companion | TRIFAIR" }] }),
  component: () => (
    <RequireRole allowedRoles={["artisan"]}>
      <LiveOperations initialPage="ai" allowedRole="artisan" />
    </RequireRole>
  ),
});
