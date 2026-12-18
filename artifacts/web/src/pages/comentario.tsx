import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  FileText,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Save,
  Send,
  Info,
  ArrowLeft,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Form, FormControl, FormField, FormItem, FormMessage } from "@/components/ui/form";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { usePeriod } from "@/contexts/period-context";

import {
  useGetMonthlyCommentary,
  getGetMonthlyCommentaryQueryKey,
  useSaveMonthlyCommentaryDraft,
  usePublishMonthlyCommentary,
  getGetPublishedCommentaryQueryKey,
  getGetClosingStatusQueryKey,
  getGetPublishedPeriodsQueryKey,
  type ErrorType,
  type ErrorResponse,
} from "@workspace/api-client-react";

const formSchema = z.object({
  body: z.string(),
});

type FormValues = z.infer<typeof formSchema>;

export default function Comentario() {
  const { period, periodText } = usePeriod();
  const year = period.year;
  const month = period.month;
  const { toast } = useToast();
  const qc = useQueryClient();
  const [, setLocation] = useLocation();

  // Show return-to-closing prompt after the user publishes the commentary
  const [justPublished, setJustPublished] = useState(false);

  const periodId = `${year}-${month}`;
  const initializedForId = useRef<string | null>(null);
  const lastSaved = useRef({ body: "" });

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema as any),
    defaultValues: { body: "" },
  });

  const { data: commentary, isLoading, error } = useGetMonthlyCommentary(year, month, {
    query: {
      queryKey: getGetMonthlyCommentaryQueryKey(year, month),
      retry: false,
    },
  });

  const is404 = error && (error as ErrorType<ErrorResponse>).status === 404;
  const fetchError = error && !is404 ? (error as ErrorType<ErrorResponse>) : null;

  useEffect(() => {
    if (initializedForId.current !== periodId && !isLoading) {
      initializedForId.current = periodId;
      const bodyText =
        commentary && !is404 ? (commentary.editedCommentary ?? "") : "";
      form.reset({ body: bodyText });
      lastSaved.current = { body: bodyText };
      // Reset the return prompt when the period changes
      setJustPublished(false);
    }
  }, [commentary, periodId, isLoading, is404, form]);

  const saveDraft = useSaveMonthlyCommentaryDraft({
    mutation: {
      onSuccess: (data, variables) => {
        const savedBody = data.editedCommentary ?? "";
        lastSaved.current = { body: savedBody };
        form.reset({ body: savedBody });
        qc.setQueryData(
          getGetMonthlyCommentaryQueryKey(variables.year, variables.month),
          data,
        );
        qc.invalidateQueries({
          queryKey: getGetMonthlyCommentaryQueryKey(
            variables.year,
            variables.month,
          ),
        });
        toast({ title: "Rascunho salvo com sucesso" });
      },
      onError: (err: ErrorType<ErrorResponse>) => {
        toast({
          title: "Erro ao salvar",
          description: err.data?.error || err.message,
          variant: "destructive",
        });
      },
    },
  });

  const publish = usePublishMonthlyCommentary({
    mutation: {
      onSuccess: (data, variables) => {
        qc.setQueryData(
          getGetMonthlyCommentaryQueryKey(variables.year, variables.month),
          data,
        );
        qc.invalidateQueries({
          queryKey: getGetMonthlyCommentaryQueryKey(
            variables.year,
            variables.month,
          ),
        });
        qc.invalidateQueries({
          queryKey: [
            "commentary",
            "published",
            variables.year,
            variables.month,
          ],
        });
        qc.invalidateQueries({
          queryKey: getGetPublishedCommentaryQueryKey(
            variables.year,
            variables.month,
          ),
        });
        qc.invalidateQueries({
          queryKey: getGetClosingStatusQueryKey(
            variables.year,
            variables.month,
          ),
        });
        qc.invalidateQueries({ queryKey: getGetPublishedPeriodsQueryKey() });
        toast({ title: "Resumo publicado com sucesso" });
        setJustPublished(true);
      },
      onError: (err: ErrorType<ErrorResponse>) => {
        if (err.status === 422) {
          toast({
            title: "Não foi possível publicar",
            description: "Escreva o resumo antes de publicar.",
            variant: "destructive",
          });
        } else {
          toast({
            title: "Erro ao publicar",
            description: err.data?.error || err.message,
            variant: "destructive",
          });
        }
      },
    },
  });

  const onSave = (values: FormValues) => {
    saveDraft.mutate({ year, month, data: { body: values.body } });
  };

  const currentBody = form.watch("body");
  const isDirty = currentBody !== lastSaved.current.body;
  const isLocalBlank = !currentBody || currentBody.trim() === "";

  const hasRecord = !is404 && !!commentary;
  const hasPublished =
    hasRecord && Boolean(commentary.publishedCommentary?.trim());
  const isPublishedMatching =
    hasPublished &&
    commentary.editedCommentary === commentary.publishedCommentary;
  const alreadyPublished =
    commentary?.status === "published" && isPublishedMatching;

  return (
    <div className="flex flex-col gap-6 p-8 max-w-5xl mx-auto w-full">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight" data-testid="page-title">Comentário Mensal</h1>
          <p className="text-muted-foreground mt-1">
            Análise qualitativa dos resultados do mês, com insights e observações da diretoria.
          </p>
        </div>
        {/* Period is governed exclusively by the global PeriodSelector in the header */}
      </div>

      {/* Return-to-closing prompt shown after publishing the commentary */}
      {justPublished && (
        <Alert className="border-green-300 bg-green-50/60" data-testid="alert-return-to-closing">
          <CheckCircle2 className="h-4 w-4 text-green-700" />
          <AlertTitle className="text-green-900">Comentário publicado!</AlertTitle>
          <AlertDescription className="space-y-3 text-green-800">
            <p>O comentário de {periodText} está publicado. Agora você pode concluir a publicação do fechamento.</p>
            <Button
              variant="outline"
              size="sm"
              className="border-green-400 hover:bg-green-100"
              data-testid="button-return-to-closing"
              onClick={() => setLocation("/reconciliacao")}
            >
              <ArrowLeft className="w-4 h-4 mr-2" />
              Voltar para publicação do fechamento
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {fetchError ? (
        <Alert variant="destructive" data-testid="alert-fetch-error">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Erro ao carregar dados</AlertTitle>
          <AlertDescription>{fetchError.data?.error || fetchError.message}</AlertDescription>
        </Alert>
      ) : isLoading ? (
        <div className="space-y-4" data-testid="loading-skeleton">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-[400px] w-full" />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card className="bg-card">
              <CardContent className="p-4 flex flex-col justify-center min-h-[5rem]">
                <div className="text-xs text-muted-foreground uppercase tracking-wide font-medium mb-1">Status do Registro</div>
                <div className="font-semibold text-base flex items-center gap-2" data-testid="status-record">
                    {!hasRecord
                      ? "Sem registro"
                      : commentary.status === "published"
                        ? "Publicado"
                        : commentary.status === "edited"
                          ? "Editado (rascunho não publicado)"
                          : "Rascunho"}
                </div>
              </CardContent>
            </Card>

            <Card className="bg-card">
              <CardContent className="p-4 flex flex-col justify-center min-h-[5rem]">
                <div className="text-xs text-muted-foreground uppercase tracking-wide font-medium mb-1">Versão Publicada</div>
                <div className="font-semibold text-base flex items-center gap-2" data-testid="status-published">
                  {hasPublished ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-green-600" />
                      Disponível
                    </>
                  ) : (
                    <span className="text-muted-foreground font-medium">Não publicada</span>
                  )}
                </div>
                {hasPublished && commentary.publishedAt && (
                  <div className="text-xs text-muted-foreground mt-1">
                    Em {new Date(commentary.publishedAt).toLocaleString("pt-BR")}
                  </div>
                )}
              </CardContent>
            </Card>

              <Card
                className={
                  hasPublished && !isPublishedMatching
                    ? "bg-yellow-50/50 border-yellow-200 dark:bg-yellow-950/20 dark:border-yellow-900"
                    : "bg-card"
                }
              >
              <CardContent className="p-4 flex flex-col justify-center min-h-[5rem]">
                <div className="text-xs text-muted-foreground uppercase tracking-wide font-medium mb-1">Sincronia</div>
                <div className="font-semibold text-sm flex items-center gap-2" data-testid="status-sync">
                  {!hasPublished ? (
                    <span className="text-muted-foreground">—</span>
                  ) : isPublishedMatching ? (
                    <span className="text-green-700 dark:text-green-500 flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" /> Rascunho sincronizado</span>
                  ) : (
                    <span className="text-yellow-700 dark:text-yellow-500 flex items-center gap-1.5"><AlertTriangle className="w-4 h-4" /> Rascunho diverge da versão publicada</span>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <FileText className="h-5 w-5 text-secondary" />
                Redação do Resumo — {periodText}
              </CardTitle>
              <CardDescription>
                Este texto será exibido no dashboard de visualizadores após ser publicado com{" "}
                <strong>Publicar resumo</strong> (salvar rascunho não disponibiliza o texto).
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Form {...form}>
                <form onSubmit={form.handleSubmit(onSave)} className="space-y-6">
                  <FormField
                    control={form.control}
                    name="body"
                    render={({ field }) => (
                      <FormItem>
                        <FormControl>
                          <Textarea
                            {...field}
                            className="min-h-[350px] font-sans text-base resize-y leading-relaxed"
                            placeholder="Escreva as observações e análise financeira do mês..."
                            data-testid="input-commentary-body"
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-6 border-t">
                    <div
                      className="flex items-center gap-2 text-sm font-medium text-muted-foreground"
                      data-testid="status-publish-readiness"
                    >
                      <Info className="w-4 h-4 shrink-0" />
                      {isDirty
                        ? "Salve as alterações antes de publicar."
                        : isLocalBlank
                          ? "Escreva o resumo antes de publicar."
                          : alreadyPublished
                            ? "A versão atual já está publicada."
                            : "Rascunho salvo e pronto para publicação."}
                    </div>
                    <div className="flex flex-col sm:flex-row items-center gap-3 w-full sm:w-auto">
                      <Button
                        type="submit"
                        variant="outline"
                        disabled={saveDraft.isPending || (!isDirty && hasRecord)}
                        className="w-full sm:w-auto min-w-[140px]"
                        data-testid="button-save-draft"
                      >
                        {saveDraft.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Save className="w-4 h-4 mr-2" />}
                        Salvar rascunho
                      </Button>

                      <Button
                        type="button"
                        onClick={() => publish.mutate({ year, month })}
                        disabled={
                          publish.isPending ||
                          isDirty ||
                          isLocalBlank ||
                          alreadyPublished
                        }
                        className="w-full sm:w-auto min-w-[160px] bg-secondary text-secondary-foreground hover:bg-secondary/90"
                        data-testid="button-publish-commentary"
                      >
                        {publish.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Send className="w-4 h-4 mr-2" />}
                        Publicar resumo
                      </Button>
                    </div>
                  </div>
                </form>
              </Form>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
