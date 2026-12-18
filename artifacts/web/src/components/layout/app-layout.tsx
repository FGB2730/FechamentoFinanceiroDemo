import { ReactNode } from "react";
import { Sidebar } from "./sidebar";
import { PeriodSelector } from "../period-selector";
import { ClosingStatusBadge } from "../closing-status-badge";
import { useLocation } from "wouter";
import { useGetMe } from "@workspace/api-client-react";
import {
  shouldShowClosingStatus,
  shouldShowPeriodSelector,
} from "./period-controls";

interface AppLayoutProps {
  children: ReactNode;
}

const routeTitles: Record<string, string> = {
  "/": "Visão Geral do Mês",
  "/fluxo-caixa": "Fluxo de Caixa",
  "/receber": "Contas a Receber",
  "/caixa-bancos": "Caixa & Bancos",
  "/investimentos": "Investimentos",
  "/posicoes-investimento": "Posições de Investimento",
  "/importacao": "Importação",
  "/reconciliacao": "Reconciliação",
  "/comentario": "Comentário Mensal",
  "/mapeamento": "Mapeamento de Categorias",
  "/admin": "Administração",
  "/configuracoes": "Configurações",
};

export function AppLayout({ children }: AppLayoutProps) {
  const [location] = useLocation();
  const { data: user } = useGetMe();
  const title = routeTitles[location.split("?")[0]] || "Fechamento Financeiro";
  const showClosingStatus = shouldShowClosingStatus(location);
  const showPeriodSelector = shouldShowPeriodSelector(location, user?.role);

  return (
    <div className="flex h-screen w-full bg-background overflow-hidden">
      <Sidebar />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <header className="h-16 border-b border-border bg-card flex items-center justify-between px-6 shrink-0 z-10 shadow-sm">
          <h1 className="text-xl font-semibold tracking-tight text-foreground truncate mr-4">
            {title}
          </h1>
          <div className="flex items-center gap-4 shrink-0">
            {showClosingStatus && <ClosingStatusBadge />}
            {showPeriodSelector && <PeriodSelector />}
          </div>
        </header>
        <main className="flex-1 overflow-auto bg-slate-50/50">
          {children}
        </main>
      </div>
    </div>
  );
}
