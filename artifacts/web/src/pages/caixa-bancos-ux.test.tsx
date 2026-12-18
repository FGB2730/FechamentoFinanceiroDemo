// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PeriodProvider, usePeriod } from "@/contexts/period-context";
import CaixaBancos from "./caixa-bancos";

const SESSION_KEY = "fechamento-financeiro-period";
const cashBalanceCalls: Array<[number, number]> = [];

vi.mock("@workspace/api-client-react", async (importOriginal) => {
  const original = await importOriginal<typeof import("@workspace/api-client-react")>();
  return {
    ...original,
    useGetMe: () => ({ data: { role: "admin" } }),
    listCashAccounts: vi.fn(async () => []),
    getCashBalances: vi.fn(async (year: number, month: number) => {
      cashBalanceCalls.push([year, month]);
      return {
        year,
        month,
        rows: [
          {
            cashAccountId: 1,
            accountName: `${String(month).padStart(2, "0")}/${year}`,
            kind: "bank",
            includedInCashflowTotal: true,
            displayOrder: 0,
            balance: "1250.00",
            enteredAt: null,
            enteredByName: null,
          },
        ],
      };
    }),
    putCashBalances: vi.fn(),
    createCashAccount: vi.fn(),
    patchCashAccount: vi.fn(),
  };
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  cashBalanceCalls.length = 0;
});

function PeriodDriver() {
  const { setPeriod } = usePeriod();
  return (
    <button type="button" onClick={() => setPeriod({ year: 2025, month: 5 })} data-testid="set-period">
      Mudar período
    </button>
  );
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(
        PeriodProvider,
        null,
        createElement(
          "div",
          null,
          createElement(PeriodDriver),
          createElement(CaixaBancos),
        ),
      ),
    ),
  );
}

describe("Caixa & Bancos — período global", () => {
  it("uses the restored global period for balances and has no local selector", async () => {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ year: 2026, month: 6 }));
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Saldos de Jun/2026")).toBeTruthy();
      expect(cashBalanceCalls.at(-1)).toEqual([2026, 6]);
    });
    expect(screen.queryByTestId("month-picker-month")).toBeNull();
    expect(screen.queryByTestId("month-picker-year")).toBeNull();

    fireEvent.click(screen.getByTestId("set-period"));

    await waitFor(() => {
      expect(screen.getByText("Saldos de Mai/2025")).toBeTruthy();
      expect(cashBalanceCalls.at(-1)).toEqual([2025, 5]);
    });
    expect(screen.getByTestId("balance-row-1").textContent).toContain("05/2025");
  });
});