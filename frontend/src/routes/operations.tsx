import { createFileRoute, Link } from "@tanstack/react-router";
import OperationsApp from "../operations/OperationsApp";
import LiveOperations from "../operations/LiveOperations";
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
          Artisan, NGO and Admin users must sign in before accessing operations.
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
  if (session.role === "artisan") {
    return (
      <div className="trifair-operations">
        <LiveOperations allowedRole="artisan" />
      </div>
    );
  }

  return (
    <div className="trifair-operations space-y-8">
      <OperationsApp role={session.role} />
      <details className="village-wall-card uneven-corners p-5">
        <summary className="cursor-pointer font-heading text-xl text-foreground">
          Detailed Operations Workspace
        </summary>
        <div className="mt-5">
          <LiveOperations allowedRole={session.role} />
        </div>
      </details>
    </div>
  );
}
