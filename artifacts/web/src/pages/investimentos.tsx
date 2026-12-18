import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  TrendingUp, Plus, Pencil, Save, Building2, Package, ArrowRightLeft, Trash2,
  ArrowUpDown, ArrowUp, ArrowDown,
} from "lucide-react";
import {
  ComposedChart, Area, Line, BarChart, Bar, Cell, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, ReferenceLine, PieChart, Pie,
} from "recharts";
import {
  useGetMe,
  getInvestmentSummary,
  getGetInvestmentSummaryQueryKey,
  getDashboardInvestments,
  getGetDashboardInvestmentsQueryKey,
  type InvestmentSummaryResponse,
  listInvestmentBanks,
  listInvestmentProducts,
  getInvestmentPositions,
  putInvestmentPositions,
  createInvestmentBank,
  patchInvestmentBank,
  createInvestmentProduct,
  patchInvestmentProduct,
  listInvestmentEvents,
  createInvestmentEvent,
  patchInvestmentEvent,
  deleteInvestmentEvent,
  type InvestmentEvent,
  getInvestmentCrossCheck,
  getListInvestmentBanksQueryKey,
  getListInvestmentProductsQueryKey,
  getGetInvestmentPositionsQueryKey,
  getGetInvestmentCrossCheckQueryKey,
  getListInvestmentEventsQueryKey,
  type InvestmentBank,
  type InvestmentProduct,
  type InvestmentProductKind,
  type InvestmentEventKind,
  type InvestmentCrossCheckDirection,
  type CrossCheckStatus,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { formatBRL, formatYearMonthPt } from "@/lib/format";
import { usePeriod } from "@/contexts/period-context";
import { useToast } from "@/hooks/use-toast";
import { INVESTMENT_BASE_MONTH_EXPLANATION } from "@/lib/investment-display";

const KIND_LABEL: Record<InvestmentProductKind, string> = {
  fundo: "Fundo", cdb: "CDB", rdb: "RDB", poupanca: "Poupança", outros: "Outros",
};

const today = new Date();

export default function Investimentos() {
  const { data: me } = useGetMe();
  const isAdmin = me?.role === "admin";

  // Viewers must NOT call any operational investment endpoint. They get the
  // executive Visão only, sourced from the published-only dashboard endpoint.
  if (me && !isAdmin) return <ViewerInvestimentos />;

  return (
    <div className="flex flex-col gap-6 p-8 max-w-6xl mx-auto w-full">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Investimentos</h1>
        <p className="text-muted-foreground mt-1">Visão da carteira e evolução dos investimentos.</p>
      </div>
      <VisaoTab />
    </div>
  );
}

// ---------- VISÃO (read-only executive view) ----------

function formatPct(v: number | null | undefined): string {
  if (v == null) return "—";
  return `${(v * 100).toFixed(2).replace(".", ",")}%`;
}

/** Signed-aware tone: negative values are visually distinct. */
function signCls(v: number): string {
  return v < 0 ? "text-destructive" : v > 0 ? "text-emerald-600 dark:text-emerald-500" : "";
}

function SummaryStat({ label, value, tone, testId }: { label: string; value: string; tone?: string; testId: string }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardDescription>{label}</CardDescription>
        <CardTitle className={`text-xl font-mono tabular-nums ${tone ?? ""}`} data-testid={testId}>{value}</CardTitle>
      </CardHeader>
    </Card>
  );
}

// ---------- VISÃO CHARTS ----------

const CHART = {
  net: "hsl(var(--chart-net))",
  principal: "hsl(var(--chart-principal))",
  gain: "hsl(var(--chart-gain))",
  loss: "hsl(var(--chart-loss))",
  grid: "hsl(var(--border))",
  axis: "hsl(var(--muted-foreground))",
} as const;

/** Categorical palette for bank slices. Cycles if there are more banks than colours. */
const BANK_COLORS = [
  "hsl(var(--chart-bank-1))",
  "hsl(var(--chart-bank-2))",
  "hsl(var(--chart-bank-3))",
  "hsl(var(--chart-bank-4))",
  "hsl(var(--chart-bank-5))",
  "hsl(var(--chart-bank-6))",
] as const;

const bankColor = (i: number) => BANK_COLORS[i % BANK_COLORS.length]!;

/** Compact pt-BR money for axis ticks — "R$ 12 mil" stays readable at tick size. */
function formatCompactBRL(v: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
    notation: "compact",
    compactDisplay: "short",
    maximumFractionDigits: 1,
  }).format(v);
}

interface SeriesPoint {
  label: string;
  isBaseMonth: boolean;
  net: number | null;
  principal: number | null;
  monthYield: number | null;
  monthReturn: number | null;
  /** Lower edge of the accumulated-yield band — min(net, principal). */
  bandBase: number | null;
  /** Height of that band — |net − principal|. Stacked on bandBase. */
  bandHeight: number | null;
}

/** Series entries -> chart rows. Nulls are preserved so gaps stay discontinuous. */
export function toSeriesPoints(
  series: Array<{
    year: number; month: number;
    isBaseMonth: boolean;
    netTotal: string | null;
    effectivePrincipalTotal: string | null;
    monthYieldTotal: string | null;
    monthReturn: number | null;
  }>,
): SeriesPoint[] {
  return series.map((s) => {
    const net = s.netTotal != null ? Number(s.netTotal) : null;
    const principal = s.effectivePrincipalTotal != null ? Number(s.effectivePrincipalTotal) : null;
    // The band is drawn as two stacked areas: an invisible base up to the lower
    // of the two lines, then the filled span up to the higher one. Using
    // min/|Δ| rather than (net − principal) keeps it correct even if the
    // portfolio goes under water, where net dips below principal.
    const bothKnown = net != null && principal != null;
    return {
      label: formatYearMonthPt(s.year, s.month),
      isBaseMonth: s.isBaseMonth,
      net,
      principal,
      monthYield: s.monthYieldTotal != null ? Number(s.monthYieldTotal) : null,
      monthReturn: s.monthReturn,
      bandBase: bothKnown ? Math.min(net, principal) : null,
      bandHeight: bothKnown ? Math.abs(net - principal) : null,
    };
  });
}

function ChartEmpty({ message }: { message: string }) {
  return (
    <div className="h-[280px] flex flex-col items-center justify-center text-muted-foreground">
      <TrendingUp className="w-10 h-10 mb-2 opacity-30" />
      <p className="text-sm">{message}</p>
    </div>
  );
}

function TooltipShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border bg-popover px-3 py-2 shadow-md text-sm">
      <p className="font-medium mb-1.5">{title}</p>
      <div className="space-y-1">{children}</div>
    </div>
  );
}

function TooltipRow({ color, label, value, tone }: { color?: string; label: string; value: string; tone?: string }) {
  return (
    <div className="flex items-center justify-between gap-6">
      <span className="flex items-center gap-1.5 text-muted-foreground">
        {color && <span className="w-2 h-2 rounded-full shrink-0" style={{ background: color }} />}
        {label}
      </span>
      <span className={`font-mono tabular-nums ${tone ?? ""}`}>{value}</span>
    </div>
  );
}

