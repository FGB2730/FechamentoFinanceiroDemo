import { describe, expect, it } from "vitest";
import type { CashflowReport } from "../src/lib/cashflowReport";
import {
  absoluteMoneyChange,
  absoluteNumberChange,
  centsToDecimalMoney,
  decimalMoneyToCents,
  deriveMonthlyAnalyticsValues,
  deriveOperatingAnalysis,
  deriveResultadoGerencial,
  deriveRunway,
  deriveSaldoTotal,
  percentageChange,
  percentageNumberChange,
  previousMonth,
  rollingWindowEnding,
} from "../src/domain/dashboardKpis";

function reportWithCategories(
  categories: Array<{ code: string; amount: number }>,
  resultadoOperacional = 100,
): CashflowReport {
  return {
    year: 2095,
    month: 4,
    hasData: true,
    importInfo: null,
    latestAvailable: null,
    totals: {
      entradas: 0,
      saidas: 0,
      resultado: 0,
      saldoFinal: 0,
    },
    categories: categories.map(({ code, amount }, index) => ({
      managerialCategoryId: index + 1,
      code,
      name: code,
      parentId: null,
      kind: "expense",
      affectsOperatingResult: false,
      sortOrder: index,
      amount,
      children: [],
      sourceBreakdown: [],
    })),
    operatingSummary: {
      receitaOperacional: 0,
      receitaFinanceira: 0,
      cpv: 0,
      margemBruta: 0,
      despesasOperacionais: 0,
      resultadoOperacional,
      nonOperatingMovements: 0,
    },
    unmapped: [],
  };
}

function directCategory(
  code: string,
  amount: number,
  affectsOperatingResult = true,
  kind: CashflowReport["categories"][number]["kind"] = "expense",
): CashflowReport["categories"][number] {
  return {
    managerialCategoryId: Math.abs(code.split("").reduce(
      (total, character) => total + character.charCodeAt(0),
      0,
    )),
    code,
    name: code,
    parentId: null,
    kind,
    affectsOperatingResult,
    sortOrder: 0,
    amount,
    children: [],
    sourceBreakdown: [
      {
        sourceCategoryId: 1,
        rawName: code,
        rawPath: code,
        amount,
      },
    ],
  };
}

