import { createFileRoute } from "@tanstack/react-router";
import LiveOperations from "@/operations/LiveOperations";

export const Route = createFileRoute("/ngo-ai")({
  head: () => ({ meta: [{ title: "NGO Intelligence Assistant | TRIFAIR" }] }),
  component: () => <LiveOperations initialPage="ai" allowedRole="ngo" />,
});
