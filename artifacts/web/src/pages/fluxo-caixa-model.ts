export interface CashflowRootSummaryInput {
  code: string;
  name: string;
  amount: number;
  affectsOperatingResult: boolean;
  children?: CashflowRootSummaryInput[];
  sourceBreakdown?: Array<{ amount: number }>;
}

export interface LeftBlockModel {
  receitaRecebida: number;
  impostos: number;
  receitaLiquida: number;

  equipeTecnica: number;
  deslocamento: number;
  materiais: number;
  instrumentos: number;
  deliveryTotal: number;

  margemContribuicao: number;

  sede: number;
  socios: number;
  outrosCustos: number;
  structureTotal: number;

  resultadoOperacional: number;
}

export interface OperatingAnalysisInput {
  receitaRecebida: string;
  impostosOperacionais: string;
  receitaLiquida: string;
  custoTotalServico: {
    equipe: string;
    deslocamento: string;
    materiais: string;
    instrumentos: string;
    total: string;
  };
  estrutura: {
    sedeAdministrativo: string;
    socios: string;
    outros: string;
    total: string;
  };
  resultadoOperacional: string;
  margemOperacional: number | null;
}

export interface RightBlockLine {
  code: string;
  name: string;
  amount: number;
  explanation: string;
}

export interface RightBlockModel {
  resultadoOperacional: number;
  lines: RightBlockLine[];
  variacaoCaixa: number;
}

export function toCents(val: number): number {
  return Math.round(val * 100);
}

export function fromCents(val: number): number {
  return val / 100;
}

export function formatPct(valCents: number, baseCents: number): string | null {
  if (baseCents <= 0) return null;
  return (
    ((valCents / baseCents) * 100).toLocaleString("pt-BR", {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }) + "%"
  );
}

export function formatDecimalPct(value: number | null): string | null {
  if (value == null) return null;
  return (
    (value * 100).toLocaleString("pt-BR", {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }) + "%"
  );
}

export function buildLeftBlockFromOperatingAnalysis(
  analysis: OperatingAnalysisInput,
): LeftBlockModel {
  const receitaRecebida = toCents(Number(analysis.receitaRecebida));
  const impostos = -toCents(Number(analysis.impostosOperacionais));
  const receitaLiquida = toCents(Number(analysis.receitaLiquida));
  const equipeTecnica = -toCents(Number(analysis.custoTotalServico.equipe));
  const deslocamento = -toCents(
    Number(analysis.custoTotalServico.deslocamento),
  );
  const materiais = -toCents(Number(analysis.custoTotalServico.materiais));
  const instrumentos = -toCents(
    Number(analysis.custoTotalServico.instrumentos),
  );
  const deliveryTotal = -toCents(Number(analysis.custoTotalServico.total));
  const margemContribuicao = receitaLiquida + deliveryTotal;
  const sede = -toCents(Number(analysis.estrutura.sedeAdministrativo));
  const socios = -toCents(Number(analysis.estrutura.socios));
  const outrosCustos = -toCents(Number(analysis.estrutura.outros));
  const structureTotal = -toCents(Number(analysis.estrutura.total));
  const resultadoOperacional = toCents(Number(analysis.resultadoOperacional));

  if (margemContribuicao + structureTotal !== resultadoOperacional) {
    throw new Error(
      "A análise operacional compartilhada não fecha em centavos.",
    );
  }

  return {
    receitaRecebida,
    impostos,
    receitaLiquida,
    equipeTecnica,
    deslocamento,
    materiais,
    instrumentos,
    deliveryTotal,
    margemContribuicao,
    sede,
    socios,
    outrosCustos,
    structureTotal,
    resultadoOperacional,
  };
}

type ForcedClassification = "operating" | "non-operating" | null;

function classifyNodeAmounts(
  node: CashflowRootSummaryInput,
  forcedClassification: ForcedClassification,
): {
  operatingCents: number;
  nonOperatingCents: number;
} {
  const hasTreeShape =
    node.children !== undefined || node.sourceBreakdown !== undefined;
  const directBreakdown = node.sourceBreakdown ?? [];
  const children = node.children ?? [];
  const directCents =
    directBreakdown.length > 0
      ? directBreakdown.reduce((total, item) => total + toCents(item.amount), 0)
      : children.length === 0
        ? toCents(node.amount)
        : 0;
  const isOperating =
    forcedClassification == null
      ? node.affectsOperatingResult
      : forcedClassification === "operating";
  let operatingCents = isOperating ? directCents : 0;
  let nonOperatingCents = isOperating ? 0 : directCents;

  for (const child of children) {
    const classified = classifyNodeAmounts(child, forcedClassification);
    operatingCents += classified.operatingCents;
    nonOperatingCents += classified.nonOperatingCents;
  }

  if (
    hasTreeShape &&
    operatingCents + nonOperatingCents !== toCents(node.amount)
  ) {
    throw new Error(
      `A categoria ${node.code} não fecha com os valores detalhados.`,
    );
  }

  return { operatingCents, nonOperatingCents };
}

