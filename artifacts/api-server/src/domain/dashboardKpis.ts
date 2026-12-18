import type {
  CashflowCategoryNode,
  CashflowReport,
} from "../lib/cashflowReport";

export interface DashboardCoreValues {
  faturamento: bigint | null;
  receitaRecebida: bigint;
  resultadoOperacional: bigint;
  geracaoCaixa: bigint;
  saldoTotal: bigint;
  resultadoGerencial: bigint;
}

export interface DashboardMonthlyAnalyticsValues {
  faturamento: bigint | null;
  receitaRecebida: bigint;
  receitaLiquida: bigint;
  resultadoOperacional: bigint;
  geracaoCaixa: bigint;
  saidas: bigint;
  margemOperacional: number | null;
}

export interface DashboardOperatingAnalysisValues {
  receitaRecebida: bigint;
  impostosOperacionais: bigint;
  receitaLiquida: bigint;
  custoTotalServico: {
    equipe: bigint;
    deslocamento: bigint;
    materiais: bigint;
    instrumentos: bigint;
    total: bigint;
  };
  estrutura: {
    sedeAdministrativo: bigint;
    socios: bigint;
    outros: bigint;
    total: bigint;
  };
  resultadoOperacional: bigint;
  margemOperacional: number | null;
}

const SIGNED_MONEY_PATTERN = /^-?\d+(?:\.\d{1,2})?$/;
const MANAGEMENT_RESULT_CODES = new Set(["RECEITA_FIN", "DESP_FIN", "DESP_OUT"]);
type ForcedClassification = "operating" | "non-operating" | null;

export function decimalMoneyToCents(value: string): bigint {
  if (!SIGNED_MONEY_PATTERN.test(value)) {
    throw new Error(`Valor monetário inválido: ${value}`);
  }
  const negative = value.startsWith("-");
  const unsigned = negative ? value.slice(1) : value;
  const [whole, fraction = ""] = unsigned.split(".");
  const cents = BigInt(whole!) * 100n + BigInt(fraction.padEnd(2, "0"));
  return negative ? -cents : cents;
}

export function numberMoneyToCents(value: number): bigint {
  if (!Number.isFinite(value)) {
    throw new Error("Valor monetário não finito");
  }
  return BigInt(Math.round(value * 100));
}

