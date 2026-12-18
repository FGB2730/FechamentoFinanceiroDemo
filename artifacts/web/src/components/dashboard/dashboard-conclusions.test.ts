import { expect, test, describe } from "vitest";
import {
  getFaturamentoHeroConclusion,
  getServicosProdutosConclusion,
  getCustoEstruturaConclusion,
  getRollingMargemConclusion,
  getFaturamentoReceitaConclusion,
  getResultadoCaixaConclusion,
} from "./dashboard-conclusions";

describe("Dashboard Conclusions", () => {
  test("getFaturamentoHeroConclusion returns null on zero data", () => {
    const data = { faturamentoSeries: [] } as any;
    expect(getFaturamentoHeroConclusion(data)).toBeNull();

    const nonPositiveReference = {
      faturamentoSeries: [
        { selectedYearTotal: "100.00", previousYearTotal: "-10.00" },
      ],
    } as any;
    expect(getFaturamentoHeroConclusion(nonPositiveReference)).toBeNull();
  });

  test("getServicosProdutosConclusion calculates correctly", () => {
    const data = {
      billingBreakdown: {
        servicos: { value: "800.00" },
        produtos: { value: "200.00" },
      },
    } as any;
    expect(getServicosProdutosConclusion(data)).toBe(
      "Os serviços representam 80,0% do faturamento.",
    );
  });

  test("getServicosProdutosConclusion never overstates a high share", () => {
    const data = {
      billingBreakdown: {
        servicos: { value: "951.00" },
        produtos: { value: "49.00" },
      },
    } as any;

    expect(getServicosProdutosConclusion(data)).toBe(
      "Os serviços representam 95,1% do faturamento.",
    );
  });

  test("getCustoEstruturaConclusion calculates correctly", () => {
    const data = {
      operatingAnalysis: {
        receitaLiquida: "1000.00",
        custoTotalServico: { total: "400.00" },
        estrutura: { total: "200.00" },
      },
    } as any;
    expect(getCustoEstruturaConclusion(data)).toBe(
      "O Custo Total do Serviço consumiu 40,0% da Receita Líquida, enquanto a Estrutura representou 20,0%.",
    );
  });

  test("getRollingMargemConclusion formats correctly", () => {
    const data = {
      rollingMarginAverage: 0.123,
    } as any;
    expect(getRollingMargemConclusion(data)).toBe(
      "A margem operacional média da janela de 12 meses encontra-se em 12,3%.",
    );
  });

  test("getFaturamentoReceitaConclusion calculates correctly", () => {
    const data = {
      rollingSeries: [
        { values: { faturamento: "1000", receitaRecebida: "900" } },
        { values: { faturamento: "2000", receitaRecebida: "2100" } },
      ],
    } as any;
    expect(getFaturamentoReceitaConclusion(data)).toBe(
      "Nos 2 meses analisados, a receita recebida equivale a 100,0% do que foi faturado.",
    );
  });

  test("getResultadoCaixaConclusion counts positive months", () => {
    const data = {
      rollingSeries: [
        { values: { resultadoOperacional: "100", geracaoCaixa: "-50" } },
        { values: { resultadoOperacional: "-10", geracaoCaixa: "20" } },
        { values: { resultadoOperacional: "200", geracaoCaixa: "150" } },
      ],
    } as any;
    expect(getResultadoCaixaConclusion(data)).toBe(
      "Dos 3 meses analisados, o resultado operacional foi positivo em 2 e a geração de caixa em 2.",
    );
  });
});
