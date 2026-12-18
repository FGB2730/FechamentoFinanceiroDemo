import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Wallet, ArrowRight } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import type { InvestmentSummaryResponse } from "@workspace/api-client-react";
import { formatDashboardBRL } from "./dashboard-chart-ui";
import { INVESTMENT_BASE_MONTH_EXPLANATION } from "@/lib/investment-display";

export function InvestmentsSummaryCard({
  data,
}: {
  data: InvestmentSummaryResponse;
}) {
  const yieldValue = Number(data.monthYieldTotal);
  const isPositive = yieldValue > 0;
  const isNegative = yieldValue < 0;

  return (
    <Card
      className="h-full flex flex-col shadow-sm border-border/60 bg-muted/20"
      data-testid="investments-summary"
    >
      <CardHeader className="pb-4">
        <CardTitle className="text-base font-semibold flex items-center gap-2 text-foreground">
          <Wallet className="w-4 h-4 text-muted-foreground" />
          Investimentos Consolidados
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col flex-1 gap-6">
        <div>
          <p className="text-sm font-medium text-muted-foreground mb-1">
            Total Líquido
          </p>
          <p
            className="text-3xl font-semibold tracking-tight text-foreground"
            data-testid="investments-net"
          >
            {formatDashboardBRL(data.netTotal)}
          </p>
        </div>
        <div>
          <p className="text-sm font-medium text-muted-foreground mb-1">
            Rendimento do Mês
          </p>
          <p
            className={`text-xl font-medium tracking-tight ${isPositive ? "text-emerald-600 dark:text-emerald-500" : isNegative ? "text-destructive" : "text-foreground"}`}
            data-testid="investments-yield"
          >
            {data.monthYieldTotal != null ? formatDashboardBRL(data.monthYieldTotal) : "—"}
          </p>
          {data.isBaseMonth && <p className="mt-1 text-xs text-muted-foreground">{INVESTMENT_BASE_MONTH_EXPLANATION}</p>}
        </div>

        <div className="mt-auto pt-6">
          <Link href="/investimentos">
            <Button
              variant="outline"
              className="w-full justify-between group bg-background hover:bg-muted"
              data-testid="link-investments"
            >
              Ver carteira detalhada
              <ArrowRight className="w-4 h-4 text-muted-foreground group-hover:text-foreground transition-colors" />
            </Button>
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}

export function DashboardSkeletons() {
  return (
    <div className="flex flex-col gap-6" data-testid="dashboard-loading">
      {[4, 3].map((cardCount, rowIndex) => (
        <div key={cardCount} className="space-y-3">
          <div className="h-4 w-36 animate-pulse rounded-md bg-muted" />
          <div
            className={
              rowIndex === 0
                ? "grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
                : "grid grid-cols-1 gap-4 md:grid-cols-3"
            }
          >
            {Array.from({ length: cardCount }).map((_, cardIndex) => (
              <Card
                key={cardIndex}
                className="shadow-sm border-border/60"
              >
                <CardHeader className="pb-2">
                  <div className="h-4 w-3/4 animate-pulse rounded-md bg-muted" />
                </CardHeader>
                <CardContent>
                  <div className="h-7 w-2/3 mb-4 animate-pulse rounded-md bg-muted" />
                  <div className="flex gap-2">
                    <div className="h-4 w-12 animate-pulse rounded-md bg-muted" />
                    <div className="h-4 w-12 animate-pulse rounded-md bg-muted" />
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      ))}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2 shadow-sm border-border/60 min-h-[300px] flex flex-col">
          <CardHeader className="pb-6">
            <div className="h-5 w-64 animate-pulse rounded-md bg-muted" />
          </CardHeader>
          <CardContent className="flex-1">
            <div className="w-full h-full animate-pulse rounded-md bg-muted" />
          </CardContent>
        </Card>
        <Card className="shadow-sm border-border/60 min-h-[300px] flex flex-col">
          <CardHeader className="pb-4">
            <div className="h-5 w-48 animate-pulse rounded-md bg-muted" />
          </CardHeader>
          <CardContent className="flex flex-col flex-1 gap-6">
            <div>
              <div className="h-4 w-24 mb-2 animate-pulse rounded-md bg-muted" />
              <div className="h-9 w-full animate-pulse rounded-md bg-muted" />
            </div>
            <div>
              <div className="h-4 w-32 mb-2 animate-pulse rounded-md bg-muted" />
              <div className="h-7 w-3/4 animate-pulse rounded-md bg-muted" />
            </div>
            <div className="pt-6 mt-auto">
              <div className="h-10 w-full animate-pulse rounded-md bg-muted" />
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
