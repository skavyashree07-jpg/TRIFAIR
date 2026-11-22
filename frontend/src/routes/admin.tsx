import { createFileRoute } from "@tanstack/react-router";
import LiveOperations from "../operations/LiveOperations";

export const Route = createFileRoute("/admin")({
  head: () => ({ meta: [{ title: "Admin console | TRIFAIR" }] }),
  component: AdminPage,
});

function AdminPage() {
  return (
    <div className="trifair-operations">
      <p className="mb-4 rounded-lg border border-amber-500/40 bg-amber-100 p-3 text-sm text-amber-950">
        Admin console. Sign in with the admin account to access administration tools. Other staff
        accounts only see their role-specific workspace.
      </p>
      <LiveOperations />
    </div>
  );
}
