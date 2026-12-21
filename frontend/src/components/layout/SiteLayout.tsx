import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import {
  Download,
  Heart,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  Settings2,
  ShoppingCart,
  X,
} from "lucide-react";
import { setLanguage, syncClientLanguage, type Lang } from "@/i18n";
import { useDisplaySettings, type DisplaySettings } from "@/lib/display-settings";
import { useAuth } from "@/lib/auth";
import { getDashboardLabel, getDashboardPath } from "@/lib/auth-session";
import { Logo } from "@/components/art/Logo";
import { cartProductCount, useCart, useSavedProducts } from "@/lib/commerce-store";

const NAV = [
  { to: "/", key: "nav.home" },
  { to: "/shop", key: "nav.shop" },
  { to: "/verify", key: "nav.verify" },
  { to: "/about", key: "nav.about" },
  { to: "/operations", key: "nav.workspace" },
  { to: "/help", key: "nav.help" },
] as const;

const btn =
  "tap inline-flex h-11 items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium transition-[color,background-color,border-color,transform] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";
const actionLink =
  "tap inline-flex h-11 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-border bg-card/60 px-3 text-sm font-medium text-foreground transition-[color,background-color,border-color,transform] hover:border-primary/40 hover:bg-secondary active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";

type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};

export function LanguageSwitcher() {
  const { t, i18n } = useTranslation();
  return (
    <div
      role="group"
      aria-label={t("lang.label")}
      className="flex h-11 overflow-hidden rounded-lg border border-input bg-card/60"
    >
      {(["en", "hi"] as Lang[]).map((l) => (
        <button
          key={l}
          type="button"
          lang={l}
          aria-pressed={i18n.language === l}
          onClick={() => setLanguage(l)}
          className={`${btn} rounded-none px-2.5 ${i18n.language === l ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-muted"}`}
        >
          {t(`lang.${l}`)}
        </button>
      ))}
    </div>
  );
}

function Choice<K extends keyof DisplaySettings>({
  label,
  field,
  options,
}: {
  label: string;
  field: K;
  options: { value: DisplaySettings[K]; label: string }[];
}) {
  const { settings, update } = useDisplaySettings();
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-semibold">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button
            key={String(o.value)}
            type="button"
            aria-pressed={settings[field] === o.value}
            onClick={() => update({ [field]: o.value } as Partial<DisplaySettings>)}
            className={`${btn} border border-input ${settings[field] === o.value ? "bg-primary text-primary-foreground" : "bg-card text-card-foreground hover:bg-muted"}`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function DisplayMenu() {
  const { t } = useTranslation();
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    const onClick = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={t("settings.open")}
        onClick={() => setOpen((o) => !o)}
        className={`${btn} border border-border bg-card/60 hover:bg-secondary`}
      >
        <Settings2 aria-hidden className="size-5" />
      </button>
      {open && (
        <div
          id={menuId}
          role="dialog"
          aria-label={t("settings.open")}
          className="absolute right-0 z-50 mt-2 w-72 space-y-4 rounded-lg border border-border bg-popover p-4 text-popover-foreground shadow-lg"
        >
          <Choice
            label={t("settings.theme")}
            field="theme"
            options={[
              { value: "mahua", label: t("settings.mahua") },
              { value: "forest", label: t("settings.forest") },
            ]}
          />
          <Choice
            label={t("settings.mode")}
            field="mode"
            options={[
              { value: "light", label: t("settings.light") },
              { value: "dark", label: t("settings.dark") },
            ]}
          />
          <Choice
            label={t("settings.textSize")}
            field="text"
            options={[
              { value: "normal", label: t("settings.normal") },
              { value: "large", label: t("settings.large") },
              { value: "xl", label: t("settings.xl") },
            ]}
          />
          <Choice
            label={t("settings.contrast")}
            field="contrast"
            options={[
              { value: false, label: t("settings.normal") },
              { value: true, label: t("settings.contrast") },
            ]}
          />
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              trigger.current?.focus();
            }}
            className={`${btn} w-full bg-secondary text-secondary-foreground`}
          >
            {t("settings.close")}
          </button>
        </div>
      )}
    </div>
  );
}