export function MonthlyYieldTooltip({ point: p, label }: { point: SeriesPoint; label: string }) {
  if (p.isBaseMonth) {
    return <TooltipShell title={label}><p>Mês-base</p><p className="max-w-xs text-muted-foreground">{INVESTMENT_BASE_MONTH_EXPLANATION}</p></TooltipShell>;
  }
  if (p.monthYield == null) {
    return <TooltipShell title={label}><TooltipRow label="Sem posição registrada" value="—" /></TooltipShell>;
  }
  return (
    <TooltipShell title={label}>
      <TooltipRow label="Rendimento do mês" value={formatBRL(p.monthYield)} tone={signCls(p.monthYield)} />
      <TooltipRow label="Rentabilidade" value={formatPct(p.monthReturn)} tone={p.monthReturn != null ? signCls(p.monthReturn) : undefined} />
    </TooltipShell>
  );
}

/**
 * Evolution chart: total líquido (shaded area) against principal efetivo
 * (dashed line). The band between the two lines is the accumulated yield —
 * the tooltip states it explicitly, signed, so a negative gap is never hidden.
 * Gaps in the series render as real discontinuities (connectNulls = false).
 */
function EvolutionChart({ points }: { points: SeriesPoint[] }) {
  if (!points.length) return <ChartEmpty message="Sem histórico de posições até este período." />;

  // The axis stays anchored at R$ 0 on purpose. Fitting it to the data range was
  // tried and rejected: this portfolio grows ~10x over its history, so the fitted
  // floor lands just above zero anyway while producing unreadable tick values.
  // The band carries the shape; the tooltip carries the exact accumulated yield.
  return (
    <ResponsiveContainer width="100%" height={300}>
      <ComposedChart data={points} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
        <defs>
          <linearGradient id="yieldBand" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={CHART.gain} stopOpacity={0.38} />
            <stop offset="100%" stopColor={CHART.gain} stopOpacity={0.16} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke={CHART.grid} vertical={false} />
        <XAxis
          dataKey="label" tickLine={false} axisLine={false}
          tick={{ fill: CHART.axis, fontSize: 12 }} minTickGap={16}
        />
        <YAxis
          tickLine={false} axisLine={false} width={72}
          tick={{ fill: CHART.axis, fontSize: 12 }}
          tickFormatter={(v: number) => formatCompactBRL(v)}
        />
        <Tooltip
          cursor={{ stroke: CHART.axis, strokeDasharray: "3 3" }}
          content={({ active, payload, label }) => {
            if (!active || !payload?.length) return null;
            const p = payload[0]?.payload as SeriesPoint;
            if (p.net == null || p.principal == null) {
              return <TooltipShell title={String(label)}><TooltipRow label="Sem posição registrada" value="—" /></TooltipShell>;
            }
            const accumulated = p.net - p.principal;
            return (
              <TooltipShell title={String(label)}>
                <TooltipRow color={CHART.net} label="Total líquido" value={formatBRL(p.net)} />
                <TooltipRow color={CHART.principal} label="Principal efetivo" value={formatBRL(p.principal)} />
                <div className="pt-1 mt-1 border-t">
                  <TooltipRow label="Rendimento acumulado" value={formatBRL(accumulated)} tone={signCls(accumulated)} />
                </div>
              </TooltipShell>
            );
          }}
        />
        {/* Accumulated-yield band: an invisible base up to the lower line, then
            the tinted span stacked on top of it up to the higher line. The two
            share a stackId so the fill sits strictly BETWEEN the two series. */}
        <Area
          type="monotone" dataKey="bandBase" stackId="band"
          stroke="none" fill="none" fillOpacity={0}
          connectNulls={false} dot={false} activeDot={false} legendType="none"
          isAnimationActive={false} tooltipType="none"
        />
        <Area
          type="monotone" dataKey="bandHeight" stackId="band" name="Rendimento acumulado"
          stroke="none" fill="url(#yieldBand)"
          connectNulls={false} dot={false} activeDot={false}
          isAnimationActive={false} tooltipType="none"
        />
        <Line
          type="monotone" dataKey="net" name="Total líquido"
          stroke={CHART.net} strokeWidth={2.5}
          connectNulls={false} dot={false} activeDot={{ r: 4 }}
        />
        <Line
          type="monotone" dataKey="principal" name="Principal efetivo"
          stroke={CHART.principal} strokeWidth={2} strokeDasharray="5 4"
          connectNulls={false} dot={false} activeDot={{ r: 4 }}
        />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

/**
 * Monthly-yield chart. Negative months keep their sign, sit below the zero
 * baseline and are coloured distinctly — never clamped or hidden.
 */
export function MonthlyYieldChart({ points }: { points: SeriesPoint[] }) {
  const withData = points.filter((p) => p.monthYield != null);
  if (!withData.length && !points.some((p) => p.isBaseMonth)) return <ChartEmpty message="Sem rendimentos apurados até este período." />;

  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={points} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={CHART.grid} vertical={false} />
        <XAxis
          dataKey="label" tickLine={false} axisLine={false}
          tick={{ fill: CHART.axis, fontSize: 12 }} minTickGap={16}
        />
        <YAxis
          tickLine={false} axisLine={false} width={72}
          tick={{ fill: CHART.axis, fontSize: 12 }}
          tickFormatter={(v: number) => formatCompactBRL(v)}
        />
        <Tooltip
          filterNull={false}
          cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }}
          content={({ active, payload, label }) => {
            if (!active || !payload?.length) return null;
            const p = payload[0]?.payload as SeriesPoint;
            return <MonthlyYieldTooltip point={p} label={String(label)} />;
          }}
        />
        <ReferenceLine y={0} stroke={CHART.axis} strokeWidth={1} />
        <Bar dataKey="monthYield" name="Rendimento do mês" radius={[3, 3, 0, 0]} maxBarSize={44}>
          {points.map((p, i) => (
            <Cell key={i} fill={(p.monthYield ?? 0) < 0 ? CHART.loss : CHART.gain} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

interface BankSlice {
  bankId: number;
  bankName: string;
  netValue: number;
}

const formatPctShare = (pct: number | null) =>
  pct == null ? "—" : `${pct.toFixed(1).replace(".", ",")}%`;

/**
 * Bank composition as a donut plus a value legend. Only positive balances get a
 * slice — a pie cannot express a negative share — but every bank stays in the
 * legend, so nothing disappears silently from the breakdown.
 */
function BankDonutChart({ slices, total }: { slices: BankSlice[]; total: number }) {
  if (!slices.length) {
    return <ChartEmpty message="Nenhum banco com produtos ativos no período." />;
  }
  const drawable = slices.filter((s) => s.netValue > 0);
  const excluded = slices.filter((s) => s.netValue <= 0);
  // One denominator for the whole card. Recharts normalises slice angles over
  // the values it is actually given, so the percentages must use that same sum —
  // deriving them from the portfolio net total instead would let the printed
  // share contradict the wedge it labels whenever a bank sits at or below zero.
  const sliceTotal = drawable.reduce((acc, s) => acc + s.netValue, 0);
  const shareOf = (s: BankSlice): number | null =>
    sliceTotal > 0 && s.netValue > 0 ? (s.netValue / sliceTotal) * 100 : null;

  return (
    <div>
      {drawable.length ? (
        <div className="relative">
          <ResponsiveContainer width="100%" height={208}>
            <PieChart>
              <Pie
                data={drawable} dataKey="netValue" nameKey="bankName"
                cx="50%" cy="50%" innerRadius={58} outerRadius={92}
                paddingAngle={drawable.length > 1 ? 2 : 0}
                stroke="hsl(var(--background))" strokeWidth={2}
                isAnimationActive={false}
              >
                {drawable.map((s) => (
                  <Cell key={s.bankId} fill={bankColor(slices.indexOf(s))} />
                ))}
              </Pie>
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const s = payload[0]?.payload as BankSlice;
                  return (
                    <TooltipShell title={s.bankName}>
                      <TooltipRow label="Valor líquido" value={formatBRL(s.netValue)} />
                      <TooltipRow label="Participação" value={formatPctShare(shareOf(s))} />
                    </TooltipShell>
                  );
                }}
              />
            </PieChart>
          </ResponsiveContainer>
          {/* Centre label: the donut hole would otherwise waste the most
              legible spot in the card. */}
          <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
            <span className="text-xs text-muted-foreground">Total líquido</span>
            <span className="font-mono font-semibold tabular-nums">{formatCompactBRL(total)}</span>
          </div>
        </div>
      ) : (
        <ChartEmpty message="Sem valor líquido positivo para compor a rosca." />
      )}

      <ul className="mt-4 space-y-2">
        {slices.map((s, i) => (
          <li
            key={s.bankId}
            className="flex items-center gap-2 text-sm"
            data-testid={`visao-bank-${s.bankId}`}
          >
            <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: bankColor(i) }} />
            <span className="truncate flex-1 font-medium">{s.bankName}</span>
            <span className="font-mono tabular-nums">{formatBRL(s.netValue)}</span>
            <span className="text-muted-foreground tabular-nums w-14 text-right">{formatPctShare(shareOf(s))}</span>
          </li>
        ))}
      </ul>

      {excluded.length > 0 && (
        <p className="mt-3 text-xs text-muted-foreground">
          A rosca considera apenas saldos positivos, somando {formatBRL(sliceTotal)}.{" "}
          {excluded.length === 1 ? "1 banco sem saldo positivo aparece" : `${excluded.length} bancos sem saldo positivo aparecem`}{" "}
          apenas na lista acima.
        </p>
      )}
    </div>
  );
}

