import { createFileRoute } from "@tanstack/react-router";
import { Link } from "@tanstack/react-router";
import OperationsApp from "../operations/OperationsApp";
import { useAuth } from "@/lib/auth";

export const Route = createFileRoute("/operations")({
  head: () => ({ meta: [{ title: "Operations | TRIFAIR" }] }),
  component: OperationsPage,
});

function OperationsPage() {
  const { session } = useAuth();
  if (!session) {
    return (
      <div className="mx-auto max-w-xl village-wall-card uneven-corners p-8 space-y-4 text-center">
        <h1 className="font-heading text-3xl text-foreground">Sign in required</h1>
        <p className="text-muted-foreground">
          NGO and Admin users must sign in before accessing operations.
        </p>
        <Link
          to="/login"
          className="tap inline-flex items-center justify-center rounded-lg bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground"
        >
          Sign in
        </Link>
      </div>
    );
  }
  if (session.role !== "admin" && session.role !== "ngo") {
    return (
      <div className="mx-auto max-w-xl village-wall-card uneven-corners p-8 text-center">
        <h1 className="font-heading text-3xl text-foreground">Unsupported account role</h1>
      </div>
    );
  }

  return (
    <div className="trifair-operations">
      <p className="mb-4 rounded-lg border border-amber-500/40 bg-amber-100 p-3 text-sm text-amber-950">
        Sample data and demo only. No real payments. Independent student project. Operations screens are currently a local demo; use the authenticated API for persisted operations.
      </p>
      <OperationsApp role={session.role} />
    </div>
  );
}
