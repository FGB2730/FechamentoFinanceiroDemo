// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import {
  getGetClosingStatusQueryKey,
  getGetPublishedPeriodsQueryKey,
  type BalanceIdentity,
  type PublishChecks,
  type ValidateChecks,
} from "@workspace/api-client-react";
import {
  BalanceIdentityCard,
  CommentaryPendingStep,
  FaturamentoCard,
  FaturamentoStatusLine,
  ChecksPanel,
  PublishGatePanel,
  ReopenClosingCard,
} from "./reconciliacao";

const monthlyBillingCalls: Array<[number, number]> = [];
const reopenMock = vi.hoisted(() => ({
  mutate: vi.fn(),
}));
const billingMock = vi.hoisted(() => ({ mutate: vi.fn() }));
type ReopenVariables = { year: number; month: number; data: { reason: string } };

vi.mock("@/components/month-picker", () => ({
  MonthPicker: ({
    year,
    month,
    onChange,
  }: {
    year: number;
    month: number;
    onChange: (year: number, month: number) => void;
  }) => createElement(
    "button",
    {
      type: "button",
      "data-testid": "mock-month-picker",
      onClick: () => onChange(2026, 8),
    },
    `${year}-${month}`,
  ),
}));

vi.mock("@workspace/api-client-react", async (importOriginal) => {
  const original = await importOriginal<typeof import("@workspace/api-client-react")>();
  return {
    ...original,
    useGetMonthlyBilling: (year: number, month: number) => {
      monthlyBillingCalls.push([year, month]);
      return {
        data: { servicos: `${month * 100}.00`, produtos: "50.00" },
        isLoading: false,
        isFetching: false,
        isError: false,
        error: null,
      };
    },
    useSaveMonthlyBilling: () => ({
      mutate: billingMock.mutate,
      isPending: false,
    }),
    useReopenClosing: (options: {
      mutation?: { onSuccess?: (data: { year: number; month: number; state: string; reason: string }, variables: ReopenVariables, context?: unknown) => void };
    }) => {
      reopenMock.mutate.mockImplementation((variables: ReopenVariables) => {
        options.mutation?.onSuccess?.(
          { year: variables.year, month: variables.month, state: "reopened", reason: variables.data.reason },
          variables,
          undefined,
        );
      });
      return {
        mutate: reopenMock.mutate,
        isPending: false,
        isError: false,
        error: null,
      };
    },
  };
});

afterEach(() => {
  cleanup();
  monthlyBillingCalls.length = 0;
  billingMock.mutate.mockClear();
  reopenMock.mutate.mockReset();
});

function renderWithRouter(node: React.ReactNode) {
  const { hook } = memoryLocation({ path: "/reconciliacao" });
  return render(createElement(Router, { hook, children: node }));
}

function renderWithQuery(node: React.ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    createElement(QueryClientProvider, { client: queryClient }, node),
  );
}

describe("CommentaryPendingStep — etapa guiada, não erro", () => {
  it("renders an informational pending step with the selected period", () => {
    renderWithRouter(createElement(CommentaryPendingStep, { year: 2026, month: 6 }));
    const pending = screen.getByTestId("publish-commentary-pending");
    expect(pending.className).toContain("blue");
    expect(pending.className).not.toContain("destructive");
    expect(pending.textContent).toContain("Jun/2026");
    expect(screen.queryByTestId("publish-blocked")).toBeNull();
  });

  it("keeps the action that navigates to the monthly commentary", () => {
    renderWithRouter(createElement(CommentaryPendingStep, { year: 2026, month: 6 }));
    const link = screen.getByRole("link", { name: /Ir para o comentário mensal/i });
    expect(link.getAttribute("href")).toContain("/comentario");
  });
});

