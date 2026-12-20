import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLanguage } from "@/i18n";
import { FairPricePage } from "@/routes/fair-price";
import * as api from "@/api";

vi.mock("@tanstack/react-router", async () => {
  const actual =
    await vi.importActual<typeof import("@tanstack/react-router")>("@tanstack/react-router");
  return {
    ...actual,
    createFileRoute: () => () => ({}),
  };
});

vi.mock("@/api", async () => {
  const actual = await vi.importActual<typeof import("@/api")>("@/api");
  return {
    ...actual,
    calculateFairPrice: vi.fn(),
    explainFairPriceWithAi: vi.fn(),
  };
});

const successResult = {
  components: { materials: 300, labour: 800, ngo: 100, shipping: 120, fee: 66 },
  total: 1386,
  artisan_share: 1100,
  artisan_pct: 79.37,
};

beforeEach(() => {
  setLanguage("en");
  vi.mocked(api.calculateFairPrice).mockResolvedValue(successResult);
  vi.mocked(api.explainFairPriceWithAi).mockResolvedValue({
    ai_generated: true,
    calculation: successResult,
    explanation: "Labor reflects the entered hours and rate.",
  });
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("Fair Price API integration", () => {
  it("displays the backend result and sends all six inputs", async () => {
    render(<FairPricePage />);

    await waitFor(() => {
      expect(api.calculateFairPrice).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(screen.getByText("₹1,386")).toBeInTheDocument();
    });

    expect(api.calculateFairPrice).toHaveBeenCalledWith(
      {
        materials: 150,
        hours: 10,
        rate: 100,
        ngo: 120,
        shipping: 130,
        fee: 100,
      },
      expect.any(AbortSignal),
    );
  });

  it("shows a 422 validation message", async () => {
    vi.mocked(api.calculateFairPrice).mockRejectedValue(
      new api.PriceApiError(422, "materials cannot be negative"),
    );
    render(<FairPricePage />);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("materials cannot be negative");
    });
  });

  it("shows a network error without fallback calculation", async () => {
    vi.mocked(api.calculateFairPrice).mockRejectedValue(new Error("network"));
    render(<FairPricePage />);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("The fair-price service is unavailable");
    });
  });

  it("ignores stale responses and applies the newest calculation", async () => {
    let resolveOld!: (value: typeof successResult) => void;
    let resolveNew!: (value: typeof successResult) => void;
    vi.mocked(api.calculateFairPrice)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOld = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveNew = resolve;
          }),
      );

    render(<FairPricePage />);

    await waitFor(() => {
      expect(api.calculateFairPrice).toHaveBeenCalledTimes(1);
    });

    fireEvent.change(screen.getByLabelText(/raw materials/i), {
      target: { value: "175" },
    });
    await waitFor(() => {
      expect(api.calculateFairPrice).toHaveBeenCalledTimes(2);
    });

    resolveNew({
      ...successResult,
      total: 1411,
      artisan_share: 1125,
    });
    await waitFor(() => {
      expect(screen.getByText("₹1,411")).toBeInTheDocument();
    });

    resolveOld({
      ...successResult,
      total: 1386,
    });
    await waitFor(() => {
      expect(screen.getByText("₹1,411")).toBeInTheDocument();
      expect(screen.queryByText("₹1,386")).not.toBeInTheDocument();
    });
  });

  it("reset restores all default inputs and triggers recalculation", async () => {
    render(<FairPricePage />);

    fireEvent.change(screen.getByLabelText(/raw materials/i), {
      target: { value: "500" },
    });
    await waitFor(() => {
      expect(api.calculateFairPrice).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole("button", { name: /reset/i }));

    await waitFor(() => {
      expect(api.calculateFairPrice).toHaveBeenLastCalledWith(
        {
          materials: 150,
          hours: 10,
          rate: 100,
          ngo: 120,
          shipping: 130,
          fee: 100,
        },
        expect.any(AbortSignal),
      );
    });
  });

  it("shows the backend AI explanation separately from the authoritative price", async () => {
    render(<FairPricePage />);
    await screen.findByText("₹1,386");
    fireEvent.click(screen.getByRole("button", { name: "Explain this breakdown" }));

    expect(
      await screen.findByText("Labor reflects the entered hours and rate."),
    ).toBeInTheDocument();
    expect(api.explainFairPriceWithAi).toHaveBeenCalledWith(
      {
        materials: 150,
        hours: 10,
        rate: 100,
        ngo: 120,
        shipping: 130,
        fee: 100,
      },
      expect.any(AbortSignal),
    );
    expect(screen.getByText("₹1,386")).toBeInTheDocument();
  });

  it("shows an unavailable AI explanation without replacing the calculation", async () => {
    vi.mocked(api.explainFairPriceWithAi).mockRejectedValueOnce(
      new Error("AI explanation is unavailable."),
    );
    render(<FairPricePage />);
    await screen.findByText("₹1,386");
    fireEvent.click(screen.getByRole("button", { name: "Explain this breakdown" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("AI explanation is unavailable.");
    expect(screen.getByText("₹1,386")).toBeInTheDocument();
  });
});
