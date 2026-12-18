import { usePeriod } from "@/contexts/period-context";
import {
  useGetDashboardKpis,
  getGetDashboardKpisQueryKey,
  useGetDashboardInvestments,
  getGetDashboardInvestmentsQueryKey,
} from "@workspace/api-client-react";
import { AlertCircle, FileX } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import {
  DashboardSkeletons,
  InvestmentsSummaryCard,
} from "./dashboard-components";
import { ExecutiveKpisGrid } from "./dashboard-kpis";
import {
  FaturamentoHeroChart,
  MargemOperacionalChart,
  FaturamentoReceitaChart,
  ResultadoCaixaChart,
  ServicosProdutosChart,
  CustoEstruturaChart,
} from "./dashboard-charts";

function getErrorStatus(error: unknown): number | null {
  if (!error || typeof error !== "object" || !("status" in error)) return null;
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" ? status : null;
}

export function DashboardDataView() {
  const { period, periodText } = usePeriod();

  const {
    data: kpis,
    isLoading: kpisLoading,
    error: kpisError,
  } = useGetDashboardKpis(period.year, period.month, {
    query: {
      retry: false,
      queryKey: getGetDashboardKpisQueryKey(period.year, period.month),
    },
  });

  const {
    data: inv,
    isLoading: invLoading,
    error: invError,
  } = useGetDashboardInvestments(period.year, period.month, {
    query: {
      retry: false,
      queryKey: getGetDashboardInvestmentsQueryKey(period.year, period.month),
    },
  });

  if (kpisLoading || invLoading) {
    return <DashboardSkeletons />;
  }

  const is404 =
    getErrorStatus(kpisError) === 404 || getErrorStatus(invError) === 404;

  if (is404) {
    return (
      <Card
        className="border-dashed shadow-sm bg-muted/20 border-border/50 mt-6"
        data-testid="dashboard-not-published"
      >
        <CardContent className="flex flex-col items-center justify-center py-20 text-center">
          <div className="w-16 h-16 rounded-full bg-muted/50 flex items-center justify-center mb-5">
            <FileX className="w-8 h-8 text-muted-foreground" />
          </div>
          <h2 className="text-xl font-medium text-foreground">
            Período não publicado
          </h2>
          <p className="text-base text-muted-foreground max-w-md mt-2">
            Os indicadores executivos e a posição de investimentos de{" "}
            {periodText} ainda não foram consolidados.
          </p>
        </CardContent>
      </Card>
    );
  }

  if (kpisError || invError) {
    return (
      <Card
        className="border-destructive/30 bg-destructive/5 mt-6"
        data-testid="dashboard-error"
      >
        <CardContent className="flex flex-col items-center justify-center py-16 text-center text-destructive">
          <AlertCircle className="w-12 h-12 mb-4 opacity-80" />
          <h2 className="font-medium text-lg">
            Não foi possível carregar os dados
          </h2>
          <p className="text-sm opacity-80 mt-1 max-w-sm mx-auto">
            Ocorreu um erro ao buscar as informações do painel. Verifique sua
            conexão ou tente novamente mais tarde.
          </p>
        </CardContent>
      </Card>
    );
  }

  if (!kpis || !inv) return null;

  return (
    <div
      className="flex flex-col gap-8 mt-2 animate-in fade-in-50 duration-500"
      data-testid="dashboard-data-view"
    >
      <ExecutiveKpisGrid data={kpis} />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          <FaturamentoHeroChart data={kpis} />
        </div>
        <div>
          <InvestmentsSummaryCard data={inv} />
        </div>
      </div>

      <div className="space-y-6">
        <div className="border-b border-border/60 pb-2 mt-4">
          <h2 className="text-xl font-semibold tracking-tight text-foreground">
            Análises de Desempenho e Caixa
          </h2>
          <p className="text-sm text-muted-foreground mt-1">
            Tendências e composição da operação ao longo do tempo.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <FaturamentoReceitaChart data={kpis} />
          <CustoEstruturaChart data={kpis} />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <ServicosProdutosChart data={kpis} />
          <ResultadoCaixaChart data={kpis} />
        </div>

        <MargemOperacionalChart data={kpis} />
      </div>
    </div>
  );
}
