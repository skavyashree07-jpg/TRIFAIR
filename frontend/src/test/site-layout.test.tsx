import { fireEvent, render, screen, within } from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { beforeEach, describe, expect, it } from "vitest";
import { SiteLayout } from "@/components/layout/SiteLayout";
import { AuthProvider } from "@/lib/auth";
import { DisplaySettingsProvider } from "@/lib/display-settings";

async function renderSiteLayout() {
  const rootRoute = createRootRoute({
    component: () => (
      <SiteLayout>
        <p>Page content</p>
      </SiteLayout>
    ),
  });
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();

  return render(
    <AuthProvider>
      <DisplaySettingsProvider>
        <RouterProvider router={router} />
      </DisplaySettingsProvider>
    </AuthProvider>,
  );
}

describe("SiteLayout navigation", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("keeps the six primary links together and offers one saved-items entry", async () => {
    await renderSiteLayout();

    const navigation = screen.getByRole("navigation", { name: "Main navigation" });
    expect(
      within(navigation)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Home", "Shop", "Verify", "About", "Workspace", "Help"]);

    const savedLinks = screen.getAllByRole("link", { name: /^Saved/ });
    expect(savedLinks).toHaveLength(1);
    expect(savedLinks[0]).toHaveAttribute("href", "/saved");
    expect(screen.queryByRole("link", { name: /wishlist/i })).not.toBeInTheDocument();
  });

  it("opens a compact menu with navigation and utility controls and closes on Escape", async () => {
    await renderSiteLayout();
    const menuButton = screen.getByRole("button", { name: "Menu" });

    fireEvent.click(menuButton);
    expect(menuButton).toHaveAttribute("aria-expanded", "true");
    const menu = document.getElementById("mobile-nav");
    if (!menu) throw new Error("Mobile navigation menu is missing");
    expect(menu).not.toHaveAttribute("hidden");
    expect(within(menu).getByRole("link", { name: "Saved" })).toHaveAttribute("href", "/saved");
    expect(within(menu).getByRole("link", { name: /Open demo cart/ })).toHaveAttribute(
      "href",
      "/cart",
    );

    fireEvent.keyDown(document, { key: "Escape" });
    expect(menuButton).toHaveAttribute("aria-expanded", "false");
    expect(menu).toHaveAttribute("hidden");
  });

  it("uses the signed-in role to link to its own dashboard", async () => {
    sessionStorage.setItem(
      "trifair.auth.session",
      JSON.stringify({
        accessToken: "test-token",
        role: "ngo",
        ngoId: "ngo-one",
        artisanId: null,
        expiresAt: Date.now() + 60_000,
      }),
    );
    await renderSiteLayout();

    expect(await screen.findByRole("link", { name: "NGO Dashboard" })).toHaveAttribute(
      "href",
      "/ngo/dashboard",
    );
  });
});
