import type { DashboardKpisResponse } from "@workspace/api-client-react";

export function getFaturamentoHeroConclusion(
  data: DashboardKpisResponse,
): string | null {
  let selYtd = 0;
  let prevYtd = 0;
  let count = 0;
  data.faturamentoSeries.forEach((s) => {
    if (s.selectedYearTotal != null && s.previousYearTotal != null) {
      selYtd += Number(s.selectedYearTotal);
      prevYtd += Number(s.previousYearTotal);
      count++;
    }
  });
  if (count === 0 || prevYtd <= 0) return null;
  const pct = ((selYtd - prevYtd) / prevYtd) * 100;
  const direction =
    pct > 0 ? "crescimento" : pct < 0 ? "queda" : "estabilidade";
  return `Considerando os ${count} meses com dados comparáveis, houve ${direction} de ${Math.abs(pct).toFixed(1).replace(".", ",")}% em relação ao ano anterior.`;
}

export function getServicosProdutosConclusion(
  data: DashboardKpisResponse,
): string | null {
  const srv = Number(data.billingBreakdown.servicos.value || 0);
  const prd = Number(data.billingBreakdown.produtos.value || 0);
  const total = srv + prd;
  if (total <= 0) return null;
  const srvPct = (srv / total) * 100;
  return `Os serviços representam ${srvPct.toFixed(1).replace(".", ",")}% do faturamento.`;
}

export function getCustoEstruturaConclusion(
  data: DashboardKpisResponse,
): string | null {
  const rl = Number(data.operatingAnalysis.receitaLiquida);
  if (rl <= 0) return null;
  const custo = Number(data.operatingAnalysis.custoTotalServico.total);
  const est = Number(data.operatingAnalysis.estrutura.total);
  const custoPct = (custo / rl) * 100;
  const estPct = (est / rl) * 100;
  return `O Custo Total do Serviço consumiu ${custoPct.toFixed(1).replace(".", ",")}% da Receita Líquida, enquanto a Estrutura representou ${estPct.toFixed(1).replace(".", ",")}%.`;
}

export function getRollingMargemConclusion(
  data: DashboardKpisResponse,
): string | null {
  if (data.rollingMarginAverage == null) return null;
  const avg = (data.rollingMarginAverage * 100).toFixed(1).replace(".", ",");
  return `A margem operacional média da janela de 12 meses encontra-se em ${avg}%.`;
}

export function getFaturamentoReceitaConclusion(
  data: DashboardKpisResponse,
): string | null {
  const valid = data.rollingSeries.filter(
    (s) => s.values?.faturamento != null && s.values?.receitaRecebida != null,
  );
  if (valid.length === 0) return null;
  let totalFat = 0;
  let totalRec = 0;
  valid.forEach((s) => {
    totalFat += Number(s.values!.faturamento!);
    totalRec += Number(s.values!.receitaRecebida!);
  });
  if (totalFat <= 0) return null;
  const ratio = (totalRec / totalFat) * 100;
  return `Nos ${valid.length} meses analisados, a receita recebida equivale a ${ratio.toFixed(1).replace(".", ",")}% do que foi faturado.`;
}

export function getResultadoCaixaConclusion(
  data: DashboardKpisResponse,
): string | null {
  const valid = data.rollingSeries.filter(
    (s) =>
      s.values?.resultadoOperacional != null && s.values?.geracaoCaixa != null,
  );
  if (valid.length === 0) return null;
  let resultPos = 0;
  let caixaPos = 0;
  valid.forEach((s) => {
    if (Number(s.values!.resultadoOperacional) > 0) resultPos++;
    if (Number(s.values!.geracaoCaixa) > 0) caixaPos++;
  });
  return `Dos ${valid.length} meses analisados, o resultado operacional foi positivo em ${resultPos} e a geração de caixa em ${caixaPos}.`;
}
