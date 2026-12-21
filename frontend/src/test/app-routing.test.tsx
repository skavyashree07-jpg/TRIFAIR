import { QueryClient } from "@tanstack/react-query";
import { createRouter, rootRouteId } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";

import { routeTree } from "@/routeTree.gen";

// Match routes without running loaders or rendering: loaders may need a server or
// network the test run lacks, and jsdom never loads the stylesheets React waits on.
describe("App routing", () => {
  it("matches a page for / instead of falling back to not found", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });

    const matches = router.matchRoutes("/");

    expect(matches.at(-1)?.routeId).not.toBe(rootRouteId);
  });

  it("matches retained public and AI routes", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });
    for (const path of [
      "/heritage-guide",
      "/image-recognition",
    ]) {
      expect(router.matchRoutes(path).at(-1)?.routeId).not.toBe(rootRouteId);
    }
    for (const path of [
      "/artisan-ai",
      "/ngo-ai",
      "/admin-ai",
      "/voice-assistant",
    ]) {
      expect(router.matchRoutes(path).at(-1)?.routeId).toBe(rootRouteId);
    }
  });

  it("redirects /admin to the role-protected Admin dashboard", async () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });

    await router.navigate({ to: "/admin" });

    expect(router.state.location.pathname).toBe("/admin/dashboard");
  });

  it("matches public cart and saved routes", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });
    expect(router.matchRoutes("/cart").at(-1)?.routeId).not.toBe(rootRouteId);
    expect(router.matchRoutes("/saved").at(-1)?.routeId).not.toBe(rootRouteId);
  });

  it("matches the protected Artisan dashboard and public registration routes", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });
    expect(router.matchRoutes("/artisan/dashboard").at(-1)?.routeId).toBe("/artisan/dashboard");
    expect(router.matchRoutes("/artisan/register").at(-1)?.routeId).toBe("/artisan/register");
    expect(router.matchRoutes("/change-password").at(-1)?.routeId).toBe("/change-password");
  });

  it("matches the multi-page Admin and NGO portal routes", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });
    for (const path of [
      "/admin/dashboard",
      "/admin/artisans",
      "/admin/ngos",
      "/admin/products",
      "/admin/audit",
      "/ngo/dashboard",
      "/ngo/artisans",
      "/ngo/products",
      "/ngo/orders",
      "/ngo/payouts",
      "/ngo/design-vault",
    ]) {
      expect(router.matchRoutes(path).at(-1)?.routeId).toBe(path);
    }
  });

  it("extracts the signed QR token from the public verification route", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });
    const matches = router.matchRoutes("/verify/signed.token");
    expect(matches.at(-1)?.routeId).toBe("/verify/$token");
    expect(matches.at(-1)?.params).toMatchObject({ token: "signed.token" });
  });
});
