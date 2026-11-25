import { createFileRoute } from "@tanstack/react-router";
import LiveOperations from "@/operations/LiveOperations";

export const Route = createFileRoute("/artisan-ai")({
  head: () => ({ meta: [{ title: "Artisan AI Companion | TRIFAIR" }] }),
  component: () => <LiveOperations initialPage="ai" allowedRole="artisan" />,
});