describe("PublishGatePanel — status esperado", () => {
  const technicalChecks = {
    cashflow: { pass: true, message: "Fluxo de caixa conferido." },
    cashBalances: { pass: true, message: "Saldos conferidos." },
    investments: { pass: true, message: "Investimentos conferidos." },
    mappings: { pass: true, message: "Mapeamentos conferidos." },
    reconciliation: { pass: true, message: "Reconciliação conferida." },
    balanceIdentity: { pass: true, message: "Identidade conferida." },
    billing: { pass: true, message: "Faturamento informado." },
  };

  it("uses an informational icon and no destructive style when commentary is pending", () => {
    const checks: PublishChecks = {
      ...technicalChecks,
      commentary: { pass: false, message: "Comentário ainda não publicado." },
    };
    render(createElement(PublishGatePanel, { checks }));
    const panel = screen.getByTestId("check-commentary");
    expect(panel.innerHTML).toContain("lucide-info");
    expect(panel.innerHTML).not.toContain("lucide-circle-x");
    expect(panel.innerHTML).not.toContain("text-destructive");
  });

  it("uses a green check when commentary is published", () => {
    const checks: PublishChecks = {
      ...technicalChecks,
      commentary: { pass: true, message: "Comentário publicado." },
    };
    render(createElement(PublishGatePanel, { checks }));
    const panel = screen.getByTestId("check-commentary");
    expect(panel.innerHTML).toContain("lucide-circle-check");
    expect(panel.innerHTML).toContain("text-green-600");
  });
});

describe("BalanceIdentityCard — identidade de saldos", () => {
  const base: BalanceIdentity = {
    state: "ok",
    openingBalance: "100.00",
    currentInflows: "40.00",
    currentOutflows: "-10.00",
    closingBalance: "130.00",
    residual: "0.00",
    tolerance: "0.01",
    message: "Identidade de saldos conciliada.",
  };

  it.each([
    ["ok", "OK", "Identidade de saldos conciliada."],
    ["fail", "FALHA", "Residual fora da tolerância."],
  ] as const)("renders %s status, values and the exact API message", (state, label, message) => {
    render(createElement(BalanceIdentityCard, {
      identity: { ...base, state, message, residual: state === "fail" ? "5.25" : "0.00" },
    }));

    const card = screen.getByTestId("card-balance-identity");
    expect(card.textContent).toContain(label);
    expect(card.textContent?.replaceAll("\u00a0", " "))
      .toContain(state === "fail" ? "R$ 5,25" : "R$ 0,00");
    expect(screen.getByTestId("text-balance-identity-message").textContent).toBe(message);
  });

  it("renders not_evaluable without assuming nullable amounts exist", () => {
    render(createElement(BalanceIdentityCard, {
      identity: {
        ...base,
        state: "not_evaluable",
        openingBalance: null,
        closingBalance: null,
        residual: null,
        message: "Não há mês anterior disponível.",
      },
    }));

    const card = screen.getByTestId("card-balance-identity");
    expect(card.textContent).toContain("NÃO AVALIÁVEL");
    expect(card.textContent).toContain("—");
    expect(screen.getByTestId("text-balance-identity-message").textContent)
      .toBe("Não há mês anterior disponível.");
  });
});

describe("ReopenClosingCard — motivo e atualização de caches", () => {
  it("requires a trimmed reason between 5 and 500 characters", async () => {
    renderWithQuery(createElement(ReopenClosingCard, { year: 2026, month: 6 }));

    fireEvent.change(screen.getByTestId("input-reopen-reason"), { target: { value: "  x " } });
    fireEvent.click(screen.getByTestId("button-reopen-period"));

    expect(await screen.findByText("Informe um motivo com pelo menos 5 caracteres.")).toBeTruthy();
    expect(reopenMock.mutate).not.toHaveBeenCalled();
  });

  it("sends the reason and invalidates closing and viewer-access caches", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(ReopenClosingCard, { year: 2026, month: 6 }),
      ),
    );

    fireEvent.change(screen.getByTestId("input-reopen-reason"), {
      target: { value: "  Corrigir saldo bancário  " },
    });
    fireEvent.click(screen.getByTestId("button-reopen-period"));

    await waitFor(() => expect(reopenMock.mutate).toHaveBeenCalledWith({
      year: 2026,
      month: 6,
      data: { reason: "Corrigir saldo bancário" },
    }));
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: getGetClosingStatusQueryKey(2026, 6),
    });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: getGetPublishedPeriodsQueryKey(),
    });
    expect(invalidate.mock.calls.length).toBeGreaterThanOrEqual(9);
  });
});

