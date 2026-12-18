import { useState, useEffect, useRef } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  FileWarning,
  ShieldCheck,
  Loader2,
  Send,
  MessageSquareText,
  Info,
  RotateCcw,
} from "lucide-react";
import {
  useGetMe,
  useGetReconciliation,
  useGetClosingStatus,
  useGetMonthlyBilling,
  useSaveMonthlyBilling,
  validateClosing,
  publishClosing,
  useReopenClosing,
  getGetClosingStatusQueryKey,
  getGetReconciliationQueryKey,
  getGetDashboardMonthlyBillingQueryKey,
  getGetDashboardKpisQueryKey,
  getGetMonthlyBillingQueryKey,
  getGetDashboardInvestmentsQueryKey,
  getGetPublishedPeriodsQueryKey,
  getGetMonthlyCommentaryQueryKey,
  getGetPublishedCommentaryQueryKey,
  type ErrorType,
  type ReconciliationView,
  type ValidateChecks,
  type ValidateSuccess,
  type ValidateFailure,
  type PublishChecks,
  type PublishSuccess,
  type PublishFailure,
  type BalanceIdentity,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { formatBRL, formatYearMonthPt } from "@/lib/format";
import { useToast } from "@/hooks/use-toast";
import { usePeriod } from "@/contexts/period-context";

type ValidateResponse = ValidateSuccess | ValidateFailure;
type PublishResponse = PublishSuccess | PublishFailure;

export default function Reconciliacao() {
  const { data: me } = useGetMe();
  const isAdmin = me?.role === "admin";
  const { toast } = useToast();
  const qc = useQueryClient();

  // Single period control — global, session-persistent
  const { period } = usePeriod();
  const year = period.year;
  const month = period.month;

  const [lastValidate, setLastValidate] = useState<ValidateResponse | null>(null);
  const [lastPublish, setLastPublish] = useState<PublishResponse | null>(null);

  // Reset local mutation results when the period changes
  useEffect(() => {
    setLastValidate(null);
    setLastPublish(null);
  }, [year, month]);

  const reconQuery = useGetReconciliation(year, month);

  const pageFaturamentoQuery = useGetMonthlyBilling(year, month, {
    query: {
      queryKey: getGetMonthlyBillingQueryKey(year, month),
      retry: false,
      enabled: isAdmin,
    },
  });

  const periodQuery = useGetClosingStatus(year, month, {
    query: { queryKey: getGetClosingStatusQueryKey(year, month), enabled: isAdmin },
  });

  const validate = useMutation({
    mutationFn: async (): Promise<ValidateResponse> => {
      try {
        return await validateClosing(year, month);
      } catch (err) {
        const e = err as ErrorType<ValidateFailure>;
        if (e.status === 422 && e.data) return e.data;
        throw err;
      }
    },
    onSuccess: (data) => {
      setLastValidate(data);
      if (data.state === "validated") {
        toast({ title: "Período validado", description: `${formatYearMonthPt(year, month)} marcado como validado.` });
      }
      qc.invalidateQueries({ queryKey: getGetClosingStatusQueryKey(year, month) });
    },
    onError: (e: Error) => toast({ variant: "destructive", title: "Erro ao validar", description: e.message }),
  });

  const publish = useMutation({
    mutationFn: async (): Promise<PublishResponse> => {
      try {
        return await publishClosing(year, month);
      } catch (err) {
        const e = err as ErrorType<PublishFailure>;
        if ((e.status === 409 || e.status === 422) && e.data && "checks" in e.data) {
          return e.data;
        }
        throw err;
      }
    },
    onSuccess: (data) => {
      setLastPublish(data);
      if (!("error" in data)) {
        toast({
          title: "Fechamento publicado",
          description: `${formatYearMonthPt(year, month)} agora está disponível aos visualizadores.`,
        });
      } else {
        // Commentary gate failure: show as a guided step (no error toast)
        // Other failures (non-commentary): show toast
        const commentaryBlocked = !data.checks.commentary.pass;
        if (!commentaryBlocked) {
          toast({
            variant: "destructive",
            title: "Não foi possível publicar",
            description: data.error,
          });
        }
      }
      qc.invalidateQueries({ queryKey: getGetClosingStatusQueryKey(year, month) });
      qc.invalidateQueries({ queryKey: getGetPublishedPeriodsQueryKey() });
      qc.invalidateQueries({ queryKey: getGetDashboardInvestmentsQueryKey(year, month) });
    },
    onError: (e: Error) =>
      toast({ variant: "destructive", title: "Erro ao publicar", description: e.message }),
  });

  const view = reconQuery.data;
  const periodState = periodQuery.data?.state;

  return (
    <div className="flex flex-col gap-6 p-8 max-w-6xl mx-auto w-full">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Reconciliação</h1>
          <p className="text-muted-foreground mt-1">
            Duas conferências independentes: o saldo final importado contra os saldos manuais de caixa
            e a identidade saldo inicial + entradas atuais + saídas atuais − saldo final.
          </p>
        </div>
        {/* Period controlled exclusively by the global PeriodSelector in the header */}
      </div>

      {isAdmin && (
        <FaturamentoStatusLine
          year={year}
          month={month}
          isLoading={pageFaturamentoQuery.isLoading}
          isFilled={Boolean(pageFaturamentoQuery.data)}
        />
      )}

      {periodQuery.data?.state === "validated" && (
        <Alert className="border-secondary/40 bg-secondary/5">
          <ShieldCheck className="h-4 w-4 text-secondary" />
          <AlertTitle>Período validado</AlertTitle>
          <AlertDescription>
            {formatYearMonthPt(year, month)} foi validado tecnicamente
            {periodQuery.data.validatedAt && ` em ${new Date(periodQuery.data.validatedAt).toLocaleString("pt-BR")}`}.
          </AlertDescription>
        </Alert>
      )}

      {periodQuery.data?.state === "published" && (
        <Alert className="border-green-300 bg-green-50/60">
          <CheckCircle2 className="h-4 w-4 text-green-700" />
          <AlertTitle>Fechamento publicado</AlertTitle>
          <AlertDescription>
            {formatYearMonthPt(year, month)} está disponível aos visualizadores
            {periodQuery.data.publishedAt &&
              ` desde ${new Date(periodQuery.data.publishedAt).toLocaleString("pt-BR")}`}.
          </AlertDescription>
        </Alert>
      )}

      {periodQuery.data?.state === "reopened" && (
        <Alert className="border-amber-300 bg-amber-50/60" data-testid="status-period-reopened">
          <RotateCcw className="h-4 w-4 text-amber-700" />
          <AlertTitle>Fechamento reaberto</AlertTitle>
          <AlertDescription>
            {formatYearMonthPt(year, month)} não está disponível aos visualizadores. Corrija o necessário,
            valide novamente e republique o fechamento.
          </AlertDescription>
        </Alert>
      )}

      {reconQuery.isLoading ? <Skeleton className="h-48 w-full" /> :
       !view ? <p className="text-muted-foreground">Não foi possível carregar os dados.</p> :
       view.state === "no_cashflow" ? (
        <Card className="border-yellow-200 bg-yellow-50/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><FileWarning className="text-yellow-600" />Sem importação confirmada</CardTitle>
            <CardDescription>
              Ainda não há uma importação de fluxo de caixa <strong>confirmada</strong> que cubra {formatYearMonthPt(year, month)}.
              A reconciliação só calcula valores a partir de uma importação confirmada.
            </CardDescription>
          </CardHeader>
          <CardContent className="text-sm space-y-2">
            <p>Próximos passos sugeridos:</p>
            <ul className="list-disc pl-5 space-y-1 text-muted-foreground">
              <li>Vá para <strong>Importação</strong> e confirme o CSV do mês após mapear todas as categorias.</li>
              <li>Cadastre as <strong>contas bancárias e caixa</strong> em Caixa & Bancos.</li>
              <li>Cadastre os <strong>produtos de investimento</strong> em Investimentos.</li>
            </ul>
          </CardContent>
        </Card>
       ) : view.state === "missing_cash_balances" ? (
        <Card className="border-yellow-200">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><AlertTriangle className="text-yellow-600" />Faltam saldos</CardTitle>
            <CardDescription>
              A importação de {formatYearMonthPt(year, month)} foi confirmada (saldo final {formatBRL(view.cashflowClosingBalance!)}),
              mas {view.missingCashAccounts.length} conta(s) ainda sem saldo:
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="list-disc pl-5 text-sm">
              {view.missingCashAccounts.map((a) => <li key={a.id}>{a.name}</li>)}
            </ul>
          </CardContent>
        </Card>
       ) : (
        <ReconciledCard view={view} />
       )}

      {view && view.balanceIdentity ? (
        <BalanceIdentityCard identity={view.balanceIdentity} />
      ) : view ? (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Identidade de saldos indisponível</AlertTitle>
          <AlertDescription>
            A API não retornou esta conferência. Atualize a página antes de validar o período.
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Investment positions checklist (informative, not part of diff) */}
      {view && view.missingInvestmentProducts.length > 0 && (
        <Alert>
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>{view.missingInvestmentProducts.length} produto(s) de investimento sem posição</AlertTitle>
          <AlertDescription>
            <ul className="list-disc pl-5 mt-1 text-sm">
              {view.missingInvestmentProducts.map((p) => <li key={p.id}>{p.bankName} — {p.name}</li>)}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      {isAdmin && <FaturamentoCard pageYear={year} pageMonth={month} />}

      {isAdmin && (periodState === "draft" || periodState === "reopened") && (
        <Card>
          <CardHeader>
            <CardTitle>Validação técnica do período</CardTitle>
            <CardDescription>
              {periodState === "reopened" ? "Revalida" : "Move"} {formatYearMonthPt(year, month)}{" "}
              {periodState === "draft" ? (
                <>
                  de <em>rascunho</em> para <em>validado</em>
                </>
              ) : (
                <>
                  de <em>reaberto</em> para <em>validado</em>
                </>
              )}{" "}
              quando todas as checagens passarem. Não exige comentário mensal.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {lastValidate && <ChecksPanel checks={lastValidate.checks} />}
            <Separator />
            <Button onClick={() => validate.mutate()} disabled={validate.isPending} data-testid="validate-period">
              {validate.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <ShieldCheck className="w-4 h-4 mr-2" />}
              Validar mês
            </Button>
          </CardContent>
        </Card>
      )}

      {isAdmin && periodState === "validated" && (
        <Card className="border-green-200">
          <CardHeader>
            <CardTitle>Publicação do fechamento</CardTitle>
            <CardDescription>
              O período já passou pela validação técnica. Para disponibilizá-lo aos visualizadores,
              o comentário analítico do mês também precisa estar publicado.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {lastPublish && <PublishGatePanel checks={lastPublish.checks} />}
            {lastPublish && "error" in lastPublish && !lastPublish.checks.commentary.pass && (
              <CommentaryPendingStep year={year} month={month} />
            )}
            {lastPublish && "error" in lastPublish && lastPublish.checks.commentary.pass && (
              <Alert variant="destructive" data-testid="publish-blocked">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>Publicação bloqueada</AlertTitle>
                <AlertDescription>{lastPublish.error}</AlertDescription>
              </Alert>
            )}
            <Separator />
            <Button
              onClick={() => publish.mutate()}
              disabled={publish.isPending}
              data-testid="publish-period"
              className="bg-green-700 hover:bg-green-800"
            >
              {publish.isPending ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              ) : (
                <Send className="w-4 h-4 mr-2" />
              )}
              Publicar fechamento
            </Button>
          </CardContent>
        </Card>
      )}

      {isAdmin && periodState === "published" && (
        <ReopenClosingCard year={year} month={month} />
      )}
    </div>
  );
}

export function CommentaryPendingStep({ year, month }: { year: number; month: number }) {
  return (
    <Alert className="border-blue-200 bg-blue-50/60" data-testid="publish-commentary-pending">
      <Info className="h-4 w-4 text-blue-600" />
      <AlertTitle className="text-blue-900">
        Próximo passo: publicar o comentário de {formatYearMonthPt(year, month)}
      </AlertTitle>
      <AlertDescription className="space-y-3 text-blue-800">
        <p>O comentário analítico ainda não está publicado. Publique-o e volte aqui para concluir o fechamento.</p>
        <Button asChild variant="outline" size="sm" className="border-blue-300 hover:bg-blue-100">
          <Link href="/comentario">
            <MessageSquareText className="w-4 h-4 mr-2" />
            Ir para o comentário mensal
          </Link>
        </Button>
      </AlertDescription>
    </Alert>
  );
}

function ReconciledCard({ view }: { view: ReconciliationView }) {
  const status = view.status!;
  const meta = {
    ok: { color: "text-green-700", icon: CheckCircle2, label: "OK", tone: "bg-green-50 border-green-200" },
    warn: { color: "text-yellow-700", icon: AlertTriangle, label: "AVISO", tone: "bg-yellow-50 border-yellow-200" },
    fail: { color: "text-destructive", icon: XCircle, label: "FALHA", tone: "bg-destructive/5 border-destructive/30" },
  }[status];
  const Icon = meta.icon;
  return (
    <Card className={meta.tone}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Icon className={meta.color} />
          Reconciliação {meta.label}
          <Badge variant="outline" className="ml-2">tolerância R$ {view.tolerance}</Badge>
        </CardTitle>
        <CardDescription>
          Importação #{view.cashflowImport!.id} — {view.cashflowImport!.originalFilename}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Stat label="Saldo Final (CSV)" value={formatBRL(view.cashflowClosingBalance!)} />
          <Stat label="Soma manual (caixa & bancos)" value={formatBRL(view.manualCashTotal!)} />
          <Stat label="Diferença" value={formatBRL(view.difference!)} highlight={status !== "ok"} />
        </div>
        {view.totalInvestmentsNet != null && (
          <div className="mt-4 text-sm text-muted-foreground">
            Total líquido em investimentos (informativo, fora do cálculo da diferença):{" "}
            <strong className="text-foreground">{formatBRL(view.totalInvestmentsNet)}</strong>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function BalanceIdentityCard({ identity }: { identity: BalanceIdentity }) {
  const meta = {
    ok: {
      icon: CheckCircle2,
      label: "OK",
      color: "text-green-700",
      tone: "border-green-200 bg-green-50/40",
    },
    fail: {
      icon: XCircle,
      label: "FALHA",
      color: "text-destructive",
      tone: "border-destructive/30 bg-destructive/5",
    },
    not_evaluable: {
      icon: Info,
      label: "NÃO AVALIÁVEL",
      color: "text-blue-700",
      tone: "border-blue-200 bg-blue-50/40",
    },
  }[identity.state];
  const Icon = meta.icon;
  const displayMoney = (value: string | null) => value == null ? "—" : formatBRL(value);

  return (
    <Card className={meta.tone} data-testid="card-balance-identity">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Icon className={meta.color} />
          Identidade de saldos: {meta.label}
          <Badge variant="outline" className="ml-2">
            tolerância {formatBRL(identity.tolerance)}
          </Badge>
        </CardTitle>
        <CardDescription>
          Conferência independente: saldo inicial + entradas atuais + saídas atuais − saldo final.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <Stat label="Saldo inicial" value={displayMoney(identity.openingBalance)} />
          <Stat label="Entradas atuais" value={formatBRL(identity.currentInflows)} />
          <Stat label="Saídas atuais" value={formatBRL(identity.currentOutflows)} />
          <Stat label="Saldo final" value={displayMoney(identity.closingBalance)} />
          <Stat
            label="Residual"
            value={displayMoney(identity.residual)}
            highlight={identity.state === "fail"}
          />
        </div>
        <p className="text-sm text-muted-foreground" data-testid="text-balance-identity-message">
          {identity.message}
        </p>
      </CardContent>
    </Card>
  );
}

const reopenSchema = z.object({
  reason: z.string()
    .trim()
    .min(5, "Informe um motivo com pelo menos 5 caracteres.")
    .max(500, "O motivo deve ter no máximo 500 caracteres."),
});

type ReopenFormValues = z.infer<typeof reopenSchema>;

function safeMutationMessage(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const data = "data" in error ? error.data : undefined;
    if (
      typeof data === "object" &&
      data !== null &&
      "error" in data &&
      typeof data.error === "string"
    ) {
      return data.error;
    }
    if ("message" in error && typeof error.message === "string") return error.message;
  }
  return "Não foi possível concluir a operação. Tente novamente.";
}

export function ReopenClosingCard({ year, month }: { year: number; month: number }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const form = useForm<ReopenFormValues>({
    resolver: zodResolver(reopenSchema as any),
    defaultValues: { reason: "" },
  });

  const reopen = useReopenClosing({
    mutation: {
      onSuccess: () => {
        form.reset();
        toast({
          title: "Fechamento reaberto",
          description: `${formatYearMonthPt(year, month)} voltou para correção e revalidação.`,
        });
        qc.invalidateQueries({ queryKey: getGetClosingStatusQueryKey(year, month) });
        qc.invalidateQueries({ queryKey: getGetReconciliationQueryKey(year, month) });
        qc.invalidateQueries({ queryKey: getGetPublishedPeriodsQueryKey() });
        qc.invalidateQueries({ queryKey: getGetDashboardKpisQueryKey(year, month) });
        qc.invalidateQueries({ queryKey: getGetDashboardInvestmentsQueryKey(year, month) });
        qc.invalidateQueries({ queryKey: getGetDashboardMonthlyBillingQueryKey(year, month) });
        qc.invalidateQueries({ queryKey: getGetMonthlyBillingQueryKey(year, month) });
        qc.invalidateQueries({ queryKey: getGetMonthlyCommentaryQueryKey(year, month) });
        qc.invalidateQueries({ queryKey: getGetPublishedCommentaryQueryKey(year, month) });
      },
      onError: (error) => {
        toast({
          variant: "destructive",
          title: "Erro ao reabrir fechamento",
          description: safeMutationMessage(error),
        });
      },
    },
  });

  const submit = ({ reason }: ReopenFormValues) => {
    reopen.mutate({ year, month, data: { reason: reason.trim() } });
  };

  return (
    <Card className="border-amber-300">
      <CardHeader>
        <CardTitle>Reabrir período publicado</CardTitle>
        <CardDescription>
          Use esta ação para liberar correções em {formatYearMonthPt(year, month)}.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Alert className="border-amber-300 bg-amber-50/60">
          <AlertTriangle className="h-4 w-4 text-amber-700" />
          <AlertTitle>Atenção: o acesso dos visualizadores será removido</AlertTitle>
          <AlertDescription>
            O período ficará indisponível aos visualizadores até passar por nova validação e ser
            publicado novamente.
          </AlertDescription>
        </Alert>
        {reopen.isError && (
          <Alert variant="destructive" data-testid="status-reopen-error">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Não foi possível reabrir</AlertTitle>
            <AlertDescription>{safeMutationMessage(reopen.error)}</AlertDescription>
          </Alert>
        )}
        <Form {...form}>
          <form onSubmit={form.handleSubmit(submit)} className="space-y-4">
            <FormField
              control={form.control}
              name="reason"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Motivo da reabertura</FormLabel>
                  <FormControl>
                    <Textarea
                      {...field}
                      rows={3}
                      maxLength={500}
                      placeholder="Descreva a correção necessária"
                      data-testid="input-reopen-reason"
                    />
                  </FormControl>
                  <FormDescription>Obrigatório, de 5 a 500 caracteres. O motivo ficará registrado.</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <Button
              type="submit"
              variant="destructive"
              disabled={reopen.isPending}
              data-testid="button-reopen-period"
            >
              {reopen.isPending ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              ) : (
                <RotateCcw className="w-4 h-4 mr-2" />
              )}
              Reabrir fechamento
            </Button>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}

function Stat({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground uppercase tracking-wide">{label}</div>
      <div className={`text-2xl font-semibold mt-1 ${highlight ? "text-destructive" : ""}`}>{value}</div>
    </div>
  );
}

export function ChecksPanel({ checks }: { checks: ValidateChecks }) {
  const items: { key: keyof ValidateChecks; label: string }[] = [
    { key: "cashflow", label: "Importação de fluxo de caixa confirmada" },
    { key: "cashBalances", label: "Saldos de todas as contas ativas informados" },
    { key: "investments", label: "Posições de todos os produtos ativos informadas" },
    { key: "mappings", label: "Zero categorias sem mapeamento" },
    { key: "reconciliation", label: "Reconciliação OK" },
    { key: "balanceIdentity", label: "Identidade de saldos dentro da tolerância" },
    { key: "billing", label: "Faturamento do mês informado" },
  ];
  return (
    <div className="space-y-2">
      {items.map((it) => {
        const c = checks[it.key];
        return (
          <div key={it.key} className="flex items-start gap-2 text-sm" data-testid={`check-${it.key}`}>
            {c.pass ? (
              <CheckCircle2 className="w-4 h-4 text-green-600 mt-0.5" />
            ) : (
              <XCircle className="w-4 h-4 text-destructive mt-0.5" />
            )}
            <div>
              <div className="font-medium">{it.label}</div>
              <div className="text-muted-foreground">{c.message}</div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function PublishGatePanel({ checks }: { checks: PublishChecks }) {
  const gate = checks.commentary;
  return (
    <div className="flex items-start gap-2 text-sm" data-testid="check-commentary">
      {gate.pass ? (
        <CheckCircle2 className="w-4 h-4 text-green-600 mt-0.5" />
      ) : (
        <Info className="w-4 h-4 text-blue-500 mt-0.5" />
      )}
      <div>
        <div className="font-medium">Comentário analítico publicado</div>
        <div className="text-muted-foreground">{gate.message}</div>
      </div>
    </div>
  );
}

export function FaturamentoStatusLine({
  year,
  month,
  isLoading,
  isFilled,
}: {
  year: number;
  month: number;
  isLoading: boolean;
  isFilled: boolean;
}) {
  if (!isLoading && !isFilled) {
    return (
      <Alert className="border-yellow-200 bg-yellow-50/60" data-testid="billing-pending">
        <AlertTriangle className="h-4 w-4 text-yellow-600" />
        <AlertTitle>Faturamento de {String(month).padStart(2, "0")}/{year} não informado</AlertTitle>
        <AlertDescription>Informe Serviços e Produtos para validar o mês. Use 0,00 quando não houver.</AlertDescription>
      </Alert>
    );
  }
  return (
    <div
      className="flex items-center gap-2 text-sm text-green-700"
      data-testid="status-faturamento-current"
    >
      {isFilled ? (
        <CheckCircle2 className="w-4 h-4 text-green-600" />
      ) : (
        <AlertTriangle className="w-4 h-4 text-yellow-600" />
      )}
      <span>
        {isLoading ? "Faturamento: verificando..." : "Faturamento informado"}
      </span>
    </div>
  );
}

function norm(s: string): string {
  const clean = s.replace(",", ".").trim();
  if (!clean) throw new Error("Informe Serviços e Produtos (use 0,00 quando não houver).");
  const match = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(clean);
  if (!match) throw new Error("Informe valores positivos com até duas casas decimais.");
  return `${match[1]}.${(match[2] ?? "").padEnd(2, "0")}`;
}

function toCents(value: string): bigint {
  const [whole, fraction] = norm(value).split(".");
  return BigInt(whole!) * 100n + BigInt(fraction!);
}

function sumCents(a: string, b: string): bigint {
  return toCents(a) + toCents(b);
}

function formatCentsBRL(cents: bigint): string {
  const sum = cents;
  const integerPart = (sum / 100n).toString();
  const decimalPart = (sum % 100n).toString().padStart(2, "0");
  const formattedInteger = new Intl.NumberFormat("pt-BR", {
    maximumFractionDigits: 0,
  }).format(BigInt(integerPart));
  return `R$ ${formattedInteger},${decimalPart}`;
}

export function FaturamentoCard({ pageYear, pageMonth }: { pageYear: number; pageMonth: number }) {
  const qc = useQueryClient();
  const { toast } = useToast();

  const [form, setForm] = useState({ servicos: "", produtos: "" });

  const query = useGetMonthlyBilling(pageYear, pageMonth, {
    query: {
      queryKey: getGetMonthlyBillingQueryKey(pageYear, pageMonth),
      retry: false,
    },
  });

  const save = useSaveMonthlyBilling({
    mutation: {
      onSuccess: (data, variables) => {
        toast({ title: "Faturamento salvo", description: "O faturamento foi atualizado com sucesso." });
        if (pageYear === variables.year && pageMonth === variables.month) {
          setForm({
            servicos: data.servicos.replace(".", ","),
            produtos: data.produtos.replace(".", ","),
          });
          initializedId.current = `${variables.year}-${variables.month}`;
        }
        qc.invalidateQueries({
          queryKey: getGetMonthlyBillingQueryKey(variables.year, variables.month),
        });
        qc.invalidateQueries({ queryKey: getGetMonthlyBillingQueryKey(pageYear, pageMonth) });
        qc.invalidateQueries({
          queryKey: getGetDashboardMonthlyBillingQueryKey(variables.year, variables.month),
        });
      },
      onError: (e: Error) => toast({ variant: "destructive", title: "Erro ao salvar", description: e.message }),
    },
  });

  const initializedId = useRef<string | null>(null);
  const currentId = `${pageYear}-${pageMonth}`;
  const queryErrorStatus = query.isError
    ? (query.error as ErrorType<unknown>).status
    : undefined;
  const queryFailed = query.isError && queryErrorStatus !== 404;
  const fieldsFilled = form.servicos.trim() !== "" && form.produtos.trim() !== "";

  useEffect(() => {
    if (query.isFetching) return;
    if (initializedId.current === currentId) return;

    if (query.data) {
      setForm({
        servicos: query.data.servicos.replace(".", ","),
        produtos: query.data.produtos.replace(".", ","),
      });
      initializedId.current = currentId;
    } else if (query.isError && queryErrorStatus === 404) {
      setForm({ servicos: "", produtos: "" });
      initializedId.current = currentId;
    }
  }, [query.data, query.isError, query.isFetching, queryErrorStatus, currentId]);

  const handleSave = () => {
    if (!fieldsFilled || initializedId.current !== currentId || query.isFetching) return;
    let servicos: string;
    let produtos: string;
    try {
      servicos = norm(form.servicos);
      produtos = norm(form.produtos);
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Valores inválidos",
        description: error instanceof Error ? error.message : "Revise os valores informados.",
      });
      return;
    }
    save.mutate({
      year: pageYear,
      month: pageMonth,
      data: { servicos, produtos },
    });
  };

  let total = "—";
  try {
    total = formatCentsBRL(sumCents(form.servicos, form.produtos));
  } catch {
    total = "Valor inválido";
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between space-y-0">
        <div>
          <CardTitle>Faturamento de {formatYearMonthPt(pageYear, pageMonth)} (competência)</CardTitle>
          <CardDescription>Valores em regime de competência (faturado).</CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        {queryFailed ? (
          <Alert variant="destructive" data-testid="faturamento-load-error">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Não foi possível carregar o faturamento</AlertTitle>
            <AlertDescription>Atualize a página e tente novamente.</AlertDescription>
          </Alert>
        ) : query.isLoading ? (
          <Skeleton className="h-16 w-full" />
        ) : (
          <div className="flex items-end gap-4 flex-wrap">
            <div className="space-y-1.5 flex-1 min-w-[120px]">
              <Label>Serviços</Label>
              <Input
                type="text"
                inputMode="decimal"
                value={form.servicos}
                onChange={(e) => setForm({ ...form, servicos: e.target.value })}
                placeholder="0,00"
                data-testid="input-servicos"
              />
            </div>
            <div className="space-y-1.5 flex-1 min-w-[120px]">
              <Label>Produtos</Label>
              <Input
                type="text"
                inputMode="decimal"
                value={form.produtos}
                onChange={(e) => setForm({ ...form, produtos: e.target.value })}
                placeholder="0,00"
                data-testid="input-produtos"
              />
            </div>
            <div className="space-y-1.5 flex-1 min-w-[120px]">
              <Label>Total</Label>
              <Input
                type="text"
                value={total}
                readOnly
                disabled
                className="bg-muted font-medium"
                data-testid="input-total"
              />
            </div>
            <Button onClick={handleSave} disabled={save.isPending || !fieldsFilled || query.isFetching || initializedId.current !== currentId} data-testid="button-save-faturamento">
              {save.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Salvar
            </Button>
            {!fieldsFilled && <p className="w-full text-xs text-muted-foreground">Preencha Serviços e Produtos. Use 0,00 quando não houver.</p>}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
