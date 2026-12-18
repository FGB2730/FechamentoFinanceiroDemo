import { useState, useMemo } from "react";
import {
  getGetCashflowReportQueryKey,
  useGetCashflowReport,
  type CashflowCategoryNode,
} from "@workspace/api-client-react";
import {
  TrendingUp,
  TrendingDown,
  Minus,
  Wallet,
  ChevronRight,
  ChevronDown,
  AlertTriangle,
  Info,
  CircleDollarSign,
  InfoIcon,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { usePeriod } from "@/contexts/period-context";
import { formatBRL, formatYearMonthPt } from "@/lib/format";
import {
  buildLeftBlockFromOperatingAnalysis,
  buildRightBlock,
  formatDecimalPct,
  formatPct,
  fromCents,
  toCents,
  type LeftBlockModel,
  type RightBlockModel,
} from "./fluxo-caixa-model";

type CategoryNode = CashflowCategoryNode;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function amountColor(amount: number, neutral = false): string {
  if (neutral) return "text-foreground";
  if (amount > 0) return "text-emerald-600 dark:text-emerald-500";
  if (amount < 0) return "text-destructive";
  return "text-muted-foreground";
}

function amountColorCents(amount: number, neutral = false): string {
  if (neutral) return "text-foreground";
  if (amount > 0) return "text-emerald-600 dark:text-emerald-500";
  if (amount < 0) return "text-destructive";
  return "text-muted-foreground";
}

function kindLabel(kind: string): string {
  const labels: Record<string, string> = {
    revenue: "Receita",
    revenue_financial: "Receita Fin.",
    expense: "Despesa",
    capex: "CAPEX",
    investment_movement: "Investimento",
    bank_transfer: "Transferência",
    profit_distribution: "Distrib. Lucros",
  };
  return labels[kind] ?? kind;
}

function kindBadgeVariant(
  kind: string,
): "default" | "secondary" | "outline" | "destructive" {
  if (kind === "revenue" || kind === "revenue_financial") return "default";
  if (
    kind === "capex" ||
    kind === "investment_movement" ||
    kind === "bank_transfer"
  )
    return "outline";
  return "secondary";
}

function hasNonZero(node: CategoryNode): boolean {
  if (node.amount !== 0) return true;
  return node.children.some(hasNonZero);
}

// ---------------------------------------------------------------------------
// KPI Card
// ---------------------------------------------------------------------------

function KpiCard({
  label,
  amount,
  subline,
  icon: Icon,
}: {
  label: string;
  amount: number | null;
  subline: React.ReactNode;
  icon: React.ElementType;
}) {
  return (
    <Card className="flex flex-col shadow-sm border-border/60">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">
          {label}
        </CardTitle>
        <Icon className="h-4 w-4 text-muted-foreground" />
      </CardHeader>
      <CardContent>
        {amount == null ? (
          <span className="text-2xl font-semibold text-muted-foreground">
            —
          </span>
        ) : (
          <span
            className={`text-2xl font-semibold tracking-tight text-foreground`}
          >
            {formatBRL(amount)}
          </span>
        )}
        <p className="text-xs text-muted-foreground mt-1.5">{subline}</p>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Model Views
// ---------------------------------------------------------------------------

function LeftBlockView({ model }: { model: LeftBlockModel }) {
  const { receitaLiquida } = model;

  const renderRow = (
    label: string,
    amount: number,
    options: { bold?: boolean; showPct?: boolean; absolutePct?: boolean } = {},
  ) => {
    const { bold = false, showPct = false, absolutePct = false } = options;
    const pct = showPct
      ? formatPct(absolutePct ? Math.abs(amount) : amount, receitaLiquida)
      : null;
    return (
      <div
        className={`flex justify-between items-center py-1 ${bold ? "font-semibold mt-1" : ""}`}
      >
        <span className="text-sm">{label}</span>
        <div className="flex items-center gap-4">
          {pct && (
            <span className="text-xs text-muted-foreground w-12 text-right">
              {pct}
            </span>
          )}
          <span
            className={`text-sm tabular-nums w-28 text-right ${bold ? "" : amountColorCents(amount)}`}
          >
            {formatBRL(fromCents(amount))}
          </span>
        </div>
      </div>
    );
  };
  const contributionPerHundred =
    Math.round((model.margemContribuicao / model.receitaLiquida) * 1_000) / 10;

  return (
    <Card className="flex flex-col shadow-sm border-border/60 h-full">
      <CardHeader className="pb-4">
        <CardTitle className="text-base font-semibold">
          Resultado operacional
        </CardTitle>
        <CardDescription>
          O que a certificação gerou. Percentuais sobre a receita líquida.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col flex-1 space-y-4">
        <div className="space-y-0.5">
          {renderRow("Receita recebida", model.receitaRecebida)}
          {renderRow("Impostos sobre a receita", model.impostos)}
          <Separator className="my-2" />
          {renderRow("Receita líquida", model.receitaLiquida, { bold: true })}
        </div>

        <div className="space-y-0.5">
          <p className="text-sm font-semibold mb-1">Custo Total do Serviço</p>
          <p className="text-xs text-muted-foreground mb-2">
            Cresce quando você certifica mais. É o custo de pôr equipe em campo.
          </p>
          {renderRow("Equipe técnica", model.equipeTecnica)}
          {renderRow("Deslocamento e frota", model.deslocamento)}
          {renderRow("Materiais e filtros", model.materiais)}
          {renderRow("Instrumentos e apoio técnico", model.instrumentos)}
          {renderRow("Total", model.deliveryTotal, {
            bold: true,
            showPct: true,
            absolutePct: true,
          })}
        </div>

        <Separator className="my-1" />

        <div className="bg-muted/30 p-3 rounded-md border border-border/50">
          {renderRow("Margem de contribuição", model.margemContribuicao, {
            bold: true,
            showPct: true,
          })}
          {model.receitaLiquida > 0 && (
            <p className="text-xs text-muted-foreground mt-2 border-l-2 border-primary pl-2">
              Sobra {formatBRL(contributionPerHundred)} de cada R$ 100 líquidos
              para pagar a estrutura. É o número que diz se o preço do laudo
              está certo.
            </p>
          )}
        </div>

        <div className="space-y-0.5">
          <p className="text-sm font-semibold mb-1 mt-2">Estrutura</p>
          <p className="text-xs text-muted-foreground mb-2">
            Existe mesmo num mês sem serviço nenhum.
          </p>
          {renderRow("Sede e administrativo", model.sede)}
          {renderRow("Sócios", model.socios)}
          {model.outrosCustos !== 0 &&
            renderRow("Outros custos operacionais", model.outrosCustos)}
        </div>

        <Separator className="my-1" />

        <div className="pb-2">
          {renderRow("Resultado operacional", model.resultadoOperacional, {
            bold: true,
            showPct: true,
          })}
        </div>

        <div className="mt-auto pt-4 text-xs text-muted-foreground">
          A folha aparece inteira como custo de entrega. Quando separarmos
          técnicos de administrativo, parte migra para estrutura e a margem de
          contribuição sobe.
        </div>
      </CardContent>
    </Card>
  );
}

function RightBlockView({
  model,
  monthName,
  closingBalance,
}: {
  model: RightBlockModel;
  monthName: string;
  closingBalance: number | null;
}) {
  const opVerb = model.resultadoOperacional >= 0 ? "gerou" : "consumiu";
  const caixaVerb = model.variacaoCaixa >= 0 ? "cresceu" : "encolheu";

  return (
    <Card className="flex flex-col shadow-sm border-border/60 h-full">
      <CardHeader className="pb-4">
        <CardTitle className="text-base font-semibold">
          Para onde foi o resultado
        </CardTitle>
        <CardDescription>
          A operação {opVerb}{" "}
          {formatBRL(Math.abs(fromCents(model.resultadoOperacional)))}, mas o
          caixa {caixaVerb}{" "}
          {formatBRL(Math.abs(fromCents(model.variacaoCaixa)))}.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col flex-1">
        <div className="space-y-4">
          <div className="flex justify-between items-center py-1 font-semibold">
            <span className="text-sm">Resultado operacional</span>
            <span className="text-sm tabular-nums text-right">
              {formatBRL(fromCents(model.resultadoOperacional))}
            </span>
          </div>

          {model.lines.map((line, index) => (
            <div key={`${line.code}-${index}`} className="py-1">
              <div className="flex justify-between items-center">
                <span className="text-sm">{line.name}</span>
                <span
                  className={`text-sm tabular-nums text-right ${amountColorCents(line.amount)}`}
                >
                  {formatBRL(fromCents(line.amount))}
                </span>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                {line.explanation}
              </p>
            </div>
          ))}

          <Separator className="my-2" />

          <div className="flex justify-between items-center py-1 font-semibold">
            <span className="text-sm">Variação de caixa</span>
            <span className="text-sm tabular-nums text-right">
              {formatBRL(fromCents(model.variacaoCaixa))}
            </span>
          </div>
        </div>

        <div className="mt-auto pt-6 text-xs text-muted-foreground text-right">
          Saldo em conta no fim de {monthName.toLowerCase()}:{" "}
          {closingBalance == null ? "—" : formatBRL(closingBalance)}
        </div>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Category tree row
// ---------------------------------------------------------------------------

interface RowProps {
  node: CategoryNode;
  depth: number;
  expandedIds: Set<number>;
  onToggle: (id: number) => void;
  totalEntradas: number;
}

function CategoryRow({
  node,
  depth,
  expandedIds,
  onToggle,
  totalEntradas,
}: RowProps) {
  const isExpanded = expandedIds.has(node.managerialCategoryId);
  const hasChildren = node.children.some(hasNonZero);
  const hasBreakdown = node.sourceBreakdown.length > 0;
  const isExpandable = hasChildren || hasBreakdown;

  if (!hasNonZero(node)) return null;

  const pct =
    totalEntradas > 0 && node.amount !== 0
      ? Math.abs((node.amount / totalEntradas) * 100).toFixed(1) + "%"
      : null;

  return (
    <>
      <tr
        className={`border-b transition-colors hover:bg-muted/40 ${depth === 0 ? "bg-muted/20" : ""}`}
      >
        <td
          className="py-2 pr-4"
          style={{ paddingLeft: `${16 + depth * 20}px` }}
        >
          <button
            className="flex items-center gap-1.5 text-left w-full"
            onClick={() => isExpandable && onToggle(node.managerialCategoryId)}
            disabled={!isExpandable}
          >
            {isExpandable ? (
              isExpanded ? (
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              )
            ) : (
              <span className="w-3.5" />
            )}
            <span
              className={`text-sm ${depth === 0 ? "font-semibold" : "font-normal"}`}
            >
              {node.name}
            </span>
          </button>
        </td>
        <td
          className={`py-2 px-4 text-sm text-right tabular-nums ${amountColor(node.amount)}`}
        >
          {node.amount !== 0 ? (
            formatBRL(node.amount)
          ) : (
            <span className="text-muted-foreground">—</span>
          )}
        </td>
        <td className="py-2 px-4 text-sm text-right text-muted-foreground tabular-nums">
          {pct ?? ""}
        </td>
        <td className="py-2 px-4 text-center">
          <Badge variant={kindBadgeVariant(node.kind)} className="text-xs">
            {kindLabel(node.kind)}
          </Badge>
        </td>
        <td className="py-2 px-4 text-center text-xs text-muted-foreground">
          {node.affectsOperatingResult ? (
            <span className="text-emerald-600 dark:text-emerald-500 font-medium">
              Sim
            </span>
          ) : (
            <span className="text-muted-foreground">Não</span>
          )}
        </td>
      </tr>

      {isExpanded &&
        hasChildren &&
        node.children
          .filter(hasNonZero)
          .map((child) => (
            <CategoryRow
              key={child.managerialCategoryId}
              node={child}
              depth={depth + 1}
              expandedIds={expandedIds}
              onToggle={onToggle}
              totalEntradas={totalEntradas}
            />
          ))}

      {isExpanded && hasBreakdown && (
        <>
          {node.sourceBreakdown.map((item) => (
            <tr key={item.sourceCategoryId} className="border-b bg-muted/5">
              <td
                className="py-1.5 pr-4"
                style={{ paddingLeft: `${16 + (depth + 1) * 20 + 14}px` }}
              >
                <span className="text-xs text-muted-foreground">
                  {item.rawName}
                </span>
              </td>
              <td
                className={`py-1.5 px-4 text-xs text-right tabular-nums ${amountColor(item.amount)}`}
              >
                {formatBRL(item.amount)}
              </td>
              <td
                colSpan={3}
                className="py-1.5 px-4 text-xs text-muted-foreground"
              >
                {item.rawPath}
              </td>
            </tr>
          ))}
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------

export default function FluxoCaixa() {
  const { period } = usePeriod();
  const { year, month } = period;

  const { data, isLoading, isError } = useGetCashflowReport(year, month, {
    query: {
      queryKey: getGetCashflowReportQueryKey(year, month),
      staleTime: 60_000,
    },
  });

  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());

  function toggleExpanded(id: number) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const periodLabel = formatYearMonthPt(year, month);
  const monthNameStr = new Date(year, month - 1).toLocaleString("pt-BR", {
    month: "long",
  });

  // Separate operating vs non-operating root categories
  const { operatingRoots, nonOperatingRoots } = useMemo(() => {
    if (!data) return { operatingRoots: [], nonOperatingRoots: [] };
    const op: CategoryNode[] = [];
    const nonOp: CategoryNode[] = [];
    for (const cat of data.categories) {
      if (!hasNonZero(cat)) continue;
      if (cat.affectsOperatingResult) op.push(cat);
      else nonOp.push(cat);
    }
    return { operatingRoots: op, nonOperatingRoots: nonOp };
  }, [data]);

  // Model generation and assertions
  const { leftBlock, rightBlock, assertionError } = useMemo(() => {
    if (!data)
      return { leftBlock: null, rightBlock: null, assertionError: null };

    try {
      const left = buildLeftBlockFromOperatingAnalysis(data.operatingAnalysis);
      const right = buildRightBlock(data.categories, left.resultadoOperacional);

      const opCents = toCents(data.operatingSummary.resultadoOperacional);
      const varCents = toCents(data.totals.resultado);

      if (left.resultadoOperacional !== opCents) {
        throw new Error(
          `Erro de asserção: Resultado operacional calculado (${left.resultadoOperacional}) não bate com o sumário (${opCents}).`,
        );
      }
      if (right.variacaoCaixa !== varCents) {
        throw new Error(
          `Erro de asserção: Variação de caixa calculada da ponte (${right.variacaoCaixa}) não bate com o total do fluxo (${varCents}).`,
        );
      }

      return { leftBlock: left, rightBlock: right, assertionError: null };
    } catch (error: unknown) {
      return {
        leftBlock: null,
        rightBlock: null,
        assertionError:
          error instanceof Error
            ? error.message
            : "Falha desconhecida no resumo.",
      };
    }
  }, [data]);

  // ---------------------------------------------------------------------------
  // Loading
  // ---------------------------------------------------------------------------

  if (isLoading) {
    return (
      <div className="space-y-6 p-6">
        <div>
          <Skeleton className="h-7 w-48 mb-1" />
          <Skeleton className="h-4 w-72" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[...Array(4)].map((_, i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="p-6">
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Erro ao carregar</AlertTitle>
          <AlertDescription>
            Não foi possível carregar o fluxo de caixa. Tente novamente.
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // No data state
  // ---------------------------------------------------------------------------

  if (data && !data.hasData) {
    return (
      <div className="space-y-6 p-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Fluxo de Caixa</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Entradas, saídas e resultado financeiro por categoria gerencial.
          </p>
        </div>
        <Alert>
          <Info className="h-4 w-4" />
          <AlertTitle>Sem dados para {periodLabel}</AlertTitle>
          <AlertDescription className="space-y-1">
            <p>Não há fluxo de caixa confirmado para este período.</p>
            {data.latestAvailable && (
              <p className="text-muted-foreground">
                Último período disponível:{" "}
                <strong>
                  {formatYearMonthPt(
                    data.latestAvailable.year,
                    data.latestAvailable.month,
                  )}
                </strong>
                . Use o seletor de período para navegar.
              </p>
            )}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  if (!data) return null;

  const { totals, unmapped } = data;
  const availableFunds = data.availableFunds ?? null;

  // ---------------------------------------------------------------------------
  // Full report
  // ---------------------------------------------------------------------------

  // Derive sublines for tiles
  const receitaRecebidaVal = leftBlock
    ? fromCents(leftBlock.receitaRecebida)
    : 0;

  const resultadoOperacionalPctStr = formatDecimalPct(
    data.operatingAnalysis.margemOperacional,
  );

  const dispCaixa =
    availableFunds?.cashInAccounts == null
      ? "—"
      : formatBRL(availableFunds.cashInAccounts);
  const dispInv =
    availableFunds?.investmentsNet == null
      ? "—"
      : formatBRL(availableFunds.investmentsNet);

  return (
    <div className="space-y-6 p-6">
      {/* Header */}
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold tracking-tight">Fluxo de Caixa</h1>
        <p className="text-sm text-muted-foreground">
          Entradas, saídas e resultado financeiro por categoria gerencial —{" "}
          {periodLabel}
        </p>
        {data.importInfo && (
          <p className="text-xs text-muted-foreground">
            Fonte: {data.importInfo.filename} · importado em{" "}
            {new Date(data.importInfo.importedAt).toLocaleDateString("pt-BR")}
          </p>
        )}
      </div>

      <div className="bg-primary/10 border border-primary/20 rounded-md p-3 text-sm flex items-start gap-2">
        <InfoIcon className="h-5 w-5 shrink-0 mt-0.5 text-primary" />
        <p>
          <span className="font-semibold text-foreground">
            Esta página mostra dinheiro que entrou e saiu da conta. Não é o que
            foi faturado.
          </span>{" "}
          Um laudo emitido em maio e pago em julho aparece aqui em julho. Para
          ver o que foi faturado no mês, use o Faturamento.
        </p>
      </div>

      {/* Unmapped warning */}
      {unmapped.length > 0 && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>
            {unmapped.length} categoria{unmapped.length > 1 ? "s" : ""} sem
            mapeamento
          </AlertTitle>
          <AlertDescription>
            <ul className="mt-1 space-y-0.5 text-xs">
              {unmapped.map((u) => (
                <li key={u.sourceCategoryId}>
                  <strong>{u.rawName}</strong> ({formatBRL(u.amount)})
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      {/* Assertion Error Alert */}
      {assertionError && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Erro de integridade do resumo</AlertTitle>
          <AlertDescription>
            O resumo não pôde ser renderizado devido a uma falha de conciliação.
            <br />
            Detalhe: {assertionError}
          </AlertDescription>
        </Alert>
      )}

      {/* KPI cards */}
      {!assertionError && leftBlock && rightBlock && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard
              label="Receita recebida"
              amount={receitaRecebidaVal}
              subline="Dinheiro que entrou por serviço e produto"
              icon={TrendingUp}
            />
            <KpiCard
              label="Resultado operacional"
              amount={data.operatingSummary.resultadoOperacional}
              subline={
                resultadoOperacionalPctStr
                  ? `${resultadoOperacionalPctStr} da receita líquida sobrou`
                  : "Percentual não aplicável"
              }
              icon={CircleDollarSign}
            />
            <KpiCard
              label="Variação de caixa"
              amount={totals.resultado}
              subline="Quanto o dinheiro em conta cresceu"
              icon={TrendingDown}
            />
            <KpiCard
              label="Dinheiro disponível"
              amount={availableFunds?.total ?? null}
              subline={`${dispCaixa} em conta · ${dispInv} aplicado`}
              icon={Wallet}
            />
          </div>

          <div className="text-right text-sm text-muted-foreground pr-1">
            Movimentação bruta da conta: {formatBRL(totals.entradas)} entraram ·{" "}
            {formatBRL(Math.abs(totals.saidas))} saíram
          </div>

          <div className="grid gap-6 md:grid-cols-2 items-stretch">
            <LeftBlockView model={leftBlock} />
            <RightBlockView
              model={rightBlock}
              monthName={monthNameStr}
              closingBalance={totals.saldoFinal}
            />
          </div>
        </>
      )}

      {/* Breakdown table */}
      <div className="space-y-6 pt-4">
        {/* Operating categories */}
        {operatingRoots.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground italic pl-1">
              As porcentagens são sobre as entradas do mês, não sobre a receita
              de cliente.
            </p>
            <Card className="overflow-hidden">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">
                  Resultado Operacional — Detalhamento
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead>
                      <tr className="border-b bg-muted/50">
                        <th className="py-2 pl-4 text-left text-xs font-medium text-muted-foreground">
                          Categoria Gerencial
                        </th>
                        <th className="py-2 px-4 text-right text-xs font-medium text-muted-foreground">
                          Valor
                        </th>
                        <th className="py-2 px-4 text-right text-xs font-medium text-muted-foreground">
                          % Entradas
                        </th>
                        <th className="py-2 px-4 text-center text-xs font-medium text-muted-foreground">
                          Tipo
                        </th>
                        <th className="py-2 px-4 text-center text-xs font-medium text-muted-foreground">
                          <div className="flex items-center justify-center gap-1">
                            Op.
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <InfoIcon className="h-3.5 w-3.5 text-muted-foreground cursor-help" />
                              </TooltipTrigger>
                              <TooltipContent className="max-w-[250px] p-2 text-xs">
                                "Sim" significa que a linha entra no resultado
                                operacional. "Não" significa que é dinheiro que
                                se moveu mas não conta como desempenho do mês.
                              </TooltipContent>
                            </Tooltip>
                          </div>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {operatingRoots.map((node) => (
                        <CategoryRow
                          key={node.managerialCategoryId}
                          node={node}
                          depth={0}
                          expandedIds={expandedIds}
                          onToggle={toggleExpanded}
                          totalEntradas={totals.entradas}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {/* Non-operating categories */}
        {nonOperatingRoots.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground italic pl-1">
              As porcentagens são sobre as entradas do mês, não sobre a receita
              de cliente.
            </p>
            <Card className="overflow-hidden">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">
                  Movimentações Não Operacionais — Detalhamento
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead>
                      <tr className="border-b bg-muted/50">
                        <th className="py-2 pl-4 text-left text-xs font-medium text-muted-foreground">
                          Categoria Gerencial
                        </th>
                        <th className="py-2 px-4 text-right text-xs font-medium text-muted-foreground">
                          Valor
                        </th>
                        <th className="py-2 px-4 text-right text-xs font-medium text-muted-foreground">
                          % Entradas
                        </th>
                        <th className="py-2 px-4 text-center text-xs font-medium text-muted-foreground">
                          Tipo
                        </th>
                        <th className="py-2 px-4 text-center text-xs font-medium text-muted-foreground">
                          <div className="flex items-center justify-center gap-1">
                            Op.
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <InfoIcon className="h-3.5 w-3.5 text-muted-foreground cursor-help" />
                              </TooltipTrigger>
                              <TooltipContent className="max-w-[250px] p-2 text-xs">
                                "Sim" significa que a linha entra no resultado
                                operacional. "Não" significa que é dinheiro que
                                se moveu mas não conta como desempenho do mês.
                              </TooltipContent>
                            </Tooltip>
                          </div>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {nonOperatingRoots.map((node) => (
                        <CategoryRow
                          key={node.managerialCategoryId}
                          node={node}
                          depth={0}
                          expandedIds={expandedIds}
                          onToggle={toggleExpanded}
                          totalEntradas={totals.entradas}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}
