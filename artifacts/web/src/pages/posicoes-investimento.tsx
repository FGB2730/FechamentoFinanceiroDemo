import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useUrlTab } from "@/hooks/use-url-tab";
import { BanksTab, EventsTab, PositionsTab, ProductsTab } from "./investimentos";

const TABS = ["positions", "events", "products", "banks"] as const;

/** Only mounted inside RequireAdmin; reuses the existing operational components. */
export default function PosicoesInvestimento() {
  const [tab, setTab] = useUrlTab(TABS, "positions");
  return (
    <div className="flex flex-col gap-6 p-6 md:p-8 max-w-6xl mx-auto w-full">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Posições de Investimento</h1>
        <p className="text-muted-foreground mt-1">Bancos, produtos e posições mensais da carteira.</p>
      </div>
      <Tabs value={tab} onValueChange={setTab} className="min-w-0">
        <div className="overflow-x-auto">
          <TabsList>
            <TabsTrigger value="positions" data-testid="tab-positions">Posições mensais</TabsTrigger>
            <TabsTrigger value="events" data-testid="tab-events">Movimentações</TabsTrigger>
            <TabsTrigger value="products" data-testid="tab-products">Produtos</TabsTrigger>
            <TabsTrigger value="banks" data-testid="tab-banks">Bancos</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="positions"><PositionsTab isAdmin /></TabsContent>
        <TabsContent value="events"><EventsTab /></TabsContent>
        <TabsContent value="products"><ProductsTab isAdmin /></TabsContent>
        <TabsContent value="banks"><BanksTab isAdmin /></TabsContent>
      </Tabs>
    </div>
  );
}
