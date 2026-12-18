import type { DashboardKpisResponse } from "@workspace/api-client-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  LabelList,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ChartEmpty,
  formatCompactBRL,
  formatDashboardBRL,
  formatDashboardPct,
  HelpTooltip,
  signClass,
  TooltipRow,
  TooltipShell,
  formatRollingLabel,
} from "./dashboard-chart-ui";
import {
  getFaturamentoHeroConclusion,
  getRollingMargemConclusion,
  getFaturamentoReceitaConclusion,
  getResultadoCaixaConclusion,
  getServicosProdutosConclusion,
  getCustoEstruturaConclusion,
} from "./dashboard-conclusions";

const MONTHS_PT_SHORT = [
  "Jan",
  "Fev",
  "Mar",
  "Abr",
  "Mai",
  "Jun",
  "Jul",
  "Ago",
  "Set",
  "Out",
  "Nov",
  "Dez",
];

export function FaturamentoHeroChart({
  data,
}: {
  data: DashboardKpisResponse;
}) {
  const chartData = data.faturamentoSeries.map((s) => ({
    month: MONTHS_PT_SHORT[s.month - 1],
    selected: s.selectedYearTotal != null ? Number(s.selectedYearTotal) : null,
    previous: s.previousYearTotal != null ? Number(s.previousYearTotal) : null,
  }));

  const hasData = chartData.some(
    (d) => d.selected != null || d.previous != null,
  );
  const conclusion = getFaturamentoHeroConclusion(data);

  return (
    <Card
      className="h-full flex flex-col shadow-sm border-border/60"
      data-testid="hero-faturamento"
    >
      <CardHeader className="flex flex-row items-center justify-between pb-6">
        <CardTitle className="text-base font-semibold flex items-center gap-2 text-foreground">
          Faturamento Anual (Competência)
          <HelpTooltip
            text={`Comparativo anual por competência de ${data.year} contra ${data.year - 1}.`}
            testId="hero-faturamento-tooltip"
          />
        </CardTitle>
      </CardHeader>
      <CardContent className="flex-1 flex flex-col min-h-[260px]">
        {!hasData ? (
          <ChartEmpty message="Nenhum faturamento publicado no período." />
        ) : (
          <div className="flex-1 w-full -ml-4">
            <ResponsiveContainer width="100%" height={240}>
              <BarChart
                data={chartData}
                margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="hsl(var(--border))"
                />
                <XAxis
                  dataKey="month"
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }}
                  minTickGap={16}
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }}
                  tickFormatter={formatCompactBRL}
                  width={64}
                />
                <RechartsTooltip
                  cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }}
                  content={({ active, payload, label }) => {
                    if (!active || !payload?.length) return null;
                    return (
                      <TooltipShell title={String(label)}>
                        {payload.map((entry, idx) => (
                          <TooltipRow
                            key={idx}
                            color={entry.color}
                            label={entry.name as string}
                            value={
                              entry.value == null
                                ? "—"
                                : formatDashboardBRL(entry.value as number)
                            }
                          />
                        ))}
                      </TooltipShell>
                    );
                  }}
                />
                <Legend
                  iconType="circle"
                  wrapperStyle={{ fontSize: "12px", paddingTop: "16px" }}
                />
                <Bar
                  dataKey="selected"
                  name={String(data.year)}
                  fill="hsl(var(--chart-net))"
                  radius={[2, 2, 0, 0]}
                  maxBarSize={32}
                />
                <Bar
                  dataKey="previous"
                  name={String(data.year - 1)}
                  fill="hsl(var(--muted-foreground))"
                  fillOpacity={0.5}
                  radius={[2, 2, 0, 0]}
                  maxBarSize={32}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
        {conclusion && (
          <div className="mt-6 pt-4 border-t border-border/50 text-sm text-muted-foreground">
            {conclusion}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function MargemOperacionalChart({
  data,
}: {
  data: DashboardKpisResponse;
}) {
  const chartData = data.rollingSeries.map((s) => ({
    label: formatRollingLabel(s.month, s.year),
    margem:
      s.values?.margemOperacional != null ? s.values.margemOperacional : null,
  }));

  const hasData = chartData.some((d) => d.margem != null);
  const currentMargem = data.operatingAnalysis.margemOperacional;
  const avgMargem = data.rollingMarginAverage;
  const conclusion = getRollingMargemConclusion(data);

  return (
    <Card
      className="flex flex-col shadow-sm border-border/60"
      data-testid="chart-margem-operacional"
    >
      <CardHeader className="pb-4">
        <CardTitle className="text-base font-semibold flex items-center justify-between text-foreground">
          <div className="flex items-center gap-2">
            Margem Operacional
            <HelpTooltip
              text="Resultado operacional dividido pela receita líquida, sem retiradas ou CapEx. Janela de 12 meses móvel."
              testId="tooltip-margem"
            />
          </div>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex-1 flex flex-col">
        <div className="flex gap-8 mb-6">
          <div>
            <div className="text-sm text-muted-foreground font-medium mb-1">
              Mês Selecionado
            </div>
            <div
              className="text-3xl font-semibold tracking-tight"
              data-testid="value-margem-operacional"
            >
              {currentMargem != null ? formatDashboardPct(currentMargem) : "—"}
            </div>
          </div>
          <div className="pl-8 border-l border-border/50">
            <div className="text-sm text-muted-foreground font-medium mb-1">
              Média 12 Meses
            </div>
            <div className="text-3xl font-semibold tracking-tight text-muted-foreground">
              {avgMargem != null ? formatDashboardPct(avgMargem) : "—"}
            </div>
          </div>
        </div>

        {!hasData ? (
          <ChartEmpty message="Sem dados de margem no período." />
        ) : (
          <div className="h-[240px] -ml-4 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={chartData}
                margin={{ top: 16, right: 16, left: 0, bottom: 0 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="hsl(var(--border))"
                />
                <XAxis
                  dataKey="label"
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }}
                  minTickGap={8}
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }}
                  tickFormatter={(v) => `${(v * 100).toFixed(0)}%`}
                  width={48}
                />
                <RechartsTooltip
                  content={({ active, payload, label }) => {
                    if (!active || !payload?.length) return null;
                    const val = payload[0].value as number | null;
                    return (
                      <TooltipShell title={String(label)}>
                        <TooltipRow
                          color={payload[0].color}
                          label="Margem"
                          value={val == null ? "—" : formatDashboardPct(val)}
                          tone={val != null ? signClass(val) : undefined}
                        />
                      </TooltipShell>
                    );
                  }}
                />
                <ReferenceLine y={0} stroke="hsl(var(--border))" />
                {avgMargem != null && (
                  <ReferenceLine
                    y={avgMargem}
                    stroke="hsl(var(--chart-principal))"
                    strokeDasharray="4 4"
                    strokeOpacity={0.6}
                    label={{
                      position: "insideTopLeft",
                      value: "Média",
                      fill: "hsl(var(--chart-principal))",
                      fontSize: 11,
                    }}
                  />
                )}
                <Line
                  type="monotone"
                  dataKey="margem"
                  stroke="hsl(var(--chart-net))"
                  strokeWidth={2.5}
                  connectNulls={false}
                  dot={{
                    r: 3,
                    fill: "hsl(var(--background))",
                    stroke: "hsl(var(--chart-net))",
                    strokeWidth: 2,
                  }}
                  activeDot={{ r: 5 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
        {conclusion && (
          <div className="mt-6 pt-4 border-t border-border/50 text-sm text-muted-foreground">
            {conclusion}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function ServicosProdutosChart({
  data,
}: {
  data: DashboardKpisResponse;
}) {
  const servicos = data.billingBreakdown.servicos;
  const produtos = data.billingBreakdown.produtos;
  const chartData = [
    {
      label: "Serviços",
      selected: servicos.value == null ? null : Number(servicos.value),
      previous: derivePriorYearValue(servicos),
    },
    {
      label: "Produtos",
      selected: produtos.value == null ? null : Number(produtos.value),
      previous: derivePriorYearValue(produtos),
    },
  ];
  const hasData = chartData.some(
    (entry) => entry.selected != null || entry.previous != null,
  );
  const conclusion = getServicosProdutosConclusion(data);

  return (
    <Card
      className="flex flex-col shadow-sm border-border/60"
      data-testid="chart-servicos-produtos"
    >
      <CardHeader className="pb-4">
        <CardTitle className="text-base font-semibold flex items-center gap-2 text-foreground">
          Serviços × Produtos
          <HelpTooltip
            text="Abertura do faturamento em serviços e produtos com variação comparativa anual."
            testId="tooltip-serv-prod"
          />
        </CardTitle>
      </CardHeader>
      <CardContent className="flex-1 flex flex-col min-h-[280px]">
        {!hasData ? (
          <ChartEmpty message="Sem faturamento publicado para comparar." />
        ) : (
          <div className="flex-1 w-full -ml-4">
            <ResponsiveContainer width="100%" height={250}>
              <BarChart
                layout="vertical"
                data={chartData}
                margin={{ top: 8, right: 16, left: 8, bottom: 8 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  horizontal={false}
                  stroke="hsl(var(--border))"
                />
                <XAxis
                  type="number"
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }}
                  tickFormatter={formatCompactBRL}
                />
                <YAxis
                  type="category"
                  dataKey="label"
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: "hsl(var(--foreground))", fontSize: 13 }}
                  width={72}
                />
                <RechartsTooltip
                  cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }}
                  content={({ active, payload, label }) => {
                    if (!active || !payload?.length) return null;
                    return (
                      <TooltipShell title={String(label)}>
                        {payload.map((entry, idx) => (
                          <TooltipRow
                            key={idx}
                            color={entry.color}
                            label={entry.name as string}
                            value={
                              entry.value == null
                                ? "—"
                                : formatDashboardBRL(entry.value as number)
                            }
                          />
                        ))}
                      </TooltipShell>
                    );
                  }}
                />
                <Legend
                  iconType="circle"
                  wrapperStyle={{ fontSize: "12px", paddingTop: "12px" }}
                />
                <Bar
                  dataKey="selected"
                  name={String(data.year)}
                  fill="hsl(var(--chart-net))"
                  radius={[0, 3, 3, 0]}
                  maxBarSize={18}
                />
                <Bar
                  dataKey="previous"
                  name={String(data.year - 1)}
                  fill="hsl(var(--chart-principal))"
                  fillOpacity={0.55}
                  radius={[0, 3, 3, 0]}
                  maxBarSize={18}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
        {conclusion && (
          <div className="mt-4 pt-4 border-t border-border/50 text-sm text-muted-foreground">
            {conclusion}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function derivePriorYearValue(metric: {
  value: string | null;
  yoyPct: number | null;
  yoyDelta: string | null;
}): number | null {
  if (metric.value == null) return null;

  const current = Number(metric.value);
  if (!Number.isFinite(current)) return null;

  if (metric.yoyDelta != null) {
    const delta = Number(metric.yoyDelta);
    return Number.isFinite(delta) ? current - delta : null;
  }

  if (metric.yoyPct != null && metric.yoyPct > -1) {
    return current / (1 + metric.yoyPct);
  }

  return null;
}

export function CustoEstruturaChart({ data }: { data: DashboardKpisResponse }) {
  const rl = Number(data.operatingAnalysis.receitaLiquida);
  const custo = Number(data.operatingAnalysis.custoTotalServico.total);
  const estrutura = Number(data.operatingAnalysis.estrutura.total);
  const resultado = Number(data.operatingAnalysis.resultadoOperacional);
  const custoDetalhes = [
    {
      label: "Equipe",
      value: Number(data.operatingAnalysis.custoTotalServico.equipe),
    },
    {
      label: "Deslocamento",
      value: Number(data.operatingAnalysis.custoTotalServico.deslocamento),
    },
    {
      label: "Materiais",
      value: Number(data.operatingAnalysis.custoTotalServico.materiais),
    },
    {
      label: "Instrumentos",
      value: Number(data.operatingAnalysis.custoTotalServico.instrumentos),
    },
  ];
  const conclusion = getCustoEstruturaConclusion(data);

  const afterCost = rl - custo;
  const afterStructure = afterCost - estrutura;
  const waterfallData = [
    {
      label: "Receita Líquida",
      base: 0,
      amount: rl,
      displayValue: formatDashboardBRL(rl),
      color: "hsl(var(--chart-gain))",
      kind: "total",
    },
    {
      label: "Custo do Serviço",
      base: afterCost,
      amount: custo,
      displayValue: `−${formatDashboardBRL(custo)}`,
      color: "hsl(var(--chart-loss))",
      kind: "deduction",
    },
    {
      label: "Estrutura",
      base: afterStructure,
      amount: estrutura,
      displayValue: `−${formatDashboardBRL(estrutura)}`,
      color: "hsl(var(--chart-loss))",
      kind: "deduction",
    },
    {
      label: "Resultado Operacional",
      base: 0,
      amount: resultado,
      displayValue: formatDashboardBRL(resultado),
      color: "hsl(var(--chart-gain))",
      kind: "result",
    },
  ];

  return (
    <Card
      className="flex flex-col shadow-sm border-border/60"
      data-testid="chart-custo-estrutura"
    >
      <CardHeader className="pb-4">
        <CardTitle className="text-base font-semibold flex items-center gap-2 text-foreground">
          Composição da Receita Líquida
          <HelpTooltip
            text="Custo Total do Serviço + Estrutura + Resultado Operacional = Receita Líquida."
            testId="tooltip-custo-est"
          />
        </CardTitle>
      </CardHeader>
      <CardContent className="flex-1 flex flex-col min-h-[280px]">
        <div className="mb-1 text-xs text-muted-foreground">
          Receita Líquida:{" "}
          <span className="font-mono font-medium text-foreground">
            {formatDashboardBRL(rl)}
          </span>
        </div>

        <div className="flex-1 -ml-4 w-full">
          <ResponsiveContainer width="100%" height={245}>
            <BarChart
              data={waterfallData}
              margin={{ top: 28, right: 8, left: 4, bottom: 8 }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke="hsl(var(--border))"
              />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tick={{ fill: "hsl(var(--foreground))", fontSize: 11 }}
                interval={0}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }}
                tickFormatter={formatCompactBRL}
                width={60}
              />
              <RechartsTooltip
                cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }}
                content={({ active, payload, label }) => {
                  if (!active || !payload?.length) return null;
                  const entry = waterfallData.find((item) => item.label === label);
                  if (!entry) return null;
                  return (
                    <TooltipShell title={entry.label}>
                      <TooltipRow
                        color={entry.color}
                        label={
                          entry.kind === "deduction"
                            ? "Dedução"
                            : "Valor representado"
                        }
                        value={entry.displayValue}
                        tone={
                          entry.kind === "deduction"
                            ? "text-destructive"
                            : undefined
                        }
                      />
                    </TooltipShell>
                  );
                }}
              />
              <Bar
                dataKey="base"
                stackId="waterfall"
                fill="transparent"
                stroke="transparent"
                isAnimationActive={false}
              />
              <Bar
                dataKey="amount"
                stackId="waterfall"
                radius={[4, 4, 0, 0]}
                isAnimationActive={false}
              >
                {waterfallData.map((entry) => (
                  <Cell key={entry.label} fill={entry.color} fillOpacity={0.9} />
                ))}
                <LabelList
                  dataKey="displayValue"
                  position="top"
                  fill="hsl(var(--foreground))"
                  fontSize={10}
                  fontFamily="var(--font-mono)"
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="mt-1 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border/50 pt-3 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-[hsl(var(--chart-gain))]" />
            Entrada / saldo
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-[hsl(var(--chart-loss))]" />
            Dedução
          </span>
          <span className="ml-auto font-medium text-foreground">
            Fecha em centavos
          </span>
        </div>

        <div className="sr-only">
          {custoDetalhes.map((item) => (
            <span key={item.label}>
              {item.label}: {formatDashboardBRL(item.value)}.{" "}
            </span>
          ))}
        </div>

        {conclusion && (
          <div className="mt-auto pt-4 border-t border-border/50 text-sm text-muted-foreground">
            {conclusion}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function FaturamentoReceitaChart({
  data,
}: {
  data: DashboardKpisResponse;
}) {
  const chartData = data.rollingSeries.map((s) => ({
    label: formatRollingLabel(s.month, s.year),
    faturamento:
      s.values?.faturamento != null ? Number(s.values.faturamento) : null,
    receitaRecebida:
      s.values?.receitaRecebida != null
        ? Number(s.values.receitaRecebida)
        : null,
  }));
  const hasData = chartData.some(
    (d) => d.faturamento != null || d.receitaRecebida != null,
  );
  const conclusion = getFaturamentoReceitaConclusion(data);

  return (
    <Card
      className="flex flex-col shadow-sm border-border/60"
      data-testid="chart-faturamento-receita"
    >
      <CardHeader className="pb-4">
        <CardTitle className="text-base font-semibold flex items-center gap-2 text-foreground">
          Faturamento × Receita Recebida
          <HelpTooltip
            text="Compara a competência (faturamento) com a entrada no caixa nos últimos 12 meses."
            testId="tooltip-faturamento-receita"
          />
        </CardTitle>
      </CardHeader>
      <CardContent className="flex-1 flex flex-col min-h-[260px]">
        {!hasData ? (
          <ChartEmpty message="Sem dados no período." />
        ) : (
          <div className="flex-1 w-full -ml-4">
            <ResponsiveContainer width="100%" height={240}>
              <BarChart
                data={chartData}
                margin={{ top: 16, right: 0, left: 0, bottom: 0 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="hsl(var(--border))"
                />
                <XAxis
                  dataKey="label"
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }}
                  minTickGap={8}
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }}
                  tickFormatter={formatCompactBRL}
                  width={56}
                />
                <RechartsTooltip
                  cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }}
                  content={({ active, payload, label }) => {
                    if (!active || !payload?.length) return null;
                    return (
                      <TooltipShell title={String(label)}>
                        {payload.map((entry, idx) => (
                          <TooltipRow
                            key={idx}
                            color={entry.color}
                            label={entry.name as string}
                            value={
                              entry.value == null
                                ? "—"
                                : formatDashboardBRL(entry.value as number)
                            }
                          />
                        ))}
                      </TooltipShell>
                    );
                  }}
                />
                <Legend
                  iconType="circle"
                  wrapperStyle={{ fontSize: "12px", paddingTop: "8px" }}
                />
                <Bar
                  dataKey="faturamento"
                  name="Faturamento"
                  fill="hsl(var(--chart-principal))"
                  radius={[2, 2, 0, 0]}
                  maxBarSize={24}
                />
                <Bar
                  dataKey="receitaRecebida"
                  name="Receita Recebida"
                  fill="hsl(var(--chart-net))"
                  radius={[2, 2, 0, 0]}
                  maxBarSize={24}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
        {conclusion && (
          <div className="mt-6 pt-4 border-t border-border/50 text-sm text-muted-foreground">
            {conclusion}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function ResultadoCaixaChart({ data }: { data: DashboardKpisResponse }) {
  const chartData = data.rollingSeries.map((s) => ({
    label: formatRollingLabel(s.month, s.year),
    resultado:
      s.values?.resultadoOperacional != null
        ? Number(s.values.resultadoOperacional)
        : null,
    caixa:
      s.values?.geracaoCaixa != null ? Number(s.values.geracaoCaixa) : null,
  }));
  const hasData = chartData.some((d) => d.resultado != null || d.caixa != null);
  const conclusion = getResultadoCaixaConclusion(data);

  return (
    <Card
      className="flex flex-col shadow-sm border-border/60"
      data-testid="chart-resultado-caixa"
    >
      <CardHeader className="pb-4">
        <CardTitle className="text-base font-semibold flex items-center gap-2 text-foreground">
          Resultado Operacional × Variação de Caixa
          <HelpTooltip
            text="O lucro da operação e o quanto virou caixa nos últimos 12 meses."
            testId="tooltip-resultado-caixa"
          />
        </CardTitle>
      </CardHeader>
      <CardContent className="flex-1 flex flex-col min-h-[260px]">
        {!hasData ? (
          <ChartEmpty message="Sem dados no período." />
        ) : (
          <div className="flex-1 w-full -ml-4">
            <ResponsiveContainer width="100%" height={240}>
              <ComposedChart
                data={chartData}
                margin={{ top: 16, right: 8, left: 0, bottom: 0 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="hsl(var(--border))"
                />
                <XAxis
                  dataKey="label"
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }}
                  minTickGap={8}
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }}
                  tickFormatter={formatCompactBRL}
                  width={56}
                />
                <RechartsTooltip
                  content={({ active, payload, label }) => {
                    if (!active || !payload?.length) return null;
                    return (
                      <TooltipShell title={String(label)}>
                        {payload.map((entry, idx) => (
                          <TooltipRow
                            key={idx}
                            color={entry.color}
                            label={entry.name as string}
                            value={
                              entry.value == null
                                ? "—"
                                : formatDashboardBRL(entry.value as number)
                            }
                            tone={
                              entry.value != null
                                ? signClass(entry.value as number)
                                : undefined
                            }
                          />
                        ))}
                      </TooltipShell>
                    );
                  }}
                />
                <ReferenceLine y={0} stroke="hsl(var(--border))" />
                <Legend
                  iconType="circle"
                  wrapperStyle={{ fontSize: "12px", paddingTop: "8px" }}
                />
                <Bar
                  dataKey="caixa"
                  name="Variação de Caixa"
                  fill="hsl(var(--chart-net))"
                  fillOpacity={0.85}
                  radius={[3, 3, 0, 0]}
                  maxBarSize={18}
                />
                <Line
                  type="monotone"
                  dataKey="resultado"
                  name="Resultado Operacional"
                  stroke="hsl(var(--chart-principal))"
                  strokeWidth={2.5}
                  connectNulls={false}
                  dot={{
                    r: 3,
                    fill: "hsl(var(--background))",
                    stroke: "hsl(var(--chart-principal))",
                    strokeWidth: 2,
                  }}
                  activeDot={{ r: 5 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
        {conclusion && (
          <div className="mt-6 pt-4 border-t border-border/50 text-sm text-muted-foreground">
            {conclusion}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
