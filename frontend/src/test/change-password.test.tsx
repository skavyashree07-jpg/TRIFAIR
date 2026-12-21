import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  changeOwnPassword: vi.fn(),
}));
const navigateMock = vi.hoisted(() => vi.fn());

vi.mock("@/api", () => api);
vi.mock("@tanstack/react-router", async () => {
  const actual =
    await vi.importActual<typeof import("@tanstack/react-router")>("@tanstack/react-router");
  return {
    ...actual,
    useNavigate: () => navigateMock,
  };
});

import { AuthProvider } from "@/lib/auth";
import { createAuthSession, getAuthSession } from "@/lib/auth-session";
import { ChangePasswordPage } from "@/routes/change-password";

beforeEach(() => {
  window.sessionStorage.clear();
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("temporary password change", () => {
  it("validates confirmation, displays API errors, and clears the forced-change state on success", async () => {
    createAuthSession({
      access_token: "temporary-ngo-token",
      token_type: "bearer",
      role: "ngo",
      ngo_id: "ngo_s1",
      expires_in_hours: 8,
      must_change_password: true,
    });
    api.changeOwnPassword
      .mockRejectedValueOnce(new Error("Current password is incorrect."))
      .mockResolvedValueOnce({ changed: true });

    render(
      <AuthProvider>
        <ChangePasswordPage />
      </AuthProvider>,
    );

    fireEvent.change(screen.getByLabelText("Temporary password"), {
      target: { value: "OneTime-NGO-Password-2026" },
    });
    fireEvent.change(screen.getByLabelText("New password"), {
      target: { value: "Changed-NGO-Password-2026" },
    });
    fireEvent.change(screen.getByLabelText("Confirm new password"), {
      target: { value: "Different-New-Password-2026" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Change password" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("The new passwords do not match.");
    expect(api.changeOwnPassword).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Confirm new password"), {
      target: { value: "Changed-NGO-Password-2026" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Change password" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Current password is incorrect.");
    expect(api.changeOwnPassword).toHaveBeenLastCalledWith({
      current_password: "OneTime-NGO-Password-2026",
      new_password: "Changed-NGO-Password-2026",
    });

    fireEvent.click(screen.getByRole("button", { name: "Change password" }));
    await waitFor(() => {
      expect(navigateMock).toHaveBeenCalledWith({ to: "/ngo/dashboard" });
    });
    expect(api.changeOwnPassword).toHaveBeenCalledTimes(2);
    expect(getAuthSession()?.mustChangePassword).toBeUndefined();
  });
});
