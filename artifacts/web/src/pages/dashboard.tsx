import { MonthlyCommentaryCard } from "@/components/dashboard/monthly-commentary-card";
import { DashboardDataView } from "@/components/dashboard/dashboard-data-view";

export default function Dashboard() {
  return (
    <div className="flex flex-col gap-6 p-8 max-w-7xl mx-auto w-full animate-in fade-in-50 duration-500">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight text-foreground">
          Visão Geral do Mês
        </h1>
        <p className="text-muted-foreground mt-2 text-lg">
          Resumo executivo do desempenho e da posição financeira, incluindo
          valores disponíveis, investimentos e recebíveis do período selecionado.
        </p>
      </div>

      <MonthlyCommentaryCard />

      <DashboardDataView />
    </div>
  );
}
