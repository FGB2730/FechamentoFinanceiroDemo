import { Card, CardContent } from "@/components/ui/card";
import type { DashboardKpisResponse } from "@workspace/api-client-react";
import {
  formatDashboardBRL,
  formatCompactBRL,
  KpiComparison,
} from "./dashboard-chart-ui";
import { ArrowRight } from "lucide-react";
import { Link } from "wouter";

function formatBrDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : iso;
}

export function ExecutiveKpisGrid({ data }: { data: DashboardKpisResponse }) {
  const receivables = data.receivablesPosition;
  const totalIncludesReceivables = data.combinedPositionTotal != null;

  return (
    <div className="space-y-6">
      <section
        className="space-y-3"
        aria-labelledby="dashboard-performance-heading"
      >
        <div>
          <h2
            id="dashboard-performance-heading"
            className="text-sm font-semibold uppercase tracking-[0.12em] text-muted-foreground"
          >
            Desempenho do mês
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            O que aconteceu na operação durante a competência.
          </p>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {/* 1. Faturamento */}
      <Card
        className="flex flex-col shadow-sm border-border/60"
        data-testid="kpi-faturamento"
      >
        <CardContent className="p-4 flex flex-col gap-2 h-full">
          <div className="flex justify-between items-start">
            <h3 className="text-sm font-medium text-muted-foreground leading-tight">
              Faturamento
            </h3>
          </div>
          <div
            className={`text-2xl tracking-tight ${data.faturamento.value == null ? "text-muted-foreground font-medium text-lg" : "font-semibold text-foreground"}`}
            data-testid="kpi-faturamento-value"
          >
            {data.faturamento.value == null
              ? "Pendente"
              : formatDashboardBRL(data.faturamento.value)}
          </div>
          <p className="text-[11px] text-muted-foreground leading-tight mt-auto">
            Regime de competência
          </p>
          <div className="flex flex-wrap items-center gap-1.5 mt-1 min-h-[20px]">
            <KpiComparison
              pct={data.faturamento.momPct}
              delta={data.faturamento.momDelta}
              label="MoM"
              testId="kpi-faturamento-mom"
            />
            <KpiComparison
              pct={data.faturamento.yoyPct}
              delta={data.faturamento.yoyDelta}
              label="YoY"
              testId="kpi-faturamento-yoy"
            />
          </div>
        </CardContent>
      </Card>

      {/* 2. Receita Recebida */}
      <Card
        className="flex flex-col shadow-sm border-border/60"
        data-testid="kpi-receita"
      >
        <CardContent className="p-4 flex flex-col gap-2 h-full">
          <div className="flex justify-between items-start">
            <h3 className="text-sm font-medium text-muted-foreground leading-tight">
              Receita Recebida
            </h3>
          </div>
          <div
            className="text-2xl tracking-tight font-semibold text-foreground"
            data-testid="kpi-receita-value"
          >
            {formatDashboardBRL(data.receitaRecebida.value)}
          </div>
          <p className="text-[11px] text-muted-foreground leading-tight mt-auto">
            Entrada em caixa
          </p>
          <div className="flex flex-wrap items-center gap-1.5 mt-1 min-h-[20px]">
            <KpiComparison
              pct={data.receitaRecebida.momPct}
              delta={data.receitaRecebida.momDelta}
              label="MoM"
              testId="kpi-receita-mom"
            />
            <KpiComparison
              pct={data.receitaRecebida.yoyPct}
              delta={data.receitaRecebida.yoyDelta}
              label="YoY"
              testId="kpi-receita-yoy"
            />
          </div>
        </CardContent>
      </Card>

      {/* 3. Resultado Operacional */}
      <Card
        className="flex flex-col shadow-sm border-border/60"
        data-testid="kpi-resultado"
      >
        <CardContent className="p-4 flex flex-col gap-2 h-full">
          <div className="flex justify-between items-start">
            <h3 className="text-sm font-medium text-muted-foreground leading-tight">
              Resultado Operacional
            </h3>
          </div>
          <div
            className="text-2xl tracking-tight font-semibold text-foreground"
            data-testid="kpi-resultado-value"
          >
            {formatDashboardBRL(data.resultadoOperacional.value)}
          </div>
          <p
            className="text-[11px] text-muted-foreground leading-tight mt-auto"
            title={`Margem operacional: ${data.operatingAnalysis.margemOperacional != null ? (data.operatingAnalysis.margemOperacional * 100).toFixed(1).replace(".", ",") + "%" : "N/D"} | Resultado Gerencial: ${formatDashboardBRL(data.resultadoGerencial.value)}`}
          >
            Margem{" "}
            {data.operatingAnalysis.margemOperacional != null
              ? (data.operatingAnalysis.margemOperacional * 100)
                  .toFixed(1)
                  .replace(".", ",") + "%"
              : "N/D"}{" "}
            · Gerencial{" "}
            {formatCompactBRL(Number(data.resultadoGerencial.value))}
          </p>
          <div className="flex flex-wrap items-center gap-1.5 mt-1 min-h-[20px]">
            <KpiComparison
              pct={data.resultadoOperacional.momPct}
              delta={data.resultadoOperacional.momDelta}
              label="MoM"
              testId="kpi-resultado-mom"
            />
            <KpiComparison
              pct={data.resultadoOperacional.yoyPct}
              delta={data.resultadoOperacional.yoyDelta}
              label="YoY"
              testId="kpi-resultado-yoy"
            />
          </div>
        </CardContent>
      </Card>

      {/* 4. Variação de Caixa */}
      <Card
        className="flex flex-col shadow-sm border-border/60"
        data-testid="kpi-variacao"
      >
        <CardContent className="p-4 flex flex-col gap-2 h-full">
          <div className="flex justify-between items-start">
            <h3 className="text-sm font-medium text-muted-foreground leading-tight">
              Variação de Caixa
            </h3>
          </div>
          <div
            className="text-2xl tracking-tight font-semibold text-foreground"
            data-testid="kpi-variacao-value"
          >
            {formatDashboardBRL(data.geracaoCaixa.value)}
          </div>
          <p className="text-[11px] text-muted-foreground leading-tight mt-auto">
            Entradas menos saídas
          </p>
          <div className="flex flex-wrap items-center gap-1.5 mt-1 min-h-[20px]">
            <KpiComparison
              pct={data.geracaoCaixa.momPct}
              delta={data.geracaoCaixa.momDelta}
              label="MoM"
              testId="kpi-variacao-mom"
            />
            <KpiComparison
              pct={data.geracaoCaixa.yoyPct}
              delta={data.geracaoCaixa.yoyDelta}
              label="YoY"
              testId="kpi-variacao-yoy"
            />
          </div>
        </CardContent>
      </Card>
        </div>
      </section>

      <section
        className="space-y-3"
        aria-labelledby="dashboard-position-heading"
      >
        <div>
          <h2
            id="dashboard-position-heading"
            className="text-sm font-semibold uppercase tracking-[0.12em] text-muted-foreground"
          >
            Posição financeira
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            O que está disponível agora e o que ainda está a receber.
          </p>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
      {/* 5. Saldo Disponível */}
      <Card
        className="flex flex-col shadow-sm border-border/60"
        data-testid="kpi-saldo-disponivel"
      >
        <CardContent className="p-4 flex flex-col gap-2 h-full">
          <div className="flex justify-between items-start">
            <h3 className="text-sm font-medium text-muted-foreground leading-tight">
              Saldo Disponível
            </h3>
          </div>
          <div
            className="text-2xl tracking-tight font-semibold text-foreground"
            data-testid="kpi-saldo-disponivel-value"
          >
            {formatDashboardBRL(data.saldoTotal.value)}
          </div>
          <p
            className="text-[11px] text-muted-foreground leading-tight mt-auto"
            title={`Caixa: ${formatDashboardBRL(data.availableFunds.cashInAccounts)} | Investimentos: ${formatDashboardBRL(data.availableFunds.investmentsNet)}`}
          >
            Caixa {formatDashboardBRL(data.availableFunds.cashInAccounts)} + aplicações{" "}
            {formatDashboardBRL(data.availableFunds.investmentsNet)}
          </p>
          <div className="flex flex-wrap items-center gap-1.5 mt-1 min-h-[20px]">
            <KpiComparison
              pct={data.saldoTotal.momPct}
              delta={data.saldoTotal.momDelta}
              label="MoM"
              testId="kpi-saldo-mom"
            />
            <KpiComparison
              pct={data.saldoTotal.yoyPct}
              delta={data.saldoTotal.yoyDelta}
              label="YoY"
              testId="kpi-saldo-yoy"
            />
          </div>
        </CardContent>
      </Card>

      {/* 6. Saldo a Receber */}
      <Link
        href="/receber"
        className="group block rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        data-testid="link-saldo-receber"
        aria-label="Abrir Contas a Receber"
      >
        <Card
          className="flex h-full flex-col border-border/60 shadow-sm transition-colors group-hover:border-primary/40 group-hover:bg-muted/20"
          data-testid="kpi-saldo-receber"
        >
          <CardContent className="flex h-full flex-col gap-2 p-4">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-sm font-medium leading-tight text-muted-foreground">
                Saldo a Receber
              </h3>
              <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
            </div>
            <div
              className={
                receivables
                  ? "text-2xl font-semibold tracking-tight text-foreground"
                  : "text-lg font-medium tracking-tight text-muted-foreground"
              }
              data-testid="kpi-saldo-receber-value"
            >
              {receivables
                ? formatDashboardBRL(receivables.totalOpenAmount)
                : "Não disponível"}
            </div>
            <p
              className="mt-auto text-[11px] leading-tight text-muted-foreground"
              data-testid="kpi-saldo-receber-detail"
            >
              {receivables
                ? `${receivables.totalRows} títulos de ${receivables.clientCount} clientes · posição em ${formatBrDate(receivables.referenceDate)}`
                : "Nenhuma fotografia associada a esta competência"}
            </p>
          </CardContent>
        </Card>
      </Link>

      {/* 7. Total */}
      <Card
        className="flex flex-col border-border/60 shadow-sm"
        data-testid="kpi-posicao-total"
      >
        <CardContent className="flex h-full flex-col gap-2 p-4">
          <div className="flex items-start justify-between">
            <h3 className="text-sm font-medium leading-tight text-muted-foreground">
              Total
            </h3>
          </div>
          <div
            className="text-2xl font-semibold tracking-tight text-foreground"
            data-testid="kpi-posicao-total-value"
          >
            {formatDashboardBRL(
              totalIncludesReceivables
                ? data.combinedPositionTotal
                : data.saldoTotal.value,
            )}
          </div>
          <p
            className="mt-auto text-[11px] leading-tight text-muted-foreground"
            data-testid="kpi-posicao-total-detail"
          >
            {totalIncludesReceivables
              ? "Disponível agora + valores com prazo de recebimento"
              : "Apenas saldo disponível · recebíveis não contabilizados"}
          </p>
        </CardContent>
      </Card>
        </div>
      </section>
    </div>
  );
}
