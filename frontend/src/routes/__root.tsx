import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import appCss from "../styles.css?url";
import "../i18n";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { DisplaySettingsProvider } from "../lib/display-settings";
import { AuthProvider } from "../lib/auth";
import { SiteLayout } from "../components/layout/SiteLayout";

function NotFoundComponent() {
  const { t } = useTranslation();
  return (
    <section className="max-w-md space-y-4">
      <p className="font-heading text-7xl text-foreground" aria-hidden>
        404
      </p>
      <h1 className="text-3xl text-foreground">{t("pages.notFound.title")}</h1>
      <p className="text-foreground">{t("pages.notFound.body")}</p>
      <Link
        to="/"
        className="tap inline-flex items-center rounded-md bg-primary px-5 font-medium text-primary-foreground"
      >
        {t("pages.notFound.home")}
      </Link>
    </section>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const { t } = useTranslation();
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl text-foreground">{t("pages.error.title")}</h1>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="tap inline-flex items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
          >
            {t("pages.error.retry")}
          </button>
          <a
            href="/"
            className="tap inline-flex items-center justify-center rounded-md border border-input px-4 text-sm font-medium text-foreground"
          >
            {t("pages.error.home")}
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "TRIFAIR" },
      {
        name: "description",
        content: "Culture-first platform for tribal crafts. Student demo with sample data.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Mukta:wght@400;500;600;700&family=Yatra+One&display=swap",
      },
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: "/favicon.ico", type: "image/x-icon" },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "icon", href: "/trifair-icon.svg", type: "image/svg+xml" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation();
  return (
    <html
      lang={i18n.resolvedLanguage ?? "en"}
      data-theme="mahua"
      data-text="normal"
      suppressHydrationWarning
    >
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <DisplaySettingsProvider>
          <SiteLayout>
            <Outlet />
          </SiteLayout>
        </DisplaySettingsProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