describe("FaturamentoCard — período global", () => {
  it("has no local picker and names the page period", () => {
    renderWithQuery(createElement(FaturamentoCard, { pageYear: 2026, pageMonth: 6 }));
    expect(screen.queryByTestId("picker-faturamento-period")).toBeNull();
    expect(screen.queryByText("Competência do faturamento")).toBeNull();
    expect(screen.queryByTestId("mock-month-picker")).toBeNull();
    expect(screen.getByText("Faturamento de Jun/2026 (competência)")).toBeTruthy();
  });

  it("loads and saves the new month when page/global props change", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const { rerender } = render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(FaturamentoCard, { pageYear: 2026, pageMonth: 6 }),
      ),
    );

    expect(monthlyBillingCalls.at(-1)).toEqual([2026, 6]);
    expect((screen.getByTestId("input-servicos") as HTMLInputElement).value).toBe("600,00");

    // The page passes the global PeriodContext selection into the card.
    rerender(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(FaturamentoCard, { pageYear: 2026, pageMonth: 8 }),
      ),
    );
    expect(monthlyBillingCalls.at(-1)).toEqual([2026, 8]);
    expect((screen.getByTestId("input-servicos") as HTMLInputElement).value).toBe("800,00");
    expect(screen.getByText("Faturamento de Ago/2026 (competência)")).toBeTruthy();
    fireEvent.click(screen.getByTestId("button-save-faturamento"));
    expect(billingMock.mutate).toHaveBeenCalledWith({
      year: 2026, month: 8, data: { servicos: "800.00", produtos: "50.00" },
    });
  });

  it.each(["input-servicos", "input-produtos"])("disables save when %s is empty or whitespace and accepts typed zeros", (field) => {
    renderWithQuery(createElement(FaturamentoCard, { pageYear: 2026, pageMonth: 6 }));
    for (const value of ["", "  "]) {
      fireEvent.change(screen.getByTestId(field), { target: { value } });
      expect((screen.getByTestId("button-save-faturamento") as HTMLButtonElement).disabled).toBe(true);
      expect(screen.getByText("Preencha Serviços e Produtos. Use 0,00 quando não houver.")).toBeTruthy();
    }
    fireEvent.change(screen.getByTestId("input-servicos"), { target: { value: "0" } });
    fireEvent.change(screen.getByTestId("input-produtos"), { target: { value: "0,00" } });
    expect((screen.getByTestId("button-save-faturamento") as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByTestId("button-save-faturamento"));
    expect(billingMock.mutate).toHaveBeenCalledWith({
      year: 2026, month: 6, data: { servicos: "0.00", produtos: "0.00" },
    });
  });
});

describe("Faturamento obrigatório no fechamento", () => {
  it("shows the missing-month alert then replaces it with filled status", () => {
    const { container, rerender } = render(createElement(FaturamentoStatusLine, {
      year: 2026, month: 6, isLoading: false, isFilled: false,
    }));
    expect(screen.getByTestId("billing-pending").textContent).toContain("Faturamento de 06/2026 não informado");
    expect(container.textContent).not.toContain("informativo, não bloqueia");
    rerender(createElement(FaturamentoStatusLine, {
      year: 2026, month: 6, isLoading: false, isFilled: true,
    }));
    expect(screen.queryByTestId("billing-pending")).toBeNull();
    expect(screen.getByText("Faturamento informado")).toBeTruthy();
    expect(container.innerHTML).toContain("text-green-700");
  });

  it("does not show missing billing while loading", () => {
    render(createElement(FaturamentoStatusLine, { year: 2026, month: 6, isLoading: true, isFilled: false }));
    expect(screen.queryByTestId("billing-pending")).toBeNull();
    expect(screen.getByText("Faturamento: verificando...")).toBeTruthy();
  });

  it("appends the billing check without changing the other six check order", () => {
    const check = { pass: true, message: "OK" };
    const checks: ValidateChecks = {
      cashflow: check, cashBalances: check, investments: check, mappings: check,
      reconciliation: check, balanceIdentity: check,
      billing: { pass: false, message: "Informe o faturamento (Serviços e Produtos) de 06/2026 antes de validar." },
    };
    const { container } = render(createElement(ChecksPanel, { checks }));
    expect([...container.querySelectorAll("[data-testid]")].map((node) => node.getAttribute("data-testid")))
      .toEqual(["check-cashflow", "check-cashBalances", "check-investments", "check-mappings", "check-reconciliation", "check-balanceIdentity", "check-billing"]);
    expect(screen.getByTestId("check-billing").textContent).toContain("Faturamento do mês informado");
    expect(screen.getByTestId("check-billing").textContent).toContain(checks.billing.message);
  });
});