import type { AuthRole, AuthSession, LoginResponse } from "@/types";

const KEY = "trifair.auth.session";
// The JWT is kept in sessionStorage for this phase. It is intentionally not
// placed in localStorage, but sessionStorage remains readable by application
// JavaScript and therefore does not protect against XSS.

function isSupportedRole(role: unknown): role is AuthRole {
  return role === "admin" || role === "ngo" || role === "artisan";
}

export function getAuthSession(): AuthSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as Partial<AuthSession>;
    if (
      typeof session.accessToken !== "string" ||
      !isSupportedRole(session.role) ||
      (session.role === "artisan" && typeof session.artisanId !== "string") ||
      typeof session.expiresAt !== "number" ||
      session.expiresAt <= Date.now()
    ) {
      clearAuthSession();
      return null;
    }
    return {
      accessToken: session.accessToken,
      role: session.role,
      ngoId:
        typeof session.ngoId === "string" ? session.ngoId : null,
      artisanId:
        typeof session.artisanId === "string" ? session.artisanId : null,
      expiresAt: session.expiresAt,
      ...(session.mustChangePassword === true ? { mustChangePassword: true } : {}),
    };
  } catch {
    clearAuthSession();
    return null;
  }
}

export function createAuthSession(response: LoginResponse): AuthSession {
  if (!isSupportedRole(response.role)) {
    throw new Error("Unsupported role");
  }
  if (response.role === "artisan" && !response.artisan_id) {
    throw new Error("Artisan login response is missing its profile link");
  }
  const session: AuthSession = {
    accessToken: response.access_token,
    role: response.role,
    ngoId: response.ngo_id,
    artisanId: response.artisan_id ?? null,
    expiresAt: Date.now() + response.expires_in_hours * 60 * 60 * 1000,
    ...(response.must_change_password === true ? { mustChangePassword: true } : {}),
  };
  storeAuthSession(session);
  return session;
}

export function storeAuthSession(session: AuthSession) {
  if (typeof window !== "undefined") {
    window.sessionStorage.setItem(KEY, JSON.stringify(session));
  }
}

export function clearAuthSession() {
  if (typeof window !== "undefined") {
    window.sessionStorage.removeItem(KEY);
  }
}

export function getDashboardPath(
  role: AuthRole,
  mustChangePassword = false,
): "/admin/dashboard" | "/ngo/dashboard" | "/artisan/dashboard" | "/change-password" {
  if (mustChangePassword) return "/change-password";
  if (role === "admin") return "/admin/dashboard";
  return role === "ngo" ? "/ngo/dashboard" : "/artisan/dashboard";
}

export function isRoleAllowed(
  role: AuthRole | null,
  allowedRoles: readonly AuthRole[],
): boolean {
  return role !== null && allowedRoles.includes(role);
}

export function getDashboardLabel(
  role: AuthRole,
): "Admin Dashboard" | "NGO Dashboard" | "Artisan Dashboard" {
  if (role === "admin") return "Admin Dashboard";
  return role === "ngo" ? "NGO Dashboard" : "Artisan Dashboard";
}
