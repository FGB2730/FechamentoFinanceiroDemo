import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useGetMe } from "@workspace/api-client-react";
import { usePeriod } from "@/contexts/period-context";
import { Sparkles, Pencil } from "lucide-react";

interface PublishedCommentary {
  year: number;
  month: number;
  publishedCommentary: string;
  publishedAt: string | null;
}

async function fetchPublishedCommentary(
  year: number,
  month: number,
): Promise<PublishedCommentary | null> {
  const base = import.meta.env.BASE_URL.replace(/\/$/, "");
  const res = await fetch(`${base}/api/commentaries/${year}/${month}/published`, {
    credentials: "include",
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Failed to load commentary (${res.status})`);
  return res.json();
}

export function MonthlyCommentaryCard() {
  const { period, periodText } = usePeriod();
  const { data: user } = useGetMe();
  const isAdmin = user?.role === "admin";

  const { data, isLoading } = useQuery({
    queryKey: ["commentary", "published", period.year, period.month],
    queryFn: () => fetchPublishedCommentary(period.year, period.month),
    enabled: !!user,
    retry: false,
  });

  return (
    <Card data-testid="monthly-commentary-card" className="border-l-4 border-l-secondary">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-lg">
          <Sparkles className="h-5 w-5 text-secondary" />
          Resumo Analítico do Mês
          <span className="text-sm font-normal text-muted-foreground">— {periodText}</span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Carregando…</p>
        ) : data ? (
          <div className="prose prose-sm max-w-none whitespace-pre-wrap text-foreground">
            {data.publishedCommentary}
          </div>
        ) : isAdmin ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted-foreground">
              Nenhum resumo publicado para este período.
            </p>
            <Link href="/comentario">
              <Button size="sm" variant="default" className="gap-2">
                <Pencil className="h-4 w-4" />
                Criar / publicar resumo
              </Button>
            </Link>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground italic">
            Resumo analítico ainda não publicado para este período.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
