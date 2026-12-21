import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/admin")({
  beforeLoad: ({ location }) => {
    if (location.pathname.replace(/\/+$/, "") === "/admin") {
      throw redirect({ to: "/admin/dashboard" });
    }
  },
});