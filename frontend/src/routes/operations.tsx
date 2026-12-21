import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { useAuth } from "@/lib/auth";

export const Route = createFileRoute("/operations")({
  head: () => ({ meta: [{ title: "Workspace | TRIFAIR" }] }),
  component: OperationsRedirect,
});

function OperationsRedirect() {
  const { session, isReady } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!isReady) return;
    if (!session) {
      void navigate({ to: "/login", replace: true });
      return;
    }

    const destinations = {
      admin: "/admin/dashboard",
      ngo: "/ngo/dashboard",
      artisan: "/artisan/dashboard",
    } as const;
    void navigate({ to: destinations[session.role], replace: true });
  }, [isReady, navigate, session]);

  return (
    <p className="p-8 text-center text-muted-foreground" role="status">
      {isReady ? "Opening your workspace…" : "Checking your session…"}
    </p>
  );
}
