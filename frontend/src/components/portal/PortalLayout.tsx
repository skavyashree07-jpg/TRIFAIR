import { useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, LogOut, Menu, X } from "lucide-react";

import { Logo } from "@/components/art/Logo";
import { TriangleMotifBand } from "@/components/art/TriangleMotifBand";
import { DisplayMenu, LanguageSwitcher } from "@/components/layout/SiteLayout";
import { useAuth } from "@/lib/auth";
import "./portal.css";

type PortalRole = "admin" | "ngo";
type PortalPath =
  | "/admin/dashboard"
  | "/admin/artisans"
  | "/admin/ngos"
  | "/admin/products"
  | "/admin/audit"
  | "/admin/studio"
  | "/admin-ai"
  | "/ngo/dashboard"
  | "/ngo/artisans"
  | "/ngo/products"
  | "/ngo/orders"
  | "/ngo/payouts"
  | "/ngo/design-vault"
  | "/ngo/studio"
  | "/ngo-ai";

interface PortalNavItem {
  label: string;
  to: PortalPath;
}

const navigation: Record<PortalRole, PortalNavItem[]> = {
  admin: [
    { label: "Overview", to: "/admin/dashboard" },
    { label: "Artisan management", to: "/admin/artisans" },
    { label: "NGO management", to: "/admin/ngos" },
    { label: "Product verification", to: "/admin/products" },
    { label: "Audit & security", to: "/admin/audit" },
    { label: "Data management", to: "/admin/studio" },
    { label: "AI workspace", to: "/admin-ai" },
  ],
  ngo: [
    { label: "Overview", to: "/ngo/dashboard" },
    { label: "Artisan management", to: "/ngo/artisans" },
    { label: "Product management", to: "/ngo/products" },
    { label: "Orders", to: "/ngo/orders" },
    { label: "Payouts", to: "/ngo/payouts" },
    { label: "Design Vault", to: "/ngo/design-vault" },
    { label: "Data management", to: "/ngo/studio" },
    { label: "AI workspace", to: "/ngo-ai" },
  ],
};

export function PortalLayout({
  role,
  activePath,
  children,
}: {
  role: PortalRole;
  activePath: PortalPath;
  children: ReactNode;
}) {
  const [navigationOpen, setNavigationOpen] = useState(false);
  const { logout } = useAuth();
  const label = role === "admin" ? "Admin portal" : "NGO portal";

  return (
    <div className="portal-shell" data-navigation-open={navigationOpen}>
      {navigationOpen && (
        <button
          aria-label="Close navigation"
          className="portal-backdrop"
          onClick={() => setNavigationOpen(false)}
          type="button"
        />
      )}
      <aside className="portal-sidebar" aria-label={`${label} navigation`}>
        <Link
          className="portal-brand"
          to={role === "admin" ? "/admin/dashboard" : "/ngo/dashboard"}
          onClick={() => setNavigationOpen(false)}
        >
          <Logo className="portal-logo" />
          <span>
            <strong>TRIFAIR</strong>
            <small>{label}</small>
          </span>
        </Link>
        <p className="portal-nav-title">Workspace</p>
        <nav className="portal-nav">
          {navigation[role].map((item) => (
            <Link
              aria-current={item.to === activePath ? "page" : undefined}
              className="portal-nav-link"
              key={item.to}
              onClick={() => setNavigationOpen(false)}
              to={item.to}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="portal-sidebar-footer">
          <Link className="portal-nav-link" to="/" onClick={() => setNavigationOpen(false)}>
            <ArrowLeft aria-hidden size={18} />
            Return to TRIFAIR
          </Link>
          <button className="portal-nav-link" onClick={logout} type="button">
            <LogOut aria-hidden size={18} />
            Sign out
          </button>
        </div>
      </aside>

      <div className="portal-main-column">
        <header className="portal-topbar">
          <button
            aria-expanded={navigationOpen}
            aria-label={navigationOpen ? "Close navigation" : "Open navigation"}
            className="portal-menu-button"
            onClick={() => setNavigationOpen((open) => !open)}
            type="button"
          >
            {navigationOpen ? <X aria-hidden size={20} /> : <Menu aria-hidden size={20} />}
          </button>
          <p>
            <span>TRIFAIR</span>
            <span aria-hidden="true">/</span>
            <span>{label}</span>
            <span aria-hidden="true">/</span>
            <strong>{navigation[role].find((item) => item.to === activePath)?.label}</strong>
          </p>
          <div className="portal-topbar-controls">
            <LanguageSwitcher />
            <DisplayMenu />
          </div>
        </header>
        <TriangleMotifBand className="portal-motif" height={10} variant="alternating" />
        <div className="portal-main">{children}</div>
      </div>
    </div>
  );
}

export function PortalPageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="heading portal-page-heading">
      <div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action}
    </div>
  );
}

export function PortalFeedback({
  loading,
  error,
  onRetry,
}: {
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  return (
    <>
      {loading && (
        <p className="notice" role="status">
          Loading portal data…
        </p>
      )}
      {error && (
        <div className="notice portal-error" role="alert">
          <span>{error}</span>
          <button className="btn" disabled={loading} onClick={onRetry} type="button">
            Retry
          </button>
        </div>
      )}
    </>
  );
}

export function PortalStats({
  items,
}: {
  items: Array<{ label: string; value: string | number; detail?: string }>;
}) {
  return (
    <div className="stats portal-stats">
      {items.map((item) => (
        <article key={item.label}>
          <small>{item.label}</small>
          <strong>{item.value}</strong>
          {item.detail && <span>{item.detail}</span>}
        </article>
      ))}
    </div>
  );
}
