import { createFileRoute } from "@tanstack/react-router";
import LiveOperations from "@/operations/LiveOperations";

export const Route = createFileRoute("/admin-ai")({
  head: () => ({ meta: [{ title: "Admin AI Workspace | TRIFAIR" }] }),
  component: () => <LiveOperations initialPage="ai" allowedRole="admin" />,
});
