// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import FluxoCaixa from "./fluxo-caixa";
import { PeriodProvider } from "@/contexts/period-context";
import { TooltipProvider } from "@/components/ui/tooltip";

vi.mock("@/contexts/period-context", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@/contexts/period-context")>();
  return {
    ...original,
    usePeriod: () => ({
      period: { year: 2026, month: 7 },
      periodText: "Julho / 2026",
    }),
  };
});

// Synthetic successful payload using the July acceptance shape.
const dummyPayload = {
  year: 2026,
  month: 7,
  hasData: true,
  importInfo: null,
  latestAvailable: null,
  totals: {
    entradas: 206465.0,
    saidas: -194235.0,
    resultado: 12230.62,
    saldoFinal: 100000.0,
  },
  operatingSummary: {
    receitaOperacional: 183004.47,
    receitaFinanceira: 0,
    cpv: -25400.19,
    margemBruta: 157604.28,
    despesasOperacionais: -130522.28,
    resultadoOperacional: 52482.19,
    nonOperatingMovements: -40251.57,
  },
  availableFunds: {
    cashInAccounts: 100000.0,
    investmentsNet: 143853.81,
    total: 243853.81,
  },
  operatingAnalysis: {
    receitaRecebida: "183004.47",
    impostosOperacionais: "27577.26",
    receitaLiquida: "155427.21",
    custoTotalServico: {
      equipe: "44822.03",
      deslocamento: "18985.93",
      materiais: "25400.19",
      instrumentos: "4777.38",
      total: "93985.53",
    },
    estrutura: {
      sedeAdministrativo: "6141.63",
      socios: "2817.86",
      outros: "0.00",
      total: "8959.49",
    },
    resultadoOperacional: "52482.19",
    margemOperacional: 0.3376641065615216,
  },
  unmapped: [],
  categories: [
    {
      managerialCategoryId: 1,
      code: "RECEITA",
      name: "Receita",
      parentId: null,
      kind: "revenue",
      affectsOperatingResult: true,
      sortOrder: 1,
      amount: 183004.47,
      children: [],
      sourceBreakdown: [],
    },
    {
      managerialCategoryId: 2,
      code: "IMP",
      name: "Impostos",
      parentId: null,
      kind: "expense",
      affectsOperatingResult: true,
      sortOrder: 2,
      amount: -27577.26,
      children: [],
      sourceBreakdown: [],
    },
    {
      managerialCategoryId: 3,
      code: "PESS_FUNC",
      name: "Equipe técnica",
      parentId: null,
      kind: "expense",
      affectsOperatingResult: true,
      sortOrder: 3,
      amount: -44822.03,
      children: [],
      sourceBreakdown: [],
    },
    {
      managerialCategoryId: 4,
      code: "VIAG",
      name: "Viagens",
      parentId: null,
      kind: "expense",
      affectsOperatingResult: true,
      sortOrder: 4,
      amount: -18985.93,
      children: [],
      sourceBreakdown: [],
    },
    {
      managerialCategoryId: 5,
      code: "CPV",
      name: "Materiais",
      parentId: null,
      kind: "expense",
      affectsOperatingResult: true,
      sortOrder: 5,
      amount: -25400.19,
      children: [],
      sourceBreakdown: [],
    },
    {
      managerialCategoryId: 6,
      code: "SERV",
      name: "Serviços",
      parentId: null,
      kind: "expense",
      affectsOperatingResult: true,
      sortOrder: 6,
      amount: -4777.38,
      children: [],
      sourceBreakdown: [],
    },
    {
      managerialCategoryId: 7,
      code: "DESP_ADM",
      name: "Sede",
      parentId: null,
      kind: "expense",
      affectsOperatingResult: true,
      sortOrder: 7,
      amount: -6141.63,
      children: [],
      sourceBreakdown: [],
    },
    {
      managerialCategoryId: 8,
      code: "SOCIOS",
      name: "Sócios",
      parentId: null,
      kind: "expense",
      affectsOperatingResult: true,
      sortOrder: 8,
      amount: -2817.86,
      children: [],
      sourceBreakdown: [],
    },

    {
      managerialCategoryId: 9,
      code: "DISTRIB",
      name: "Distribuição",
      parentId: null,
      kind: "profit_distribution",
      affectsOperatingResult: false,
      sortOrder: 9,
      amount: -40251.57,
      children: [],
      sourceBreakdown: [],
    },
  ],
};

vi.mock("@workspace/api-client-react", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@workspace/api-client-react")>();
  return {
    ...original,
    useGetCashflowReport: () => ({
      data: dummyPayload,
      isLoading: false,
      isError: false,
    }),
  };
});

afterEach(() => {
  cleanup();
});

describe("Fluxo de Caixa", () => {
  it("renders four top tiles, the left and right blocks with correct values", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(TooltipProvider, null, createElement(FluxoCaixa)),
      ),
    );

    // Tiles
    expect(screen.getAllByText("Receita recebida")[0]).toBeTruthy();
    expect(screen.getAllByText("R$ 183.004,47")[0]).toBeTruthy(); // Tile 1

    expect(screen.getAllByText("Resultado operacional")[0]).toBeTruthy();
    expect(screen.getAllByText("R$ 52.482,19")[0]).toBeTruthy(); // Tile 2

    expect(screen.getAllByText("Variação de caixa")[0]).toBeTruthy();
    expect(screen.getAllByText("R$ 12.230,62")[0]).toBeTruthy(); // Tile 3

    expect(screen.getAllByText("Dinheiro disponível")[0]).toBeTruthy();
    expect(screen.getAllByText("R$ 243.853,81")[0]).toBeTruthy(); // Tile 4
    expect(
      screen.getByText("R$ 100.000,00 em conta · R$ 143.853,81 aplicado"),
    ).toBeTruthy();

    // Gross movement line
    expect(screen.getByText(/Movimentação bruta da conta:/)).toBeTruthy();
    expect(screen.getByText(/206\.465,00 entraram/)).toBeTruthy();
    expect(screen.getByText(/194\.235,00 saíram/)).toBeTruthy();

    // Left Block assertions
    expect(
      screen.getByText(
        "O que a certificação gerou. Percentuais sobre a receita líquida.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Custo Total do Serviço")).toBeTruthy();
    expect(screen.getByText("R$ 155.427,21")).toBeTruthy(); // Receita Líquida
    expect(screen.getByText("R$ 61.441,68")).toBeTruthy(); // Margem de Contribuição
    expect(screen.getByText("39,5%")).toBeTruthy(); // Margem %
    expect(
      screen.getByText(/Sobra R\$\s*39,50 de cada R\$\s*100 líquidos/),
    ).toBeTruthy();

    // Right Block assertions
    expect(screen.getByText("Para onde foi o resultado")).toBeTruthy();
    expect(screen.getByText(/A operação gerou/)).toBeTruthy();
    expect(screen.getByText("Distribuição de lucros")).toBeTruthy();
    expect(
      screen.getByText("Foi para os sócios. Não é custo da empresa."),
    ).toBeTruthy();
    expect(
      screen.getByText("Saldo em conta no fim de julho: R$ 100.000,00"),
    ).toBeTruthy();
  });
});
