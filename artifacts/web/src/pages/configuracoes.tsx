import { PlaceholderPage } from "@/components/placeholder-page";
import { useGetMe } from "@workspace/api-client-react";

export default function Configuracoes() {
  const { data: user } = useGetMe();

  if (user?.role !== "admin") {
    return (
      <div className="p-8 max-w-5xl mx-auto w-full">
        <div className="bg-destructive/10 text-destructive p-6 rounded-lg border border-destructive/20 text-center">
          <h2 className="text-lg font-medium">Acesso restrito a administradores</h2>
          <p className="text-sm mt-2 opacity-80">Você não tem permissão para acessar as configurações do sistema.</p>
        </div>
      </div>
    );
  }

  return (
    <PlaceholderPage 
      title="Configurações" 
      description="Gerenciamento de contas, produtos de investimento e limites operacionais."
    />
  );
}
