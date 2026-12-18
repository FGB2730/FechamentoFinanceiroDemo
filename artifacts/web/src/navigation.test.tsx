// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import * as api from "@workspace/api-client-react";
import App from "./App";

const state = vi.hoisted(() => ({ role: "admin" as "admin" | "viewer" }));

vi.mock("@/pages/dashboard", () => ({ default: () => <div>Dashboard de teste</div> }));
vi.mock("@/components/closing-status-badge", () => ({ ClosingStatusBadge: () => null }));
vi.mock("@/components/period-selector", () => ({ PeriodSelector: () => null }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: () => {}, toasts: [] }) }));

vi.mock("@workspace/api-client-react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@workspace/api-client-react")>();
  const cashflow = {
    id: 41, kind: "cashflow_csv", originalFilename: "somente-fluxo.csv",
    fileHash: "cashflow", bytes: 100, rowCount: 1, importedAt: "2027-01-01",
    status: "pending_confirmation", coveredPeriods: [],
  };
  const receivable = {
    ...cashflow, id: 42, kind: "receivables_xlsx", originalFilename: "somente-receber.xlsx",
    referenceDate: "2027-01-01",
  };
  const waiting = () => new Promise<never>(() => {});
  return {
    ...actual,
    useGetMe: () => ({ data: { name: "Teste", role: state.role }, isLoading: false }),
    useListImports: vi.fn((params) => ({
      data: [cashflow, receivable].filter((row) => !params?.kind || row.kind === params.kind),
      isLoading: false,
    })),
    useListReceivablesImports: vi.fn(() => ({ data: [receivable], isLoading: false })),
    useGetReceivablesCurrent: vi.fn(() => ({ data: undefined, isLoading: true })),
    useGetDashboardReceivables: vi.fn(() => ({ data: undefined, isLoading: true })),
    getInvestmentSummary: vi.fn(waiting),
    getDashboardInvestments: vi.fn(waiting),
    getInvestmentPositions: vi.fn(waiting),
    getInvestmentCrossCheck: vi.fn(waiting),
    listInvestmentBanks: vi.fn(async () => []),
    listInvestmentProducts: vi.fn(async () => []),
    listInvestmentEvents: vi.fn(async () => []),
  };
});

function open(path: string) {
  const location = memoryLocation({ path, record: true });
  const result = render(<Router hook={location.hook}><App /></Router>);
  return { ...result, location };
}

beforeEach(() => {
  state.role = "admin";
  vi.clearAllMocks();
  sessionStorage.clear();
});
afterEach(cleanup);