function classifyRootAmounts(root: CashflowRootSummaryInput) {
  const forcedClassification: ForcedClassification =
    root.code === "RECEITA" || root.code === "CPV"
      ? "operating"
      : root.code === "RECEITA_FIN"
        ? "non-operating"
        : null;
  return classifyNodeAmounts(root, forcedClassification);
}

export function buildLeftBlock(
  categories: CashflowRootSummaryInput[],
): LeftBlockModel {
  let receitaRecebida = 0;
  let impostos = 0;
  let equipeTecnica = 0;
  let deslocamento = 0;
  let materiais = 0;
  let instrumentos = 0;
  let sede = 0;
  let socios = 0;
  let outrosCustos = 0;

  for (const cat of categories) {
    const cents = classifyRootAmounts(cat).operatingCents;
    if (cents === 0) continue;
    switch (cat.code) {
      case "RECEITA":
        receitaRecebida += cents;
        break;
      case "IMP":
        impostos += cents;
        break;
      case "PESS_FUNC":
        equipeTecnica += cents;
        break;
      case "VIAG":
        deslocamento += cents;
        break;
      case "CPV":
        materiais += cents;
        break;
      case "SERV":
        instrumentos += cents;
        break;
      case "DESP_ADM":
        sede += cents;
        break;
      case "SOCIOS":
        socios += cents;
        break;
      default:
        outrosCustos += cents;
        break;
    }
  }

  const receitaLiquida = receitaRecebida + impostos;
  const deliveryTotal = equipeTecnica + deslocamento + materiais + instrumentos;
  const margemContribuicao = receitaLiquida + deliveryTotal;
  const structureTotal = sede + socios + outrosCustos;
  const resultadoOperacional = margemContribuicao + structureTotal;

  return {
    receitaRecebida,
    impostos,
    receitaLiquida,
    equipeTecnica,
    deslocamento,
    materiais,
    instrumentos,
    deliveryTotal,
    margemContribuicao,
    sede,
    socios,
    outrosCustos,
    structureTotal,
    resultadoOperacional,
  };
}

export function buildRightBlock(
  categories: CashflowRootSummaryInput[],
  resultadoOperacionalCents: number,
): RightBlockModel {
  const lines: RightBlockLine[] = [];
  let sumMovements = 0;

  for (const cat of categories) {
    const cents = classifyRootAmounts(cat).nonOperatingCents;
    if (cents === 0) continue;

    sumMovements += cents;

    let name = cat.name;
    let explanation = "Movimento fora da operação recorrente.";

    switch (cat.code) {
      case "DISTRIB":
        name = "Distribuição de lucros";
        explanation = "Foi para os sócios. Não é custo da empresa.";
        break;
      case "CAPEX":
        name = "Compra de instrumentos, veículos e imóveis";
        explanation = "Virou patrimônio. O dinheiro saiu, o bem ficou.";
        break;
      case "MOV_INV":
        name = cents > 0 ? "Aplicações resgatadas" : "Aplicações feitas";
        explanation =
          "Dinheiro indo ou voltando das aplicações. Positivo significa que voltou para a conta.";
        break;
      case "EMP_FIN":
        name = "Parcelas de empréstimo";
        explanation = "Reduz dívida, não é despesa do mês.";
        break;
      case "DESP_FIN":
        name = "Tarifas e juros bancários";
        explanation = "Custo do banco, fora da operação.";
        break;
      case "RECEITA_FIN":
        name = "Receita financeira";
        explanation = "Rendimento de aplicação. Não vem da operação.";
        break;
      case "DESP_OUT":
        name = "Outras movimentações";
        explanation = "Movimentos que não pertencem à operação recorrente.";
        break;
      case "TRANSF":
        name = "Transferências entre bancos";
        explanation =
          "Dinheiro trocando de conta. Entra de um lado e sai do outro.";
        break;
    }

    lines.push({
      code: cat.code,
      name,
      amount: cents,
      explanation,
    });
  }

  return {
    resultadoOperacional: resultadoOperacionalCents,
    lines,
    variacaoCaixa: resultadoOperacionalCents + sumMovements,
  };
}
