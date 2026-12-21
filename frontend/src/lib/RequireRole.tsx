import { useEffect, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";

import { getDashboardPath, isRoleAllowed } from "@/lib/auth-session";
import { useAuth } from "@/lib/auth";
import type { AuthRole } from "@/types";

export function RequireRole({
  allowedRoles,
  children,
}: {
  allowedRoles: readonly AuthRole[];
  children: ReactNode;
}) {
  const { session, isReady } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!isReady) return;
    if (!session) {
      void navigate({ to: "/login" });
      return;
    }
    if (session.mustChangePassword) {
      void navigate({ to: "/change-password" });
      return;
    }
    if (!isRoleAllowed(session.role, allowedRoles)) {
      void navigate({ to: getDashboardPath(session.role) });
    }
  }, [allowedRoles, isReady, navigate, session]);

  if (!isReady) return null;
  if (!session) return null;
  if (session.mustChangePassword) return null;
  if (!isRoleAllowed(session.role, allowedRoles)) return null;
  return <>{children}</>;
}