describe("navigation groups", () => {
  it("shows exactly the requested admin groups and order", () => {
    const { container } = open("/");
    const groups = [...container.querySelectorAll("h3")].filter((h) =>
      ["Visão", "Operacional", "Administração"].includes(h.textContent ?? ""),
    );
    expect(groups.map((h) => h.textContent)).toEqual(["Visão", "Operacional", "Administração"]);
    expect(groups.map((h) => within(h.parentElement!).getAllByRole("link").map((a) =>
      [a.textContent, a.getAttribute("href")],
    ))).toEqual([
      [["Dashboard", "/"], ["Fluxo de Caixa", "/fluxo-caixa"], ["Contas a Receber", "/receber"], ["Investimentos", "/investimentos"]],
      [["Importação", "/importacao"], ["Caixa & Bancos", "/caixa-bancos"], ["Posições de Investimento", "/posicoes-investimento"], ["Reconciliação", "/reconciliacao"], ["Comentário Mensal", "/comentario"]],
      [["Mapeamento", "/mapeamento"], ["Pessoas", "/pessoas"], ["Usuários", "/admin"], ["Configurações", "/configuracoes"]],
    ]);
  });

  it("keeps the sidebar item active when the URL has a query", () => {
    open("/importacao?tab=receber");
    expect(screen.getByRole("link", { name: "Importação" }).className).toContain("bg-sidebar-accent");
    expect(screen.getByRole("link", { name: "Investimentos" }).className).not.toContain("bg-sidebar-accent ");
  });

  it("shows only Visão to viewers", () => {
    state.role = "viewer";
    open("/");
    expect(screen.getByText("Visão")).toBeTruthy();
    expect(screen.queryByText("Operacional")).toBeNull();
    expect(screen.queryByText("Administração")).toBeNull();
    expect(screen.queryByRole("link", { name: "Importação" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Mapeamento" })).toBeNull();
  });

  it.each([
    "/importacao?tab=receber", "/importacao?tab=fluxo", "/posicoes-investimento",
    "/posicoes-investimento?tab=events", "/caixa-bancos", "/reconciliacao",
    "/comentario", "/mapeamento?focus=123", "/pessoas", "/admin", "/configuracoes",
  ])("restricts a viewer opening %s directly, without mounting the page", async (path) => {
    state.role = "viewer";
    const { location } = open(path);
    await waitFor(() => expect(location.history?.at(-1)).toBe("/"));
    expect(screen.queryByRole("tab")).toBeNull();
    expect(api.useListImports).not.toHaveBeenCalled();
    expect(api.useListReceivablesImports).not.toHaveBeenCalled();
    expect(api.getInvestmentPositions).not.toHaveBeenCalled();
    expect(api.listInvestmentEvents).not.toHaveBeenCalled();
  });
});

describe("read-only Visão routes", () => {
  it("admin /receber mounts only the current snapshot dashboard, with no input tabs", () => {
    open("/receber");
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByTestId("input-file")).toBeNull();
    expect(screen.queryByTestId("input-ref-date-import")).toBeNull();
    expect(api.useGetReceivablesCurrent).toHaveBeenCalledWith({}, expect.objectContaining({
      query: expect.objectContaining({ enabled: true }),
    }));
    expect(api.useListReceivablesImports).not.toHaveBeenCalled();
    expect(screen.queryByText(/ajustes manuais quando/)).toBeNull();
  });

  it("admin /investimentos uses the existing summary with no operational tabs", async () => {
    open("/investimentos");
    expect(screen.queryByRole("tab")).toBeNull();
    await waitFor(() => expect(api.getInvestmentSummary).toHaveBeenCalled());
    expect(api.getInvestmentPositions).not.toHaveBeenCalled();
    expect(api.getDashboardInvestments).not.toHaveBeenCalled();
    expect(screen.queryByTestId("save-positions")).toBeNull();
    expect(screen.queryByTestId("add-event")).toBeNull();
  });

  it("viewer /receber keeps the published endpoint and never enables admin data", () => {
    state.role = "viewer";
    open("/receber");
    expect(api.useGetDashboardReceivables).toHaveBeenCalledWith(expect.any(Number), expect.any(Number),
      expect.objectContaining({ query: expect.objectContaining({ enabled: true }) }));
    expect(api.useGetReceivablesCurrent).toHaveBeenCalledWith({}, expect.objectContaining({
      query: expect.objectContaining({ enabled: false }),
    }));
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("viewer /investimentos keeps the published-only endpoint", async () => {
    state.role = "viewer";
    open("/investimentos");
    await waitFor(() => expect(api.getDashboardInvestments).toHaveBeenCalled());
    expect(api.getInvestmentSummary).not.toHaveBeenCalled();
    expect(api.getInvestmentPositions).not.toHaveBeenCalled();
    expect(screen.queryByRole("tab")).toBeNull();
  });
});

describe("operational tabs and separate histories", () => {
  it("defaults to cash-flow and requests only cash-flow imports", () => {
    open("/importacao");
    expect(screen.getByTestId("tab-fluxo").getAttribute("aria-selected")).toBe("true");
    expect(api.useListImports).toHaveBeenCalledWith({ limit: 25, kind: "cashflow_csv" });
    expect(screen.getByText("somente-fluxo.csv")).toBeTruthy();
    expect(screen.queryByText("somente-receber.xlsx")).toBeNull();
    expect(api.useListReceivablesImports).not.toHaveBeenCalled();
  });

  it("deep-links to receivables with its original upload screen and own history", () => {
    open("/importacao?tab=receber");
    expect(screen.getByTestId("tab-importar").getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("input-ref-date-import")).toBeTruthy();
    expect(screen.getByText("somente-receber.xlsx")).toBeTruthy();
    expect(screen.queryByText("somente-fluxo.csv")).toBeNull();
    expect(api.useListReceivablesImports).toHaveBeenCalled();
    expect(api.useListImports).not.toHaveBeenCalled();
  });

  it("writes tab changes to the URL and responds to history navigation", async () => {
    const { location } = open("/importacao?tab=fluxo&keep=1");
    await userEvent.click(screen.getByTestId("tab-importar"));
    expect(location.history?.at(-1)).toBe("/importacao?tab=receber&keep=1");
    expect(screen.getByText("somente-receber.xlsx")).toBeTruthy();
    act(() => location.navigate("/importacao?tab=fluxo&keep=1"));
    expect(screen.getByTestId("tab-fluxo").getAttribute("aria-selected")).toBe("true");
    act(() => location.navigate("/importacao?tab=receber&keep=1"));
    expect(screen.getByTestId("tab-importar").getAttribute("aria-selected")).toBe("true");
  });

  it("falls back to the cash-flow tab for invalid query values", () => {
    open("/importacao?tab=invalid");
    expect(screen.getByTestId("tab-fluxo").getAttribute("aria-selected")).toBe("true");
  });

  it.each(["positions", "events", "products", "banks"])(
    "deep-links to investment tab %s without showing the executive tab",
    (tab) => {
      open(`/posicoes-investimento?tab=${tab}`);
      expect(screen.getByTestId(`tab-${tab}`).getAttribute("aria-selected")).toBe("true");
      expect(screen.getAllByRole("tab").map((t) => t.textContent))
        .toEqual(["Posições mensais", "Movimentações", "Produtos", "Bancos"]);
      expect(screen.queryByTestId("tab-visao")).toBeNull();
    },
  );

  it("defaults investment inputs to positions including the cross-check", () => {
    open("/posicoes-investimento");
    expect(screen.getByTestId("tab-positions").getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("crosscheck-panel")).toBeTruthy();
    expect(screen.getByTestId("save-positions")).toBeTruthy();
  });

  it("persists investment tab changes in the query and follows history", async () => {
    const { location } = open("/posicoes-investimento");
    await userEvent.click(screen.getByTestId("tab-banks"));
    expect(location.history?.at(-1)).toBe("/posicoes-investimento?tab=banks");
    act(() => location.navigate("/posicoes-investimento?tab=events"));
    expect(screen.getByTestId("tab-events").getAttribute("aria-selected")).toBe("true");
  });

  it("defaults invalid investment tabs to positions", () => {
    open("/posicoes-investimento?tab=invalid");
    expect(screen.getByTestId("tab-positions").getAttribute("aria-selected")).toBe("true");
  });
});