export function centsToDecimalMoney(cents: bigint): string {
  const negative = cents < 0n;
  const magnitude = negative ? -cents : cents;
  const whole = magnitude / 100n;
  const fraction = (magnitude % 100n).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${whole}.${fraction}`;
}

export function deriveResultadoGerencial(report: CashflowReport): bigint {
  let cents = numberMoneyToCents(report.operatingSummary.resultadoOperacional);
  for (const category of report.categories) {
    if (MANAGEMENT_RESULT_CODES.has(category.code)) {
      cents += numberMoneyToCents(category.amount);
    }
  }
  return cents;
}

export function deriveCoreCashflowValues(report: CashflowReport) {
  const operatingAnalysis = deriveOperatingAnalysis(report);
  return {
    receitaRecebida: operatingAnalysis.receitaRecebida,
    resultadoOperacional: numberMoneyToCents(
      report.operatingSummary.resultadoOperacional,
    ),
    geracaoCaixa: numberMoneyToCents(report.totals.resultado),
    resultadoGerencial: deriveResultadoGerencial(report),
  };
}

export function deriveMonthlyAnalyticsValues(
  report: CashflowReport,
  faturamento: bigint | null,
): DashboardMonthlyAnalyticsValues {
  const analysis = deriveOperatingAnalysis(report);

  return {
    faturamento,
    receitaRecebida: analysis.receitaRecebida,
    receitaLiquida: analysis.receitaLiquida,
    resultadoOperacional: analysis.resultadoOperacional,
    geracaoCaixa: numberMoneyToCents(report.totals.resultado),
    saidas: numberMoneyToCents(report.totals.saidas),
    margemOperacional: analysis.margemOperacional,
  };
}

function classifyNodeAmounts(
  node: CashflowCategoryNode,
  forcedClassification: ForcedClassification,
): { operating: bigint; nonOperating: bigint } {
  const direct = node.sourceBreakdown.reduce(
    (total, item) => total + numberMoneyToCents(item.amount),
    0n,
  );
  const isOperating =
    forcedClassification == null
      ? node.affectsOperatingResult
      : forcedClassification === "operating";
  let operating = isOperating ? direct : 0n;
  let nonOperating = isOperating ? 0n : direct;

  for (const child of node.children) {
    const classified = classifyNodeAmounts(child, forcedClassification);
    operating += classified.operating;
    nonOperating += classified.nonOperating;
  }

  if (operating + nonOperating !== numberMoneyToCents(node.amount)) {
    throw new Error(
      `A categoria ${node.code} não fecha com os valores detalhados.`,
    );
  }

  return { operating, nonOperating };
}

function classifyRootAmounts(root: CashflowCategoryNode) {
  const forcedClassification: ForcedClassification =
    root.code === "RECEITA" || root.code === "CPV"
      ? "operating"
      : root.code === "RECEITA_FIN"
        ? "non-operating"
        : null;
  return classifyNodeAmounts(root, forcedClassification);
}

export function deriveOperatingAnalysis(
  report: CashflowReport,
): DashboardOperatingAnalysisValues {
  let receitaRecebida = 0n;
  let impostosAssinados = 0n;
  let equipeAssinada = 0n;
  let deslocamentoAssinado = 0n;
  let materiaisAssinados = 0n;
  let instrumentosAssinados = 0n;
  let sedeAssinada = 0n;
  let sociosAssinados = 0n;
  let outrosAssinados = 0n;

  for (const root of report.categories) {
    const amount = classifyRootAmounts(root).operating;
    if (amount === 0n) continue;
    switch (root.code) {
      case "RECEITA":
        receitaRecebida += amount;
        break;
      case "IMP":
        impostosAssinados += amount;
        break;
      case "PESS_FUNC":
        equipeAssinada += amount;
        break;
      case "VIAG":
        deslocamentoAssinado += amount;
        break;
      case "CPV":
        materiaisAssinados += amount;
        break;
      case "SERV":
        instrumentosAssinados += amount;
        break;
      case "DESP_ADM":
        sedeAssinada += amount;
        break;
      case "SOCIOS":
        sociosAssinados += amount;
        break;
      default:
        outrosAssinados += amount;
        break;
    }
  }

  const impostosOperacionais = -impostosAssinados;
  const receitaLiquida = receitaRecebida - impostosOperacionais;
  const equipe = -equipeAssinada;
  const deslocamento = -deslocamentoAssinado;
  const materiais = -materiaisAssinados;
  const instrumentos = -instrumentosAssinados;
  const custoTotalServico = equipe + deslocamento + materiais + instrumentos;
  const sedeAdministrativo = -sedeAssinada;
  const socios = -sociosAssinados;
  const outros = -outrosAssinados;
  const estrutura = sedeAdministrativo + socios + outros;
  const resultadoOperacional = numberMoneyToCents(
    report.operatingSummary.resultadoOperacional,
  );

  if (
    custoTotalServico + estrutura + resultadoOperacional !==
    receitaLiquida
  ) {
    throw new Error(
      "Custo Total do Serviço, Estrutura e Resultado não fecham com a receita líquida.",
    );
  }

  return {
    receitaRecebida,
    impostosOperacionais,
    receitaLiquida,
    custoTotalServico: {
      equipe,
      deslocamento,
      materiais,
      instrumentos,
      total: custoTotalServico,
    },
    estrutura: {
      sedeAdministrativo,
      socios,
      outros,
      total: estrutura,
    },
    resultadoOperacional,
    margemOperacional:
      receitaLiquida > 0n
        ? Number(resultadoOperacional) / Number(receitaLiquida)
        : null,
  };
}

export function serializeOperatingAnalysis(
  analysis: DashboardOperatingAnalysisValues,
) {
  return {
    receitaRecebida: centsToDecimalMoney(analysis.receitaRecebida),
    impostosOperacionais: centsToDecimalMoney(
      analysis.impostosOperacionais,
    ),
    receitaLiquida: centsToDecimalMoney(analysis.receitaLiquida),
    custoTotalServico: {
      equipe: centsToDecimalMoney(analysis.custoTotalServico.equipe),
      deslocamento: centsToDecimalMoney(
        analysis.custoTotalServico.deslocamento,
      ),
      materiais: centsToDecimalMoney(
        analysis.custoTotalServico.materiais,
      ),
      instrumentos: centsToDecimalMoney(
        analysis.custoTotalServico.instrumentos,
      ),
      total: centsToDecimalMoney(analysis.custoTotalServico.total),
    },
    estrutura: {
      sedeAdministrativo: centsToDecimalMoney(
        analysis.estrutura.sedeAdministrativo,
      ),
      socios: centsToDecimalMoney(analysis.estrutura.socios),
      outros: centsToDecimalMoney(analysis.estrutura.outros),
      total: centsToDecimalMoney(analysis.estrutura.total),
    },
    resultadoOperacional: centsToDecimalMoney(
      analysis.resultadoOperacional,
    ),
    margemOperacional: analysis.margemOperacional,
  };
}

export function deriveSaldoTotal(
  manualCashTotal: string | null,
  investmentsNet: string,
): bigint {
  if (manualCashTotal == null) {
    throw new Error(
      "Período publicado sem saldo manual completo de Caixa e Bancos.",
    );
  }
  return (
    decimalMoneyToCents(manualCashTotal) +
    decimalMoneyToCents(investmentsNet)
  );
}

export function percentageChange(
  current: bigint | null,
  comparison: bigint | null,
): number | null {
  if (current == null || comparison == null || comparison <= 0n) return null;
  return Number(current - comparison) / Number(comparison);
}

export function absoluteMoneyChange(
  current: bigint | null,
  comparison: bigint | null,
): bigint | null {
  if (current == null || comparison == null || comparison > 0n) return null;
  return current - comparison;
}

export function percentageNumberChange(
  current: number | null,
  comparison: number | null,
): number | null {
  if (current == null || comparison == null || comparison <= 0) return null;
  return (current - comparison) / comparison;
}

export function absoluteNumberChange(
  current: number | null,
  comparison: number | null,
): number | null {
  if (current == null || comparison == null || comparison > 0) return null;
  return current - comparison;
}

export function deriveRunway(
  saldoTotal: bigint,
  publishedOutflows: bigint[],
): { value: number | null; monthsUsed: number } {
  const magnitudes = publishedOutflows.map((value) =>
    value < 0n ? -value : value,
  );
  const totalOutflows = magnitudes.reduce((total, value) => total + value, 0n);
  if (magnitudes.length === 0 || totalOutflows === 0n) {
    return { value: null, monthsUsed: magnitudes.length };
  }
  return {
    value:
      Number(saldoTotal * BigInt(magnitudes.length)) /
      Number(totalOutflows),
    monthsUsed: magnitudes.length,
  };
}

export function rollingWindowEnding(
  year: number,
  month: number,
  length: number,
): Array<{ year: number; month: number }> {
  return Array.from({ length }, (_, index) => {
    const offset = length - index - 1;
    const zeroBased = year * 12 + (month - 1) - offset;
    return {
      year: Math.floor(zeroBased / 12),
      month: (zeroBased % 12) + 1,
    };
  });
}

export function previousMonth(year: number, month: number) {
  return month === 1
    ? { year: year - 1, month: 12 }
    : { year, month: month - 1 };
}