describe("dashboard KPI money math", () => {
  it("keeps decimal money exact in integer cents", () => {
    expect(decimalMoneyToCents("987654321.09")).toBe(98_765_432_109n);
    expect(decimalMoneyToCents("-0.01")).toBe(-1n);
    expect(centsToDecimalMoney(-98_765_432_109n)).toBe("-987654321.09");
  });

  it("builds Saldo Total from manual cash plus net investments", () => {
    expect(deriveSaldoTotal("1234.56", "789.01")).toBe(202_357n);
    expect(() => deriveSaldoTotal(null, "789.01")).toThrow(
      "Período publicado sem saldo manual completo",
    );
  });

  it("uses only the explicit management-result allowlist", () => {
    const report = reportWithCategories([
      { code: "RECEITA_FIN", amount: 30 },
      { code: "DESP_FIN", amount: -5 },
      { code: "DESP_OUT", amount: -7 },
      { code: "DISTRIB", amount: -11 },
      { code: "CAPEX", amount: -13 },
      { code: "MOV_INV", amount: -17 },
      { code: "TRANSF", amount: 19 },
      { code: "EMP_FIN", amount: 23 },
      { code: "IMP_GAN", amount: -29 },
    ]);

    expect(deriveResultadoGerencial(report)).toBe(11_800n);
  });

  it("keeps nested real-estate CapEx out of Resultado Gerencial and operating analysis", () => {
    const terreno = directCategory("CAPEX_IMOV_TER", -32831.96, false, "capex");
    const imoveis: CashflowReport["categories"][number] = {
      ...directCategory("CAPEX_IMOV", -32831.96, false, "capex"),
      sourceBreakdown: [],
      children: [terreno],
    };
    const capex: CashflowReport["categories"][number] = {
      ...directCategory("CAPEX", -32831.96, false, "capex"),
      sourceBreakdown: [],
      children: [imoveis],
    };
    const receita = directCategory("RECEITA", 100);
    const withCapex = reportWithCategories([], 100);
    withCapex.categories = [receita, capex];
    const withoutCapex = reportWithCategories([], 100);
    withoutCapex.categories = [receita];

    expect(deriveResultadoGerencial(withCapex)).toBe(10_000n);
    expect(deriveResultadoGerencial(withCapex)).toBe(
      deriveResultadoGerencial(withoutCapex),
    );
    expect(deriveOperatingAnalysis(withCapex)).toEqual(
      deriveOperatingAnalysis(withoutCapex),
    );
  });

  it("uses percentages only for positive exact references", () => {
    expect(percentageChange(120n, 100n)).toBeCloseTo(0.2);
    expect(absoluteMoneyChange(120n, 100n)).toBeNull();
    expect(percentageChange(-80n, -100n)).toBeNull();
    expect(absoluteMoneyChange(-80n, -100n)).toBe(20n);
    expect(percentageChange(120n, 0n)).toBeNull();
    expect(absoluteMoneyChange(120n, 0n)).toBe(120n);
    expect(percentageChange(null, 100n)).toBeNull();
    expect(percentageChange(120n, null)).toBeNull();
    expect(absoluteMoneyChange(120n, null)).toBeNull();

    expect(percentageNumberChange(1.2, 1)).toBeCloseTo(0.2);
    expect(absoluteNumberChange(1.2, 1)).toBeNull();
    expect(percentageNumberChange(1.2, 0)).toBeNull();
    expect(absoluteNumberChange(1.2, 0)).toBeCloseTo(1.2);
  });

  it("uses the exact previous calendar month across year boundaries", () => {
    expect(previousMonth(2095, 4)).toEqual({ year: 2095, month: 3 });
    expect(previousMonth(2095, 1)).toEqual({ year: 2094, month: 12 });
  });

  it("derives the tile series margin from net operating revenue", () => {
    const report = reportWithCategories([], 250);
    report.categories = [
      directCategory("RECEITA", 1_000, true, "revenue"),
      directCategory("IMP", -200),
      directCategory("PESS_FUNC", -550),
    ];
    report.operatingSummary.receitaOperacional = 1_000;
    report.totals.resultado = 175;
    report.totals.saidas = -825;

    expect(deriveMonthlyAnalyticsValues(report, 150_000n)).toEqual({
      faturamento: 150_000n,
      receitaRecebida: 100_000n,
      receitaLiquida: 80_000n,
      resultadoOperacional: 25_000n,
      geracaoCaixa: 17_500n,
      saidas: -82_500n,
      margemOperacional: 0.3125,
    });

    report.categories = [
      directCategory("RECEITA", 100, true, "revenue"),
      directCategory("IMP", -100),
    ];
    report.operatingSummary.receitaOperacional = 100;
    report.operatingSummary.resultadoOperacional = 0;
    expect(
      deriveMonthlyAnalyticsValues(report, null).margemOperacional,
    ).toBeNull();
  });

  it("builds one exhaustive operating analysis with mixed-tree rules", () => {
    const report = reportWithCategories([]);
    report.categories = [
      directCategory("RECEITA", 1_000, false, "revenue"),
      {
        managerialCategoryId: 1,
        code: "IMP",
        name: "Impostos",
        parentId: null,
        kind: "expense",
        affectsOperatingResult: true,
        sortOrder: 1,
        amount: -200,
        sourceBreakdown: [],
        children: [
          {
            managerialCategoryId: 2,
            code: "IMP_ISS",
            name: "ISS",
            parentId: 1,
            kind: "expense",
            affectsOperatingResult: true,
            sortOrder: 2,
            amount: -150,
            sourceBreakdown: [
              {
                sourceCategoryId: 1,
                rawName: "ISS",
                rawPath: "Impostos > ISS",
                amount: -150,
              },
            ],
            children: [],
          },
          {
            managerialCategoryId: 3,
            code: "IMP_GAN",
            name: "Ganho de Capital",
            parentId: 1,
            kind: "expense",
            affectsOperatingResult: false,
            sortOrder: 3,
            amount: -50,
            sourceBreakdown: [
              {
                sourceCategoryId: 2,
                rawName: "Ganho",
                rawPath: "Impostos > Ganho",
                amount: -50,
              },
            ],
            children: [],
          },
        ],
      },
      directCategory("PESS_FUNC", -250),
      directCategory("CPV", -100, false),
      directCategory("RECEITA_FIN", 30, true, "revenue_financial"),
      directCategory("OPERATING_UNKNOWN", -50),
    ];
    report.operatingSummary.receitaOperacional = 1_000;
    report.operatingSummary.resultadoOperacional = 450;

    expect(deriveOperatingAnalysis(report)).toEqual({
      receitaRecebida: 100_000n,
      impostosOperacionais: 15_000n,
      receitaLiquida: 85_000n,
      custoTotalServico: {
        equipe: 25_000n,
        deslocamento: 0n,
        materiais: 10_000n,
        instrumentos: 0n,
        total: 35_000n,
      },
      estrutura: {
        sedeAdministrativo: 0n,
        socios: 0n,
        outros: 5_000n,
        total: 5_000n,
      },
      resultadoOperacional: 45_000n,
      margemOperacional: 45_000 / 85_000,
    });
  });

  it("uses available published outflows without filling runway gaps", () => {
    expect(deriveRunway(220_000n, [-100_000n, -100_000n])).toEqual({
      value: 2.2,
      monthsUsed: 2,
    });
    expect(deriveRunway(220_000n, [])).toEqual({
      value: null,
      monthsUsed: 0,
    });
    expect(deriveRunway(220_000n, [0n])).toEqual({
      value: null,
      monthsUsed: 1,
    });
  });

  it("builds exact rolling calendar slots across year boundaries", () => {
    expect(rollingWindowEnding(2026, 2, 4)).toEqual([
      { year: 2025, month: 11 },
      { year: 2025, month: 12 },
      { year: 2026, month: 1 },
      { year: 2026, month: 2 },
    ]);
  });
});