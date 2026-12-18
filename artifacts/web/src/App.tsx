import { Switch, Route, Router as WouterRouter } from "wouter";
import { QueryClient, QueryClientProvider, QueryCache } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PeriodProvider } from "@/contexts/period-context";
import { AuthGuard } from "@/components/auth-guard";
import { RequireAdmin } from "@/components/require-admin";
import { AppLayout } from "@/components/layout/app-layout";
import { useLocation } from "wouter";

// Pages
import NotFound from "@/pages/not-found";
import Login from "@/pages/login";
import Dashboard from "@/pages/dashboard";
import FluxoCaixa from "@/pages/fluxo-caixa";
import ContasReceber from "@/pages/receber";
import CaixaBancos from "@/pages/caixa-bancos";
import Investimentos from "@/pages/investimentos";
import PosicoesInvestimento from "@/pages/posicoes-investimento";
import Reconciliacao from "@/pages/reconciliacao";
import Comentario from "@/pages/comentario";
import Importacao from "@/pages/importacao";
import Mapeamento from "@/pages/mapeamento";
import Admin from "@/pages/admin";
import Configuracoes from "@/pages/configuracoes";
import Pessoas from "@/pages/pessoas";
import { getGetMeQueryKey } from "@workspace/api-client-react";

const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error: any, query) => {
      // Invalidate auth on 401
      if (error?.status === 401) {
        queryClient.setQueryData(getGetMeQueryKey(), null);
      }
    },
  }),
  defaultOptions: {
    queries: {
      retry: (failureCount, error: any) => {
        if (error?.status === 401) return false;
        return failureCount < 3;
      },
    },
  },
});

function AuthenticatedRoutes() {
  return (
    <AppLayout>
      <Switch>
        {/* Viewer + admin */}
        <Route path="/" component={Dashboard} />
        <Route path="/fluxo-caixa" component={FluxoCaixa} />
        <Route path="/receber" component={ContasReceber} />
        <Route path="/investimentos" component={Investimentos} />

        {/* Admin-only operational pages */}
        <Route path="/posicoes-investimento">
          <RequireAdmin><PosicoesInvestimento /></RequireAdmin>
        </Route>
        <Route path="/caixa-bancos">
          <RequireAdmin><CaixaBancos /></RequireAdmin>
        </Route>
        <Route path="/reconciliacao">
          <RequireAdmin><Reconciliacao /></RequireAdmin>
        </Route>
        <Route path="/comentario">
          <RequireAdmin><Comentario /></RequireAdmin>
        </Route>
        <Route path="/importacao">
          <RequireAdmin><Importacao /></RequireAdmin>
        </Route>
        <Route path="/mapeamento">
          <RequireAdmin><Mapeamento /></RequireAdmin>
        </Route>

        {/* Admin-only administration pages */}
        <Route path="/admin">
          <RequireAdmin><Admin /></RequireAdmin>
        </Route>
        <Route path="/configuracoes">
          <RequireAdmin><Configuracoes /></RequireAdmin>
        </Route>
        <Route path="/pessoas">
          <RequireAdmin><Pessoas /></RequireAdmin>
        </Route>

        <Route component={NotFound} />
      </Switch>
    </AppLayout>
  );
}

function Router() {
  return (
    <AuthGuard>
      <Switch>
        <Route path="/login" component={Login} />
        <Route component={AuthenticatedRoutes} />
      </Switch>
    </AuthGuard>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <PeriodProvider>
          <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
            <Router />
          </WouterRouter>
        </PeriodProvider>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
