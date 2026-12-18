import { Link, useLocation } from "wouter";
import { useGetMe, useLogout, getGetMeQueryKey } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { 
  LayoutDashboard, 
  ArrowRightLeft, 
  Landmark, 
  Wallet, 
  TrendingUp, 
  CheckSquare, 
  MessageSquareText,
  UploadCloud,
  Network,
  Users,
  Settings,
  LogOut
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

const navGroups = [
  {
    title: "Visão",
    adminOnly: false,
    items: [
      { href: "/", label: "Dashboard", icon: LayoutDashboard },
      { href: "/fluxo-caixa", label: "Fluxo de Caixa", icon: ArrowRightLeft },
      { href: "/receber", label: "Contas a Receber", icon: Wallet },
      { href: "/investimentos", label: "Investimentos", icon: TrendingUp },
    ],
  },
  {
    title: "Operacional",
    adminOnly: true,
    items: [
      { href: "/importacao", label: "Importação", icon: UploadCloud },
      { href: "/caixa-bancos", label: "Caixa & Bancos", icon: Landmark },
      { href: "/posicoes-investimento", label: "Posições de Investimento", icon: TrendingUp },
      { href: "/reconciliacao", label: "Reconciliação", icon: CheckSquare },
      { href: "/comentario", label: "Comentário Mensal", icon: MessageSquareText },
    ],
  },
  {
    title: "Administração",
    adminOnly: true,
    items: [
      { href: "/mapeamento", label: "Mapeamento", icon: Network },
      { href: "/pessoas", label: "Pessoas", icon: Users },
      { href: "/admin", label: "Usuários", icon: Users },
      { href: "/configuracoes", label: "Configurações", icon: Settings },
    ],
  },
];

export function Sidebar() {
  const [location, setLocation] = useLocation();
  const { data: user } = useGetMe();
  const logoutMutation = useLogout();
  const queryClient = useQueryClient();

  const handleLogout = async () => {
    try {
      await logoutMutation.mutateAsync();
      queryClient.setQueryData(getGetMeQueryKey(), null);
      setLocation("/login");
    } catch (e) {
      // fallback
      setLocation("/login");
    }
  };

  return (
    <div className="w-64 bg-sidebar text-sidebar-foreground flex flex-col h-full flex-shrink-0 border-r border-sidebar-border overflow-hidden relative">
      {/* Cyan accent band at the top */}
      <div className="h-1 w-full bg-secondary absolute top-0 left-0"></div>

      <div className="p-5 pb-4">
        <Link href="/" className="block">
          <img
            src={`${import.meta.env.BASE_URL}logo.svg`}
            alt="Fechamento Financeiro — Atlas"
            className="h-11 w-auto object-contain"
          />
        </Link>
      </div>

      <div className="flex-1 overflow-y-auto py-4 px-3 custom-scrollbar">
        {navGroups.map((group, i) => {
          if (group.adminOnly && user?.role !== "admin") return null;

          return (
            <div key={i} className="mb-6">
              <h3 className="px-3 mb-2 text-xs font-semibold text-sidebar-foreground/50 uppercase tracking-wider">
                {group.title}
              </h3>
              <div className="space-y-1">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const isActive = location.split("?")[0] === item.href;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={cn(
                        "flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-colors",
                        isActive 
                          ? "bg-sidebar-accent text-sidebar-accent-foreground" 
                          : "text-sidebar-foreground/80 hover:text-sidebar-foreground hover:bg-sidebar-accent/50"
                      )}
                    >
                      <Icon className={cn("h-4 w-4", isActive ? "text-primary" : "")} />
                      {item.label}
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <div className="p-4 border-t border-sidebar-border bg-sidebar/50">
        <div className="flex items-center justify-between">
          <div className="flex flex-col overflow-hidden">
            <span className="text-sm font-medium truncate" title={user?.name}>{user?.name}</span>
            <span className="text-xs text-sidebar-foreground/60 capitalize">{user?.role === "admin" ? "Administrador" : "Visualizador"}</span>
          </div>
          <Button 
            variant="ghost" 
            size="icon" 
            className="text-sidebar-foreground/60 hover:text-destructive hover:bg-destructive/10"
            onClick={handleLogout}
            title="Sair"
          >
            <LogOut className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
