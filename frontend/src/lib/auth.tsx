import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { AuthSession } from "@/types";
import { clearAuthSession, getAuthSession, storeAuthSession } from "@/lib/auth-session";

interface AuthContextValue {
  session: AuthSession | null;
  isReady: boolean;
  isAuthenticated: boolean;
  setSession: (session: AuthSession) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSessionState] = useState<AuthSession | null>(null);
  const [isReady, setIsReady] = useState(false);

  const setSession = (session: AuthSession) => {
    storeAuthSession(session);
    setSessionState(session);
  };

  const logout = () => {
    clearAuthSession();
    setSessionState(null);
  };

  useEffect(() => {
    setSessionState(getAuthSession());
    setIsReady(true);
  }, []);

  useEffect(() => {
    if (!session) return;
    const remaining = session.expiresAt - Date.now();
    if (remaining <= 0) {
      logout();
      return;
    }
    const timer = window.setTimeout(logout, remaining);
    return () => window.clearTimeout(timer);
  }, [session]);

  useEffect(() => {
    const handleUnauthorized = () => {
      logout();
      if (
        typeof window !== "undefined" &&
        import.meta.env.MODE !== "test" &&
        window.location.pathname !== "/login"
      ) {
        window.location.replace("/login");
      }
    };
    window.addEventListener("trifair:unauthorized", handleUnauthorized);
    return () => window.removeEventListener("trifair:unauthorized", handleUnauthorized);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        session,
        isReady,
        isAuthenticated: session !== null,
        setSession,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth outside AuthProvider");
  return value;
}
