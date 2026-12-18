// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { DashboardKpisResponse } from "@workspace/api-client-react";
import { ExecutiveKpisGrid } from "./dashboard-kpis";

const metric = {
  value: "100.00",
  momPct: null,
  momDelta: null,
  yoyPct: null,
  yoyDelta: null,
};

function dashboardData(
  overrides: Partial<DashboardKpisResponse> = {},
): DashboardKpisResponse {
  return {
    year: 2026,
    month: 7,
    faturamento: metric,
    receitaRecebida: metric,
    resultadoOperacional: metric,
    geracaoCaixa: metric,
    folegoCaixa: {
      value: null,
      monthsUsed: 0,
      momPct: null,
      momDelta: null,
      yoyPct: null,
      yoyDelta: null,
    },
    saldoTotal: { ...metric, value: "243853.81" },
    resultadoGerencial: metric,
    availableFunds: {
      cashInAccounts: "100000.00",
      investmentsNet: "143853.81",
    },
    receivablesPosition: {
      year: 2026,
      month: 7,
      referenceDate: "2026-08-03",
      totalOpenAmount: "184315.44",
      overdueOpenAmount: "1000.00",
      totalRows: 78,
      clientCount: 42,
    },
    combinedPositionTotal: "428169.25",
    receivablesSeries: [],
    operatingAnalysis: {
      receitaRecebida: "100.00",
      impostosOperacionais: "0.00",
      receitaLiquida: "100.00",
      custoTotalServico: {
        equipe: "0.00",
        deslocamento: "0.00",
        materiais: "0.00",
        instrumentos: "0.00",
        total: "0.00",
      },
      estrutura: {
        sedeAdministrativo: "0.00",
        socios: "0.00",
        outros: "0.00",
        total: "0.00",
      },
      resultadoOperacional: "100.00",
      margemOperacional: 1,
    },
    billingBreakdown: {
      servicos: { value: null, yoyPct: null, yoyDelta: null },
      produtos: { value: null, yoyPct: null, yoyDelta: null },
    },
    faturamentoSeries: [],
    monthlySeries: [],
    rollingSeries: [],
    rollingMarginAverage: null,
    ...overrides,
  };
}

afterEach(cleanup);

describe("Executive Dashboard KPI rows", () => {
  it("separates performance from financial position and links receivables", () => {
    render(<ExecutiveKpisGrid data={dashboardData()} />);

    expect(screen.getByText("Desempenho do mês")).toBeTruthy();
    expect(screen.getByText("Posição financeira")).toBeTruthy();
    expect(screen.getByTestId("kpi-saldo-disponivel-value").textContent).toContain(
      "243.853,81",
    );
    expect(screen.getByTestId("kpi-saldo-receber-value").textContent).toContain(
      "184.315,44",
    );
    expect(screen.getByTestId("kpi-saldo-receber-detail").textContent).toBe(
      "78 títulos de 42 clientes · posição em 03/08/2026",
    );
    expect(screen.getByTestId("kpi-posicao-total-value").textContent).toContain(
      "428.169,25",
    );
    expect(screen.getByTestId("link-saldo-receber").getAttribute("href")).toBe(
      "/receber",
    );
  });

  it("never converts an absent receivables snapshot into zero", () => {
    render(
      <ExecutiveKpisGrid
        data={dashboardData({
          receivablesPosition: null,
          combinedPositionTotal: null,
        })}
      />,
    );

    expect(screen.getByTestId("kpi-saldo-receber-value").textContent).toBe(
      "Não disponível",
    );
    expect(screen.getByTestId("kpi-saldo-receber").textContent).not.toContain(
      "0,00",
    );
    expect(screen.getByTestId("kpi-posicao-total-value").textContent).toContain(
      "243.853,81",
    );
    expect(screen.getByTestId("kpi-posicao-total-detail").textContent).toContain(
      "recebíveis não contabilizados",
    );
  });

  it("renders a real zero-valued snapshot as available", () => {
    render(
      <ExecutiveKpisGrid
        data={dashboardData({
          receivablesPosition: {
            year: 2026,
            month: 7,
            referenceDate: "2026-08-03",
            totalOpenAmount: "0.00",
            overdueOpenAmount: "0.00",
            totalRows: 1,
            clientCount: 1,
          },
          combinedPositionTotal: "243853.81",
        })}
      />,
    );

    expect(screen.getByTestId("kpi-saldo-receber-value").textContent).toContain(
      "0,00",
    );
    expect(screen.getByTestId("kpi-saldo-receber").textContent).not.toContain(
      "Não disponível",
    );
  });
});