import { createFileRoute } from "@tanstack/react-router";
import LiveOperations from "../operations/LiveOperations";

export const Route = createFileRoute("/operations")({
  head: () => ({ meta: [{ title: "Operations | TRIFAIR" }] }),
  component: OperationsPage,
});

function OperationsPage() {
  return (
    <div className="trifair-operations">
      <p className="mb-4 rounded-lg border border-amber-500/40 bg-amber-100 p-3 text-sm text-amber-950">
        Sample data and demo only. No real payments. Independent student project. Staff actions
        require an authenticated account.
      </p>
      <LiveOperations />
    </div>
  );
}