export function SiteLayout({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const isManagementPortal = pathname.startsWith("/admin/") || pathname.startsWith("/ngo/");
  const { t } = useTranslation();
  const { session, logout } = useAuth();
  const cart = useCart();
  const saved = useSavedProducts();
  const cartCount = cartProductCount(cart);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const previousPath = useRef(pathname);
  const [installPrompt, setInstallPrompt] = useState<InstallPrompt | null>(null);
  const [showInstallOption, setShowInstallOption] = useState(false);
  const [installHelp, setInstallHelp] = useState(false);
  useEffect(() => {
    syncClientLanguage();
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js").catch((error: unknown) => {
        console.error("Could not register the offline app worker:", error);
      });
    }
    const onInstall = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPrompt);
      setShowInstallOption(true);
    };
    window.addEventListener("beforeinstallprompt", onInstall);
    const isIosDevice = /iPhone|iPad|iPod/i.test(navigator.userAgent);
    if (isIosDevice && !window.matchMedia("(display-mode: standalone)").matches) {
      setShowInstallOption(true);
    }
    return () => window.removeEventListener("beforeinstallprompt", onInstall);
  }, []);

  useEffect(() => {
    if (previousPath.current !== pathname) {
      previousPath.current = pathname;
      setMenuOpen(false);
    }
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
        menuButton.current?.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);

  async function installApp() {
    if (!installPrompt) {
      setInstallHelp((visible) => !visible);
      return;
    }
    try {
      await installPrompt.prompt();
      await installPrompt.userChoice;
      setInstallPrompt(null);
    } catch (error) {
      console.error("Could not start the app installation prompt:", error);
      setInstallHelp(true);
    }
  }

  const navLinks = (onClick?: () => void, mobile = false) =>
    NAV.map((item) => (
      <Link
        key={item.to}
        to={item.to}
        onClick={onClick}
        activeOptions={{ exact: item.to === "/" }}
        className={`tap inline-flex h-11 items-center rounded-lg px-3 font-medium text-foreground transition-[color,background-color,transform] hover:bg-secondary active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 data-[status=active]:bg-secondary data-[status=active]:text-secondary-foreground ${
          mobile ? "w-full justify-start" : "whitespace-nowrap"
        }`}
      >
        {t(item.key)}
      </Link>
    ));

  const commerceLinks = (onClick?: () => void) => (
    <>
      <Link
        to="/saved"
        onClick={onClick}
        className={actionLink}
        aria-label={`${t("nav.saved")}${saved.length ? ` (${saved.length})` : ""}`}
        title={t("nav.saved")}
      >
        <Heart aria-hidden className="size-4 shrink-0" />
        <span>{t("nav.saved")}</span>
        {saved.length > 0 && (
          <span className="rounded-full bg-secondary px-1.5 text-xs tabular-nums text-secondary-foreground">
            {saved.length}
          </span>
        )}
      </Link>
      <Link
        to="/cart"
        onClick={onClick}
        className={actionLink}
        aria-label={t("cart.open", { count: cartCount })}
        title={t("nav.cart")}
      >
        <ShoppingCart aria-hidden className="size-4 shrink-0" />
        <span>{t("nav.cart")}</span>
        {cartCount > 0 && (
          <span className="rounded-full bg-secondary px-1.5 text-xs tabular-nums text-secondary-foreground">
            {cartCount}
          </span>
        )}
      </Link>
    </>
  );

  const dashboardLink = (onClick?: () => void) =>
    session ? (
      <Link
        to={getDashboardPath(session.role)}
        onClick={onClick}
        className={`${actionLink} border-primary/20 bg-secondary/60 text-secondary-foreground`}
      >
        <LayoutDashboard aria-hidden className="size-4 shrink-0" />
        <span>{getDashboardLabel(session.role)}</span>
      </Link>
    ) : null;

  const installAction = (mobile = false) =>
    showInstallOption ? (
      <button
        type="button"
        onClick={() => void installApp()}
        aria-label={t("pwa.install")}
        title={t("pwa.install")}
        className={actionLink}
      >
        <Download aria-hidden className="size-4 shrink-0" />
        <span className={mobile ? "" : "hidden 2xl:inline"}>{t("pwa.install")}</span>
      </button>
    ) : null;

  const accountAction = (onClick?: () => void, mobile = false) =>
    session ? (
      <button
        type="button"
        onClick={() => {
          onClick?.();
          logout();
        }}
        className={actionLink}
        aria-label="Sign out"
        title="Sign out"
      >
        <LogOut aria-hidden className="size-4 shrink-0" />
        <span className={mobile ? "" : "hidden 2xl:inline"}>Sign out</span>
      </button>
    ) : (
      <Link
        to="/login"
        onClick={onClick}
        className={actionLink}
        aria-label="Sign in"
        title="Sign in"
      >
        <LogIn aria-hidden className="size-4 shrink-0" />
        <span className={mobile ? "" : "hidden 2xl:inline"}>Sign in</span>
      </Link>
    );

  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-[60] focus:rounded-md focus:bg-primary focus:px-4 focus:py-3 focus:text-primary-foreground"
      >
        {t("skip")}
      </a>
      <div
        role="note"
        className="bg-banner px-4 py-2 text-center text-sm font-medium text-banner-foreground"
      >
        {t("banner")}
      </div>
      {!isManagementPortal && (
        <header className="site-header sticky top-0 z-40 border-b border-border bg-background/95 shadow-sm backdrop-blur">
          <div className="mx-auto flex min-h-[76px] max-w-screen-2xl items-center gap-3 px-4 py-3 xl:gap-4 xl:px-6 2xl:px-8">
            <Link
              to="/"
              className="tap flex shrink-0 items-center gap-2 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              aria-label={t("brand.name")}
            >
              <Logo className="size-9" />
              <span className="font-heading text-[1.35rem] font-semibold tracking-tight text-foreground">
                {t("brand.name")}
              </span>
            </Link>
            <nav aria-label={t("nav.label")} className="ml-2 hidden items-center gap-0.5 xl:flex">
              {navLinks()}
            </nav>
            <div className="ml-auto hidden shrink-0 items-center gap-1 xl:flex 2xl:gap-1.5">
              {commerceLinks()}
              {dashboardLink()}
              {installAction()}
              <LanguageSwitcher />
              <DisplayMenu />
              {accountAction()}
            </div>
            <div className="ml-auto xl:hidden">
              <button
                ref={menuButton}
                type="button"
                className={`${btn} border border-border bg-card/60 hover:bg-secondary`}
                aria-expanded={menuOpen}
                aria-controls="mobile-nav"
                aria-label={menuOpen ? t("nav.closeMenu") : t("nav.menu")}
                onClick={() => setMenuOpen((o) => !o)}
              >
                {menuOpen ? (
                  <X aria-hidden className="size-5" />
                ) : (
                  <Menu aria-hidden className="size-5" />
                )}
              </button>
            </div>
          </div>
          <div
            id="mobile-nav"
            hidden={!menuOpen}
            className="border-t border-border bg-background px-4 pb-4 pt-3 xl:hidden"
          >
            <nav aria-label={t("nav.label")} className="grid grid-cols-2 gap-1 sm:grid-cols-3">
              {navLinks(() => setMenuOpen(false), true)}
            </nav>
            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
              {commerceLinks(() => setMenuOpen(false))}
              {dashboardLink(() => setMenuOpen(false))}
              {installAction(true)}
              <LanguageSwitcher />
              <DisplayMenu />
              {accountAction(() => setMenuOpen(false), true)}
            </div>
          </div>
          {installHelp && (
            <p
              role="status"
              className="mx-auto max-w-screen-2xl px-4 pb-3 text-sm text-muted-foreground"
            >
              {t("pwa.installHelp")}
            </p>
          )}
          <div className="motif-band" aria-hidden />
        </header>
      )}
      {isManagementPortal ? (
        <div id="main" tabIndex={-1} className="flex-1 focus:outline-none">
          {children}
        </div>
      ) : (
        <main
          id="main"
          tabIndex={-1}
          className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 focus:outline-none"
        >
          {children}
        </main>
      )}
      {!isManagementPortal && (
        <footer className="border-t border-border bg-muted">
          <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 md:flex-row md:items-center md:justify-between">
            <p className="text-sm text-muted-foreground">{t("footer.note")}</p>
            <nav aria-label={t("footer.links")} className="flex flex-wrap gap-1">
              {(
                [
                  "culture",
                  "artisans",
                  "fair-price",
                  "stories",
                  "about",
                  "methodology",
                  "sources",
                  "consent",
                  "privacy",
                  "help",
                  "report",
                  "image-recognition",
                ] as const
              ).map((k) => (
                <Link
                  key={k}
                  to={`/${k}` as never}
                  className="tap inline-flex items-center rounded-md px-3 text-sm text-foreground underline-offset-4 hover:underline"
                >
                  {k === "culture"
                    ? t("nav.culture")
                    : k === "artisans"
                      ? t("nav.artisans")
                      : k === "fair-price"
                        ? t("nav.fairPrice")
                        : k === "stories"
                          ? t("nav.stories")
                          : k === "image-recognition"
                            ? "Image recognition"
                            : t(`footer.${k}`)}
                </Link>
              ))}
            </nav>
          </div>
        </footer>
      )}
    </div>
  );
}
