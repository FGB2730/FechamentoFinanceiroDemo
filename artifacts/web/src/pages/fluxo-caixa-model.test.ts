import { describe, expect, it } from "vitest";
import {
  buildLeftBlock,
  buildLeftBlockFromOperatingAnalysis,
  buildRightBlock,
  formatDecimalPct,
  formatPct,
  toCents,
} from "./fluxo-caixa-model";

describe("Fluxo de Caixa Model", () => {
  it("suppresses percentages when net revenue is <= 0", () => {
    expect(formatPct(5000, 0)).toBeNull();
    expect(formatPct(5000, -1000)).toBeNull();
    expect(formatPct(5000, 10000)).toBe("50,0%");
    expect(formatDecimalPct(null)).toBeNull();
    expect(formatDecimalPct(0.337664)).toBe("33,8%");
  });

  it("maps the shared backend analysis without redefining the margin", () => {
    const left = buildLeftBlockFromOperatingAnalysis({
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
    });

    expect(left.receitaLiquida).toBe(15_542_721);
    expect(left.deliveryTotal).toBe(-9_398_553);
    expect(left.margemContribuicao).toBe(6_144_168);
    expect(left.structureTotal).toBe(-895_949);
    expect(left.resultadoOperacional).toBe(5_248_219);
  });

  it("builds the left block and matches the expected values (July-style)", () => {
    const categories = [
      { code: "RECEITA", amount: 183004.47, affectsOperatingResult: true },
      { code: "IMP", amount: -27577.26, affectsOperatingResult: true },
      { code: "PESS_FUNC", amount: -44822.03, affectsOperatingResult: true },
      { code: "VIAG", amount: -18985.93, affectsOperatingResult: true },
      { code: "CPV", amount: -25400.19, affectsOperatingResult: true },
      { code: "SERV", amount: -4777.38, affectsOperatingResult: true },
      { code: "DESP_ADM", amount: -6141.63, affectsOperatingResult: true },
      { code: "SOCIOS", amount: -2817.86, affectsOperatingResult: true },
    ];

    const left = buildLeftBlock(categories);

    expect(left.receitaLiquida).toBe(15542721);
    expect(left.margemContribuicao).toBe(6144168);
    expect(left.resultadoOperacional).toBe(5248219);
  });

  it("handles negative result and unknown operational roots", () => {
    const categories = [
      { code: "RECEITA", amount: 1000.0, affectsOperatingResult: true },
      { code: "UNKNOWN_OP", amount: -1500.0, affectsOperatingResult: true },
    ];

    const left = buildLeftBlock(categories);

    expect(left.receitaLiquida).toBe(100000);
    expect(left.deliveryTotal).toBe(0);
    expect(left.margemContribuicao).toBe(100000);
    expect(left.outrosCustos).toBe(-150000);
    expect(left.structureTotal).toBe(-150000);
    expect(left.resultadoOperacional).toBe(-50000);
  });

  it("respects descendant classification while grouping by root code", () => {
    const categories = [
      {
        code: "RECEITA",
        name: "Receita",
        amount: 1000,
        affectsOperatingResult: true,
        children: [],
        sourceBreakdown: [{ amount: 1000 }],
      },
      {
        code: "IMP",
        name: "Impostos",
        amount: -110,
        affectsOperatingResult: true,
        sourceBreakdown: [{ amount: -100 }],
        children: [
          {
            code: "IMP_MULTA",
            name: "Multa tributária",
            amount: -10,
            affectsOperatingResult: false,
            children: [],
            sourceBreakdown: [{ amount: -10 }],
          },
        ],
      },
    ];

    const left = buildLeftBlock(categories);
    const right = buildRightBlock(categories, left.resultadoOperacional);

    expect(left.impostos).toBe(-10000);
    expect(left.resultadoOperacional).toBe(90000);
    expect(right.lines).toEqual([
      {
        code: "IMP",
        name: "Impostos",
        amount: -1000,
        explanation: "Movimento fora da operação recorrente.",
      },
    ]);
    expect(right.variacaoCaixa).toBe(89000);
  });

  it("counts nested real-estate CapEx once in the cash bridge, outside the operating result", () => {
    const categories = [
      {
        code: "RECEITA",
        name: "Receita operacional",
        amount: 1000,
        affectsOperatingResult: true,
        children: [],
        sourceBreakdown: [{ amount: 1000 }],
      },
      {
        code: "CAPEX",
        name: "CAPEX / Imobilizado",
        amount: -32831.96,
        affectsOperatingResult: false,
        sourceBreakdown: [],
        children: [
          {
            code: "CAPEX_IMOV",
            name: "Imóveis / Sede",
            amount: -32831.96,
            affectsOperatingResult: false,
            sourceBreakdown: [],
            children: [
              {
                code: "CAPEX_IMOV_TER",
                name: "Terreno",
                amount: -32831.96,
                affectsOperatingResult: false,
                children: [],
                sourceBreakdown: [{ amount: -32831.96 }],
              },
              {
                code: "CAPEX_IMOV_OBR",
                name: "Construção / Obras da Sede",
                amount: 0,
                affectsOperatingResult: false,
                children: [],
                sourceBreakdown: [],
              },
            ],
          },
        ],
      },
    ];

    const left = buildLeftBlock(categories);
    const right = buildRightBlock(categories, left.resultadoOperacional);

    expect(left.resultadoOperacional).toBe(100000);
    expect(right.lines).toEqual([
      {
        code: "CAPEX",
        name: "Compra de instrumentos, veículos e imóveis",
        amount: -3283196,
        explanation: "Virou patrimônio. O dinheiro saiu, o bem ficou.",
      },
    ]);
    expect(right.variacaoCaixa).toBe(100000 - 3283196);
  });

  it("mirrors the backend root-code classification overrides", () => {
    const categories = [
      {
        code: "RECEITA",
        name: "Receita operacional",
        amount: 1000,
        affectsOperatingResult: true,
        sourceBreakdown: [{ amount: 900 }],
        children: [
          {
            code: "RECEITA_OUTRA",
            name: "Outra receita",
            amount: 100,
            affectsOperatingResult: false,
            children: [],
            sourceBreakdown: [{ amount: 100 }],
          },
        ],
      },
      {
        code: "CPV",
        name: "Custo de produtos vendidos",
        amount: -100,
        affectsOperatingResult: true,
        sourceBreakdown: [],
        children: [
          {
            code: "CPV_OUTRO",
            name: "Outro material",
            amount: -100,
            affectsOperatingResult: false,
            children: [],
            sourceBreakdown: [{ amount: -100 }],
          },
        ],
      },
      {
        code: "RECEITA_FIN",
        name: "Receita financeira",
        amount: 50,
        affectsOperatingResult: false,
        sourceBreakdown: [],
        children: [
          {
            code: "RECEITA_FIN_OUTRA",
            name: "Outro rendimento",
            amount: 50,
            affectsOperatingResult: true,
            children: [],
            sourceBreakdown: [{ amount: 50 }],
          },
        ],
      },
    ];

    const left = buildLeftBlock(categories);
    const right = buildRightBlock(categories, left.resultadoOperacional);

    expect(left.receitaRecebida).toBe(100000);
    expect(left.materiais).toBe(-10000);
    expect(left.resultadoOperacional).toBe(90000);
    expect(right.lines).toEqual([
      {
        code: "RECEITA_FIN",
        name: "Receita financeira",
        amount: 5000,
        explanation: "Rendimento de aplicação. Não vem da operação.",
      },
    ]);
    expect(right.variacaoCaixa).toBe(95000);
  });

  it("builds the right block and sums correctly (closes to variação)", () => {
    const categories = [
      {
        code: "DISTRIB",
        name: "Distrib",
        amount: -1000.0,
        affectsOperatingResult: false,
      },
      {
        code: "MOV_INV",
        name: "Inv",
        amount: 500.0,
        affectsOperatingResult: false,
      },
      {
        code: "MOV_INV_NEG",
        name: "Inv",
        amount: -500.0,
        affectsOperatingResult: false,
      }, // Should test label flip? The flip is by line amount. Wait, MOV_INV uses amount.
      {
        code: "MOV_INV",
        name: "Inv",
        amount: -200.0,
        affectsOperatingResult: false,
      },
      {
        code: "UNKNOWN_NONOP",
        name: "Weird",
        amount: 300.0,
        affectsOperatingResult: false,
      },
      {
        code: "ZERO_CAT",
        name: "Zero",
        amount: 0,
        affectsOperatingResult: false,
      },
    ];

    const right = buildRightBlock(categories, 50000); // 500.00 BRL
    expect(right.variacaoCaixa).toBe(
      50000 - 100000 + 50000 - 50000 - 20000 + 30000,
    );

    const movInvPos = right.lines.find((l) => l.amount === 50000);
    expect(movInvPos?.name).toBe("Aplicações resgatadas");

    const movInvNeg = right.lines.find((l) => l.amount === -20000);
    expect(movInvNeg?.name).toBe("Aplicações feitas");

    // Zero is hidden
    expect(right.lines.find((l) => l.code === "ZERO_CAT")).toBeUndefined();

    // Unknown non-operating
    const unknown = right.lines.find((l) => l.code === "UNKNOWN_NONOP");
    expect(unknown?.name).toBe("Weird");
    expect(unknown?.explanation).toBe("Movimento fora da operação recorrente.");
  });
});