/** HTTP status carried by a failed API call, when the client attached one. */
function httpStatus(err: unknown): number | undefined {
  return typeof err === "object" && err !== null && "status" in err
    ? (err as { status?: number }).status
    : undefined;
}

/**
 * Viewer-facing Investimentos page.
 *
 * Deliberately narrow: the executive Visão and nothing else — no operational
 * tabs (Posições, Movimentações, Produtos, Bancos) and no cross-check, whose
 * endpoints are admin-only anyway. Data comes exclusively from the
 * published-only dashboard endpoint, so a viewer who navigates straight to an
 * unpublished competência gets an empty state instead of numbers.
 */
function ViewerInvestimentos() {
  const { period } = usePeriod();
  const { year, month } = period;
  const q = useQuery({
    queryKey: getGetDashboardInvestmentsQueryKey(year, month),
    queryFn: () => getDashboardInvestments(year, month),
    // A 404 is the expected "not published" answer, not a transient failure;
    // retrying it only delays the empty state.
    retry: (count, err) => httpStatus(err) !== 404 && count < 2,
  });

  const notPublished = httpStatus(q.error) === 404;

  return (
    <div className="flex flex-col gap-6 p-8 max-w-6xl mx-auto w-full">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Investimentos</h1>
        <p className="text-muted-foreground mt-1">
          Visão consolidada da carteira de investimentos.
        </p>
      </div>

      {q.isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : notPublished ? (
        <Card data-testid="viewer-not-published">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="w-5 h-5" />Período não publicado
            </CardTitle>
            <CardDescription>
              O fechamento de {formatYearMonthPt(year, month)} ainda não foi publicado.
              Selecione uma competência publicada no seletor de período para ver a
              carteira consolidada.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : q.error ? (
        <Card data-testid="viewer-load-error">
          <CardHeader>
            <CardTitle>Não foi possível carregar</CardTitle>
            <CardDescription>
              Houve uma falha ao buscar a carteira de {formatYearMonthPt(year, month)}.
              Tente novamente em instantes.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : q.data ? (
        <VisaoContent data={q.data} year={year} month={month} />
      ) : null}
    </div>
  );
}

function VisaoTab() {
  const { period } = usePeriod();
  const { year, month } = period;
  const q = useQuery({
    queryKey: getGetInvestmentSummaryQueryKey(year, month),
    queryFn: () => getInvestmentSummary(year, month),
  });

  if (q.isLoading) return <Skeleton className="h-64 w-full mt-4" />;
  if (!q.data) return null;
  return <VisaoContent data={q.data} year={year} month={month} />;
}

/**
 * The executive view itself. Presentational and role-agnostic: admin and
 * viewer render the exact same component, the only difference being which
 * endpoint supplied `data`. Keeping one component is what guarantees the two
 * audiences see identical numbers and formatting.
 */
export function VisaoContent({
  data,
  year,
  month,
}: {
  data: InvestmentSummaryResponse;
  year: number;
  month: number;
}) {
  const netTotal = Number(data.netTotal);
  const hasAny = data.byProduct.some((p) => p.grossValue != null);
  const seriesPoints = toSeriesPoints(data.series);
  const hasGap = seriesPoints.some((p) => p.net == null);
  const bankSlices: BankSlice[] = data.byBank.map((b) => ({
    bankId: b.bankId,
    bankName: b.bankName,
    netValue: Number(b.netValue),
  }));

  return (
    <div className="flex flex-col gap-4 mt-4">
      <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
        <SummaryStat label="Total líquido" value={formatBRL(data.netTotal)} testId="visao-net-total" />
        <SummaryStat label="Total bruto" value={formatBRL(data.grossTotal)} testId="visao-gross-total" />
        <SummaryStat label="Principal efetivo" value={formatBRL(data.effectivePrincipalTotal)} testId="visao-principal-total" />
        <SummaryStat
          label="Rendimento do mês"
          value={hasAny && data.monthYieldTotal != null ? formatBRL(data.monthYieldTotal) : "—"}
          tone={hasAny && data.monthYieldTotal != null ? signCls(Number(data.monthYieldTotal)) : undefined}
          testId="visao-yield-total"
        />
        <SummaryStat
          label="Rentabilidade do mês"
          value={formatPct(data.monthReturn)}
          tone={data.monthReturn != null ? signCls(data.monthReturn) : undefined}
          testId="visao-month-return"
        />
        <SummaryStat
          label="Rentabilidade no ano"
          value={formatPct(data.ytdReturn)}
          tone={data.ytdReturn != null ? signCls(data.ytdReturn) : undefined}
          testId="visao-ytd-return"
        />
      </div>
      {data.isBaseMonth && <p className="text-xs text-muted-foreground">{INVESTMENT_BASE_MONTH_EXPLANATION}</p>}

      <p className="text-sm text-muted-foreground" data-testid="visao-movements">
        Movimentações em {formatYearMonthPt(year, month)}: aportes <strong className="font-mono">{formatBRL(data.aportesTotal)}</strong> · resgates <strong className="font-mono">{formatBRL(data.resgatesTotal)}</strong>
      </p>

      <Card>
        <CardHeader>
          <CardTitle>Evolução da carteira</CardTitle>
          <CardDescription>
            Total líquido contra o principal efetivo desde a primeira competência com posição registrada.
            A distância entre as duas linhas é o rendimento acumulado.
          </CardDescription>
        </CardHeader>
        <CardContent data-testid="visao-chart-evolution">
          <EvolutionChart points={seriesPoints} />
          <div className="flex items-center gap-5 mt-3 text-xs text-muted-foreground flex-wrap">
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-0.5 rounded" style={{ background: CHART.net }} />Total líquido
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-0 border-t-2 border-dashed" style={{ borderColor: CHART.principal }} />Principal efetivo
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-2 rounded-sm" style={{ background: CHART.gain, opacity: 0.35 }} />Rendimento acumulado
            </span>
            {hasGap && <span>Meses sem posição registrada aparecem como interrupção na linha.</span>}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="flex flex-col">
          <CardHeader>
            <CardTitle>Composição por banco</CardTitle>
            <CardDescription>Valor líquido por instituição e participação no total.</CardDescription>
          </CardHeader>
          <CardContent className="flex-1" data-testid="visao-chart-bank-donut">
            <BankDonutChart slices={bankSlices} total={netTotal} />
          </CardContent>
        </Card>

        <Card className="flex flex-col">
          <CardHeader>
            <CardTitle>Rendimento mensal</CardTitle>
            <CardDescription>
              Rendimento apurado por competência. Meses negativos aparecem abaixo da linha zero, sem arredondamento.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex-1" data-testid="visao-chart-monthly-yield">
            <MonthlyYieldChart points={seriesPoints} />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Por produto — {formatYearMonthPt(year, month)}</CardTitle>
          <CardDescription>Produtos sem posição registrada no mês aparecem como pendentes.</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {!data.byProduct.length ? (
            <div className="text-center py-10 text-muted-foreground">
              <TrendingUp className="w-10 h-10 mx-auto mb-2 opacity-30" />
              <p>Nenhum produto ativo em {formatYearMonthPt(year, month)}.</p>
            </div>
          ) : (
            <div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Banco / Produto</TableHead>
                  <TableHead>Início</TableHead>
                  <TableHead className="text-right">Principal efetivo</TableHead>
                  <TableHead className="text-right">Bruto</TableHead>
                  <TableHead className="text-right">IR provisão</TableHead>
                  <TableHead className="text-right">Líquido</TableHead>
                  <TableHead className="text-right">Rend. mês</TableHead>
                  <TableHead className="text-right">Rent. mês</TableHead>
                  <TableHead className="text-right">Rend. acumulado (aprox.)</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.byProduct.map((p) => {
                  const pending = p.grossValue == null;
                  return (
                    <TableRow key={p.productId} data-testid={`visao-product-${p.productId}`}>
                      <TableCell className="font-medium">
                        <div className="flex items-center gap-2">
                          {p.productName}
                          {pending && <Badge variant="outline" className="text-yellow-700 border-yellow-300 bg-yellow-50">Pendente</Badge>}
                        </div>
                        <div className="text-xs text-muted-foreground">{p.bankName}</div>
                      </TableCell>
                      <TableCell className="text-sm">{p.startDate ? formatYearMonthPt(Number(p.startDate.slice(0, 4)), Number(p.startDate.slice(5, 7))) : "—"}</TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{formatBRL(p.effectivePrincipal)}</TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{p.grossValue != null ? formatBRL(p.grossValue) : "—"}</TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{p.irProvision != null ? formatBRL(p.irProvision) : "—"}</TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{p.netValue != null ? formatBRL(p.netValue) : "—"}</TableCell>
                      <TableCell className={`text-right font-mono tabular-nums ${p.monthYield != null ? signCls(Number(p.monthYield)) : ""}`}>
                        {p.monthYield != null ? formatBRL(p.monthYield) : "—"}
                      </TableCell>
                      <TableCell className={`text-right font-mono tabular-nums ${p.monthReturn != null ? signCls(p.monthReturn) : ""}`}>
                        {formatPct(p.monthReturn)}
                      </TableCell>
                      <TableCell className={`text-right font-mono tabular-nums ${p.accumulatedYield != null ? signCls(Number(p.accumulatedYield)) : ""}`}>
                        {p.accumulatedYield != null ? formatBRL(p.accumulatedYield) : "—"}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <p className="mt-3 text-xs text-muted-foreground">
              * O rendimento acumulado é calculado como valor bruto menos principal efetivo. Quando há resgates, o valor retirado é deduzido inteiramente do principal — sem separar a parte que já era rendimento —, portanto o rendimento acumulado de produtos com resgates tende a ser maior do que o real.
            </p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ---------- BANKS ----------

export function BanksTab({ isAdmin }: { isAdmin: boolean }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [editing, setEditing] = useState<InvestmentBank | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ name: "", displayOrder: 0, active: true });

  const banksQuery = useQuery({ queryKey: getListInvestmentBanksQueryKey(), queryFn: () => listInvestmentBanks() });

  const open = (b: InvestmentBank | null) => {
    setEditing(b);
    setForm(b ? { name: b.name, displayOrder: b.displayOrder, active: b.active } : { name: "", displayOrder: 0, active: true });
    setShowCreate(true);
  };
  const save = useMutation({
    mutationFn: async () => {
      const body = { name: form.name.trim(), displayOrder: form.displayOrder, active: form.active };
      if (editing) {
        return patchInvestmentBank(editing.id, body);
      }
      return createInvestmentBank(body);
    },
    onSuccess: () => { toast({ title: "Banco salvo" }); setShowCreate(false); qc.invalidateQueries({ queryKey: getListInvestmentBanksQueryKey() }); },
    onError: (e: Error) => toast({ variant: "destructive", title: "Erro", description: e.message }),
  });

  return (
    <Card className="mt-4">
      <CardHeader className="flex flex-row items-center justify-between">
        <div><CardTitle>Bancos de investimento</CardTitle><CardDescription>Instituições onde a empresa mantém aplicações.</CardDescription></div>
        {isAdmin && <Button variant="outline" onClick={() => open(null)} data-testid="add-bank"><Plus className="w-4 h-4 mr-2" />Novo banco</Button>}
      </CardHeader>
      <CardContent>
        {banksQuery.isLoading ? <Skeleton className="h-24 w-full" /> :
         !banksQuery.data?.length ? (
            <div className="text-center py-10 text-muted-foreground">
              <Building2 className="w-10 h-10 mx-auto mb-2 opacity-30" />
              <p>Nenhum banco cadastrado.</p>
            </div>
          ) : (
          <Table>
            <TableHeader><TableRow><TableHead>Nome</TableHead><TableHead>Ordem</TableHead><TableHead>Ativo</TableHead>{isAdmin && <TableHead></TableHead>}</TableRow></TableHeader>
            <TableBody>
              {banksQuery.data.map((b) => (
                <TableRow key={b.id}>
                  <TableCell className="font-medium">{b.name}</TableCell>
                  <TableCell>{b.displayOrder}</TableCell>
                  <TableCell>{b.active ? <Badge>Ativo</Badge> : <Badge variant="outline">Inativo</Badge>}</TableCell>
                  {isAdmin && <TableCell className="text-right"><Button variant="ghost" size="sm" onClick={() => open(b)} data-testid={`edit-bank-${b.id}`}><Pencil className="w-4 h-4" /></Button></TableCell>}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>

      <Dialog open={showCreate} onOpenChange={setShowCreate}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>{editing ? "Editar banco" : "Novo banco"}</DialogTitle></DialogHeader>
          <div className="grid gap-4 py-2">
            <div><Label>Nome</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} data-testid="bank-name" /></div>
            <div><Label>Ordem</Label><Input type="number" value={form.displayOrder} onChange={(e) => setForm({ ...form, displayOrder: Number(e.target.value) || 0 })} /></div>
            <div className="flex items-center justify-between"><Label>Ativo</Label><Switch checked={form.active} onCheckedChange={(v) => setForm({ ...form, active: v })} /></div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setShowCreate(false)}>Cancelar</Button>
            <Button onClick={() => save.mutate()} disabled={save.isPending || !form.name.trim()} data-testid="save-bank">Salvar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

// ---------- PRODUCTS ----------

export function ProductsTab({ isAdmin }: { isAdmin: boolean }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const banksQuery = useQuery({ queryKey: getListInvestmentBanksQueryKey(), queryFn: () => listInvestmentBanks() });
  const productsQuery = useQuery({ queryKey: getListInvestmentProductsQueryKey(), queryFn: () => listInvestmentProducts() });

  const [editing, setEditing] = useState<InvestmentProduct | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState<{
    bankId: number; name: string; kind: InvestmentProductKind; noteNumber: string; principalAmount: string;
    activeFromYear: number; activeFromMonth: number;
    activeToYear: number | null; activeToMonth: number | null;
  }>({
    bankId: 0, name: "", kind: "cdb", noteNumber: "", principalAmount: "",
    activeFromYear: today.getFullYear(), activeFromMonth: today.getMonth() + 1,
    activeToYear: null, activeToMonth: null,
  });

  const open = (p: InvestmentProduct | null) => {
    setEditing(p);
    if (p) setForm({
      bankId: p.bankId, name: p.name, kind: p.kind, noteNumber: p.noteNumber ?? "", principalAmount: p.principalAmount ?? "",
      activeFromYear: p.activeFromYear, activeFromMonth: p.activeFromMonth,
      activeToYear: p.activeToYear, activeToMonth: p.activeToMonth,
    });
    else setForm({ bankId: banksQuery.data?.[0]?.id ?? 0, name: "", kind: "cdb", noteNumber: "", principalAmount: "",
      activeFromYear: today.getFullYear(), activeFromMonth: today.getMonth() + 1,
      activeToYear: null, activeToMonth: null });
    setShowCreate(true);
  };

  const save = useMutation({
    mutationFn: async () => {
      const body = {
        bankId: form.bankId, name: form.name.trim(), kind: form.kind,
        noteNumber: form.noteNumber || null,
        principalAmount: form.principalAmount.trim() ? norm(form.principalAmount) : null,
        activeFromYear: form.activeFromYear, activeFromMonth: form.activeFromMonth,
        activeToYear: form.activeToYear, activeToMonth: form.activeToMonth,
      };
      if (editing) return patchInvestmentProduct(editing.id, body);
      return createInvestmentProduct(body);
    },
    onSuccess: () => { toast({ title: "Produto salvo" }); setShowCreate(false); qc.invalidateQueries({ queryKey: getListInvestmentProductsQueryKey() }); },
    onError: (e: Error) => toast({ variant: "destructive", title: "Erro", description: e.message }),
  });

  return (
    <Card className="mt-4">
      <CardHeader className="flex flex-row items-center justify-between">
        <div><CardTitle>Produtos</CardTitle><CardDescription>Aplicações por banco, com vigência.</CardDescription></div>
        {isAdmin && (
          <Button variant="outline" onClick={() => open(null)} disabled={!banksQuery.data?.length} data-testid="add-product">
            <Plus className="w-4 h-4 mr-2" />Novo produto
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {productsQuery.isLoading ? <Skeleton className="h-24 w-full" /> :
         !productsQuery.data?.length ? (
          <div className="text-center py-10 text-muted-foreground">
            <Package className="w-10 h-10 mx-auto mb-2 opacity-30" />
            <p>Nenhum produto cadastrado.</p>
            {!banksQuery.data?.length && isAdmin && <p className="text-sm mt-1">Cadastre um banco antes.</p>}
          </div>
         ) : (
          <Table>
            <TableHeader><TableRow><TableHead>Banco</TableHead><TableHead>Produto</TableHead><TableHead>Tipo</TableHead><TableHead>Vigência</TableHead>{isAdmin && <TableHead></TableHead>}</TableRow></TableHeader>
            <TableBody>
              {productsQuery.data.map((p) => (
                <TableRow key={p.id}>
                  <TableCell>{p.bankName}</TableCell>
                  <TableCell className="font-medium">{p.name}{p.noteNumber && <span className="text-muted-foreground text-xs ml-2">#{p.noteNumber}</span>}</TableCell>
                  <TableCell><Badge variant="outline">{KIND_LABEL[p.kind]}</Badge></TableCell>
                  <TableCell className="text-sm">
                    {String(p.activeFromMonth).padStart(2, "0")}/{p.activeFromYear} —{" "}
                    {p.activeToYear ? `${String(p.activeToMonth).padStart(2, "0")}/${p.activeToYear}` : "ativo"}
                  </TableCell>
                  {isAdmin && <TableCell className="text-right"><Button variant="ghost" size="sm" onClick={() => open(p)} data-testid={`edit-product-${p.id}`}><Pencil className="w-4 h-4" /></Button></TableCell>}
                </TableRow>
              ))}
            </TableBody>
          </Table>
         )}
      </CardContent>

      <Dialog open={showCreate} onOpenChange={setShowCreate}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>{editing ? "Editar produto" : "Novo produto"}</DialogTitle><DialogDescription>Defina banco, tipo e vigência.</DialogDescription></DialogHeader>
          <div className="grid gap-4 py-2">
            <div><Label>Banco</Label>
              <Select value={String(form.bankId)} onValueChange={(v) => setForm({ ...form, bankId: Number(v) })}>
                <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
                <SelectContent>{banksQuery.data?.map((b) => <SelectItem key={b.id} value={String(b.id)}>{b.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div><Label>Nome</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ex.: CDB Liq. Diária" data-testid="product-name" /></div>
            <div><Label>Tipo</Label>
              <Select value={form.kind} onValueChange={(v) => setForm({ ...form, kind: v as InvestmentProductKind })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{(Object.keys(KIND_LABEL) as InvestmentProductKind[]).map((k) => <SelectItem key={k} value={k}>{KIND_LABEL[k]}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div><Label>Nº da nota (opcional)</Label><Input value={form.noteNumber} onChange={(e) => setForm({ ...form, noteNumber: e.target.value })} /></div>
            <div>
              <Label>Valor aplicado (principal)</Label>
              <Input type="text" inputMode="decimal" value={form.principalAmount} placeholder="0,00" onChange={(e) => setForm({ ...form, principalAmount: e.target.value })} data-testid="product-principal" />
              <p className="text-xs text-muted-foreground mt-1">Base para o cálculo do rendimento mensal. Deixe em branco para tratar como 0.</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div><Label>Ativo de</Label>
                <div className="flex gap-1">
                  <Input type="number" min={1} max={12} value={form.activeFromMonth} onChange={(e) => setForm({ ...form, activeFromMonth: Number(e.target.value) || 1 })} className="w-16" />
                  <Input type="number" min={2024} max={2030} value={form.activeFromYear} onChange={(e) => setForm({ ...form, activeFromYear: Number(e.target.value) || today.getFullYear() })} className="w-24" />
                </div>
              </div>
              <div><Label>Até (opcional)</Label>
                <div className="flex gap-1">
                  <Input type="number" min={1} max={12} value={form.activeToMonth ?? ""} onChange={(e) => setForm({ ...form, activeToMonth: e.target.value ? Number(e.target.value) : null })} className="w-16" />
                  <Input type="number" min={2024} max={2030} value={form.activeToYear ?? ""} onChange={(e) => setForm({ ...form, activeToYear: e.target.value ? Number(e.target.value) : null })} className="w-24" />
                </div>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setShowCreate(false)}>Cancelar</Button>
            <Button onClick={() => save.mutate()} disabled={save.isPending || !form.name.trim() || !form.bankId} data-testid="save-product">Salvar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

// ---------- POSITIONS ----------

interface PositionDraft {
  grossValue: string; irProvision: string;
}

const CROSSCHECK_TONE: Record<CrossCheckStatus, { label: string; cls: string }> = {
  ok: { label: "OK", cls: "bg-green-50 text-green-700 border-green-200" },
  warn: { label: "Revisar", cls: "bg-yellow-50 text-yellow-700 border-yellow-200" },
  fail: { label: "Falha", cls: "bg-destructive/5 text-destructive border-destructive/30" },
};

function CrossStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <span className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</span>
      <span className="font-mono text-sm">{value}</span>
    </div>
  );
}

function CrossDirectionRow({
  label,
  dir,
  showIr,
}: {
  label: string;
  dir: InvestmentCrossCheckDirection;
  showIr?: boolean;
}) {
  const tone = CROSSCHECK_TONE[dir.status];
  const testId = label.toLowerCase();
  return (
    <div
      className="flex flex-wrap items-center gap-x-8 gap-y-2 rounded-md border p-3"
      data-testid={`crosscheck-${testId}`}
    >
      <div className="flex min-w-28 items-center gap-2">
        <Badge variant="outline" className={tone.cls} data-testid={`crosscheck-status-${testId}`}>
          {tone.label}
        </Badge>
        <span className="font-medium">{label}</span>
      </div>
      <CrossStat label="CSV" value={formatBRL(dir.csvAmount)} />
      <CrossStat label="Manual" value={formatBRL(dir.manualAmount)} />
      <CrossStat label="Diferença" value={formatBRL(dir.difference)} />
      {showIr && dir.impliedIr !== undefined && (
        <>
          <CrossStat label="IR implícito" value={formatBRL(dir.impliedIr)} />
          <CrossStat
            label="IR %"
            value={
              dir.impliedIrPct !== undefined ? `${(dir.impliedIrPct * 100).toFixed(2)}%` : "—"
            }
          />
        </>
      )}
      {dir.note && <span className="w-full text-xs text-muted-foreground">{dir.note}</span>}
    </div>
  );
}

function CrossCheckPanel({ year, month }: { year: number; month: number }) {
  const q = useQuery({
    queryKey: getGetInvestmentCrossCheckQueryKey(year, month),
    queryFn: () => getInvestmentCrossCheck(year, month),
  });
  const data = q.data;
  return (
    <Card className="mt-4" data-testid="crosscheck-panel">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ArrowRightLeft className="h-5 w-5" /> Conferência com o fluxo de caixa (CSV)
        </CardTitle>
        <CardDescription>
          Comparação informativa entre os lançamentos manuais e o caixa de investimentos do CSV.
          Não afeta a conciliação de caixa.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {q.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : !data ? null : !data.hasCashflow ? (
          <p className="text-sm text-muted-foreground" data-testid="crosscheck-no-cashflow">
            Sem CSV importado para {formatYearMonthPt(year, month)}.
          </p>
        ) : (
          <div className="space-y-3">
            <CrossDirectionRow label="Aporte" dir={data.aporte} />
            <CrossDirectionRow label="Resgate" dir={data.resgate} showIr />
            {data.unknown.status === "warn" && (
              <div
                className="rounded-md border border-yellow-200 bg-yellow-50 p-3 text-sm text-yellow-800"
                data-testid="crosscheck-unknown"
              >
                <strong>Categoria de investimento não reconhecida.</strong> Não somada em nenhuma
                direção: {data.unknown.labels.join(", ")} ({formatBRL(data.unknown.totalAmount)}).
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function PositionsTab({ isAdmin }: { isAdmin: boolean }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  // Single source of truth: global period context driven by the header PeriodSelector.
  const { period } = usePeriod();
  const { year, month } = period;
  const [drafts, setDrafts] = useState<Record<number, PositionDraft>>({});

  // Discard unsaved drafts whenever the period changes so values typed for
  // one month are never accidentally saved into another.
  useEffect(() => {
    setDrafts({});
  }, [year, month]);

  const positionsQuery = useQuery({
    queryKey: getGetInvestmentPositionsQueryKey(year, month),
    queryFn: () => getInvestmentPositions(year, month),
  });

  const update = (id: number, key: keyof PositionDraft, val: string) =>
    setDrafts((d) => ({ ...d, [id]: { ...(d[id] ?? blankDraft()), [key]: val } }));

  const save = useMutation({
    mutationFn: async () => {
      const positions = Object.entries(drafts)
        .filter(([, d]) => d.grossValue || d.irProvision)
        .map(([id, d]) => ({
          investmentProductId: Number(id),
          grossValue: norm(d.grossValue),
          irProvision: norm(d.irProvision || "0"),
        }));
      if (positions.length === 0) return { year, month, upserted: 0 };
      return putInvestmentPositions(year, month, { positions });
    },
    onSuccess: () => { toast({ title: "Posições salvas" }); setDrafts({}); qc.invalidateQueries({ queryKey: getGetInvestmentPositionsQueryKey(year, month) }); },
    onError: (e: Error) => toast({ variant: "destructive", title: "Erro", description: e.message }),
  });

  const rows = positionsQuery.data?.rows ?? [];
  // Effective gross/IR come from the draft when present, otherwise from the saved row.
  const effectiveGross = (r: (typeof rows)[number]) => {
    const d = drafts[r.investmentProductId];
    return d?.grossValue !== undefined && d.grossValue !== "" ? Number(norm(d.grossValue)) : Number(r.grossValue ?? 0);
  };
  const effectiveIr = (r: (typeof rows)[number]) => {
    const d = drafts[r.investmentProductId];
    return d?.irProvision !== undefined && d.irProvision !== "" ? Number(norm(d.irProvision)) : Number(r.irProvision ?? 0);
  };
  const derivedNet = (r: (typeof rows)[number]) => effectiveGross(r) - effectiveIr(r);
  const totalNet = rows.reduce((s, r) => {
    const v = derivedNet(r);
    return s + (Number.isFinite(v) ? v : 0);
  }, 0);

  return (
    <>
    {isAdmin && <CrossCheckPanel year={year} month={month} />}
    <Card className="mt-4">
      <CardHeader className="flex flex-row items-center justify-between flex-wrap gap-4">
        <div>
          <CardTitle>Posições — {formatYearMonthPt(year, month)}</CardTitle>
          <CardDescription>Total líquido: <strong>{formatBRL(totalNet)}</strong></CardDescription>
        </div>
        {isAdmin && (
          <Button onClick={() => save.mutate()} disabled={save.isPending || Object.keys(drafts).length === 0} data-testid="save-positions">
            <Save className="w-4 h-4 mr-2" /> Salvar
          </Button>
        )}
      </CardHeader>
      <CardContent className="overflow-x-auto">
        {positionsQuery.isLoading ? <Skeleton className="h-32 w-full" /> :
         rows.length === 0 ? (
          <div className="text-center py-10 text-muted-foreground">
            <TrendingUp className="w-10 h-10 mx-auto mb-2 opacity-30" />
            <p>Nenhum produto ativo em {formatYearMonthPt(year, month)}.</p>
          </div>
         ) : (
          <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Banco / Produto</TableHead>
                <TableHead className="text-right">Principal</TableHead>
                <TableHead className="text-right">Bruto</TableHead>
                <TableHead className="text-right">IR provisão</TableHead>
                <TableHead className="text-right">Líquido</TableHead>
                <TableHead className="text-right">Rend. mês</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const hasEntry = r.grossValue != null || drafts[r.investmentProductId]?.grossValue;
                return (
                <TableRow key={r.investmentProductId} data-testid={`position-row-${r.investmentProductId}`}>
                  <TableCell className="font-medium">
                    <div>{r.productName}</div>
                    <div className="text-xs text-muted-foreground">{r.bankName} · {KIND_LABEL[r.kind]}</div>
                  </TableCell>
                  <TableCell className="text-right font-mono">{formatBRL(Number(r.principalAmount ?? 0))}</TableCell>
                  {(["grossValue", "irProvision"] as const).map((field) => (
                    <TableCell key={field} className="text-right">
                      {isAdmin ? (
                        <Input
                          type="text" inputMode="decimal" className="text-right w-28 ml-auto"
                          defaultValue={r[field] ?? ""}
                          placeholder="0,00"
                          onChange={(e) => update(r.investmentProductId, field, e.target.value)}
                          data-testid={`position-${field}-${r.investmentProductId}`}
                        />
                      ) : (
                        <span className="font-mono">{r[field] ? formatBRL(r[field]!) : "—"}</span>
                      )}
                    </TableCell>
                  ))}
                  <TableCell className="text-right font-mono" data-testid={`position-netValue-${r.investmentProductId}`}>
                    {hasEntry ? formatBRL(derivedNet(r)) : "—"}
                  </TableCell>
                  <TableCell className="text-right font-mono" data-testid={`position-monthYield-${r.investmentProductId}`}>
                    {r.monthYield != null ? formatBRL(r.monthYield) : "—"}
                  </TableCell>
                </TableRow>
              );
              })}
            </TableBody>
          </Table>
          {positionsQuery.data?.isBaseMonth && <p className="mt-3 text-xs text-muted-foreground">{INVESTMENT_BASE_MONTH_EXPLANATION}</p>}
          </>
         )}
      </CardContent>
    </Card>
    </>
  );
}

// ---------- EVENTS (aporte / resgate) ----------

const EVENT_KIND_LABEL: Record<InvestmentEventKind, string> = {
  aporte: "Aporte", resgate: "Resgate",
};

type EventSortKey = "product" | "competencia" | "kind";

function sortIcon(key: EventSortKey, active: EventSortKey, dir: "asc" | "desc") {
  if (key !== active) return <ArrowUpDown className="w-3 h-3 ml-1 opacity-40" />;
  return dir === "asc"
    ? <ArrowUp className="w-3 h-3 ml-1" />
    : <ArrowDown className="w-3 h-3 ml-1" />;
}

function applyEventSortFilter(
  events: InvestmentEvent[],
  productName: (id: number) => string,
  sortKey: EventSortKey,
  sortDir: "asc" | "desc",
  filterKind: "all" | InvestmentEventKind,
): InvestmentEvent[] {
  let rows = filterKind === "all" ? events : events.filter((e) => e.kind === filterKind);
  rows = [...rows].sort((a, b) => {
    let cmp = 0;
    if (sortKey === "product") {
      cmp = productName(a.investmentProductId).localeCompare(productName(b.investmentProductId), "pt-BR");
    } else if (sortKey === "competencia") {
      cmp = a.year !== b.year ? a.year - b.year : a.month - b.month;
    } else {
      cmp = a.kind.localeCompare(b.kind, "pt-BR");
    }
    return sortDir === "asc" ? cmp : -cmp;
  });
  return rows;
}

export function EventsTab() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const productsQuery = useQuery({ queryKey: getListInvestmentProductsQueryKey(), queryFn: () => listInvestmentProducts() });
  const [filterProduct, setFilterProduct] = useState<number | "all">("all");
  const [filterKind, setFilterKind] = useState<"all" | InvestmentEventKind>("all");
  const [sortKey, setSortKey] = useState<EventSortKey>("competencia");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const eventsParams = filterProduct === "all" ? undefined : { productId: filterProduct };
  const eventsQuery = useQuery({
    queryKey: getListInvestmentEventsQueryKey(eventsParams),
    queryFn: () => listInvestmentEvents(eventsParams),
  });

  const blankForm = () => ({
    investmentProductId: productsQuery.data?.[0]?.id ?? 0,
    kind: "aporte" as InvestmentEventKind,
    year: today.getFullYear(),
    month: today.getMonth() + 1,
    amount: "",
    notes: "",
  });

  const [dialogMode, setDialogMode] = useState<"create" | "edit">("create");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [showDialog, setShowDialog] = useState(false);
  const [form, setForm] = useState<{
    investmentProductId: number; kind: InvestmentEventKind; year: number; month: number; amount: string; notes: string;
  }>(blankForm());

  const openCreate = () => {
    setForm(blankForm());
    setDialogMode("create");
    setEditingId(null);
    setShowDialog(true);
  };

  const openEdit = (ev: InvestmentEvent) => {
    setForm({
      investmentProductId: ev.investmentProductId,
      kind: ev.kind,
      year: ev.year,
      month: ev.month,
      amount: String(ev.amount).replace(".", ","),
      notes: ev.notes ?? "",
    });
    setDialogMode("edit");
    setEditingId(ev.id);
    setShowDialog(true);
  };

  // Events change effective principal + monthly yield, so refresh both events
  // and any cached positions grids.
  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: getListInvestmentEventsQueryKey() });
    qc.invalidateQueries({
      predicate: (query) =>
        Array.isArray(query.queryKey) &&
        typeof query.queryKey[0] === "string" &&
        query.queryKey[0].includes("/investments/positions"),
    });
  };

  const create = useMutation({
    mutationFn: async () =>
      createInvestmentEvent({
        investmentProductId: form.investmentProductId,
        kind: form.kind,
        year: form.year,
        month: form.month,
        amount: norm(form.amount),
        notes: form.notes.trim() || null,
      }),
    onSuccess: () => { toast({ title: "Movimentação registrada" }); setShowDialog(false); invalidateAll(); },
    onError: (e: Error) => toast({ variant: "destructive", title: "Erro", description: e.message }),
  });

  const update = useMutation({
    mutationFn: async () =>
      patchInvestmentEvent(editingId!, {
        kind: form.kind,
        year: form.year,
        month: form.month,
        amount: norm(form.amount),
        notes: form.notes.trim() || null,
      }),
    onSuccess: () => { toast({ title: "Movimentação atualizada" }); setShowDialog(false); invalidateAll(); },
    onError: (e: Error) => toast({ variant: "destructive", title: "Erro", description: e.message }),
  });

  const remove = useMutation({
    mutationFn: async (id: number) => deleteInvestmentEvent(id),
    onSuccess: () => { toast({ title: "Movimentação removida" }); invalidateAll(); },
    onError: (e: Error) => toast({ variant: "destructive", title: "Erro", description: e.message }),
  });

  const productName = (id: number) => productsQuery.data?.find((p) => p.id === id)?.name ?? `#${id}`;
  const amountValid = form.amount.trim() !== "" && Number(norm(form.amount)) > 0;
  const isSaving = dialogMode === "create" ? create.isPending : update.isPending;
  const handleSave = () => dialogMode === "create" ? create.mutate() : update.mutate();

  const handleSortClick = (key: EventSortKey) => {
    if (sortKey === key) {
      setSortDir((d) => d === "asc" ? "desc" : "asc");
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  };

  const sortedFiltered = eventsQuery.data
    ? applyEventSortFilter(eventsQuery.data, productName, sortKey, sortDir, filterKind)
    : [];

  const SortableHead = ({ col, label, className }: { col: EventSortKey; label: string; className?: string }) => (
    <TableHead className={className}>
      <button
        className="flex items-center gap-0.5 hover:text-foreground transition-colors text-sm font-medium"
        onClick={() => handleSortClick(col)}
        data-testid={`sort-${col}`}
      >
        {label}{sortIcon(col, sortKey, sortDir)}
      </button>
    </TableHead>
  );

  return (
    <Card className="mt-4">
      <CardHeader className="flex flex-row items-center justify-between flex-wrap gap-4">
        <div>
          <CardTitle>Movimentações</CardTitle>
          <CardDescription>Aportes e resgates por produto. Ajustam o principal efetivo e o rendimento mensal, sem afetar o caixa.</CardDescription>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <Select value={filterProduct === "all" ? "all" : String(filterProduct)} onValueChange={(v) => setFilterProduct(v === "all" ? "all" : Number(v))}>
            <SelectTrigger className="w-52" data-testid="event-filter-product"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todos os produtos</SelectItem>
              {productsQuery.data?.map((p) => <SelectItem key={p.id} value={String(p.id)}>{p.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={filterKind} onValueChange={(v) => setFilterKind(v as "all" | InvestmentEventKind)}>
            <SelectTrigger className="w-40" data-testid="event-filter-kind"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todos os tipos</SelectItem>
              {(Object.keys(EVENT_KIND_LABEL) as InvestmentEventKind[]).map((k) => (
                <SelectItem key={k} value={k}>{EVENT_KIND_LABEL[k]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" onClick={openCreate} disabled={!productsQuery.data?.length} data-testid="add-event">
            <Plus className="w-4 h-4 mr-2" />Registrar
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {eventsQuery.isLoading ? <Skeleton className="h-24 w-full" /> :
         !eventsQuery.data?.length ? (
          <div className="text-center py-10 text-muted-foreground">
            <ArrowRightLeft className="w-10 h-10 mx-auto mb-2 opacity-30" />
            <p>Nenhuma movimentação registrada.</p>
          </div>
         ) : sortedFiltered.length === 0 ? (
          <div className="text-center py-10 text-muted-foreground">
            <p>Nenhuma movimentação para os filtros selecionados.</p>
          </div>
         ) : (
          <Table>
            <TableHeader><TableRow>
              <SortableHead col="product" label="Produto" />
              <SortableHead col="competencia" label="Competência" />
              <SortableHead col="kind" label="Tipo" />
              <TableHead className="text-right">Valor</TableHead>
              <TableHead>Observações</TableHead>
              <TableHead></TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {sortedFiltered.map((ev) => (
                <TableRow key={ev.id} data-testid={`event-row-${ev.id}`}>
                  <TableCell className="font-medium">{productName(ev.investmentProductId)}</TableCell>
                  <TableCell>{String(ev.month).padStart(2, "0")}/{ev.year}</TableCell>
                  <TableCell><Badge variant={ev.kind === "aporte" ? "default" : "outline"}>{EVENT_KIND_LABEL[ev.kind]}</Badge></TableCell>
                  <TableCell className="text-right font-mono">{formatBRL(ev.amount)}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">{ev.notes || "—"}</TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-1">
                      <Button variant="ghost" size="sm" onClick={() => openEdit(ev)} data-testid={`edit-event-${ev.id}`}>
                        <Pencil className="w-4 h-4 text-muted-foreground" />
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => remove.mutate(ev.id)} disabled={remove.isPending} data-testid={`delete-event-${ev.id}`}>
                        <Trash2 className="w-4 h-4 text-destructive" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
         )}
      </CardContent>

      <Dialog open={showDialog} onOpenChange={setShowDialog}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{dialogMode === "create" ? "Registrar movimentação" : "Editar movimentação"}</DialogTitle>
            <DialogDescription>Aporte adiciona e resgate reduz o principal efetivo a partir da competência informada.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div><Label>Produto</Label>
              <Select value={String(form.investmentProductId)} onValueChange={(v) => setForm({ ...form, investmentProductId: Number(v) })} disabled={dialogMode === "edit"}>
                <SelectTrigger data-testid="event-product"><SelectValue placeholder="Selecione" /></SelectTrigger>
                <SelectContent>{productsQuery.data?.map((p) => <SelectItem key={p.id} value={String(p.id)}>{p.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div><Label>Tipo</Label>
              <Select value={form.kind} onValueChange={(v) => setForm({ ...form, kind: v as InvestmentEventKind })}>
                <SelectTrigger data-testid="event-kind"><SelectValue /></SelectTrigger>
                <SelectContent>{(Object.keys(EVENT_KIND_LABEL) as InvestmentEventKind[]).map((k) => <SelectItem key={k} value={k}>{EVENT_KIND_LABEL[k]}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div><Label>Competência</Label>
                <div className="flex gap-1">
                  <Input type="number" min={1} max={12} value={form.month} onChange={(e) => setForm({ ...form, month: Number(e.target.value) || 1 })} className="w-16" data-testid="event-month" />
                  <Input type="number" min={2024} max={2030} value={form.year} onChange={(e) => setForm({ ...form, year: Number(e.target.value) || today.getFullYear() })} className="w-24" data-testid="event-year" />
                </div>
              </div>
              <div><Label>Valor</Label>
                <Input type="text" inputMode="decimal" value={form.amount} placeholder="0,00" onChange={(e) => setForm({ ...form, amount: e.target.value })} data-testid="event-amount" />
              </div>
            </div>
            <div><Label>Observações (opcional)</Label><Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} data-testid="event-notes" /></div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setShowDialog(false)}>Cancelar</Button>
            <Button onClick={handleSave} disabled={isSaving || !form.investmentProductId || !amountValid} data-testid="save-event">Salvar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function blankDraft(): PositionDraft {
  return { grossValue: "", irProvision: "" };
}
function norm(s: string): string {
  return s.replace(",", ".").trim() || "0";
}
