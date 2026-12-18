import { useState, useRef, useCallback, useEffect } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useUrlTab } from "@/hooks/use-url-tab";
import { ReceivablesImportTab } from "./receber";
import { useLocation, useSearch } from "wouter";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import {
  UploadCloud,
  FileUp,
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  FileIcon,
  Play,
  Ban,
  Loader2,
  ArrowRight,
  ArrowRightLeft,
  AlertOctagon,
  Info
} from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";

import {
  customFetch,
  useListImports,
  getListImportsQueryKey,
  getListMappingsQueryKey,
  useConfirmCashflowImport,
  getImportPreview,
  cancelImport,
} from "@workspace/api-client-react";
import type {
  CashflowPreview,
  ConfirmImportResult,
  ImportStatus,
  CashflowPeriodImpactComparison,
  PeriodState
} from "@workspace/api-client-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { formatBRL, formatYearMonthPt, formatBytes } from "@/lib/format";
import { useToast } from "@/hooks/use-toast";
import { countUncoveredNew } from "@/lib/sourceCategoryStatus";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";

type ViewState = "upload" | "preview" | "done";

function statusLabel(s: ImportStatus | string): string {
  switch (s) {
    case "pending_confirmation":
      return "Aguardando confirmação";
    case "success":
      return "Confirmado";
    case "failed":
      return "Falhou";
    case "cancelled":
      return "Cancelado";
    default:
      return s;
  }
}

function statusBadgeClass(s: ImportStatus | string): string {
  switch (s) {
    case "success":
      return "bg-green-50 text-green-700 border-green-200";
    case "pending_confirmation":
      return "bg-yellow-50 text-yellow-800 border-yellow-200";
    case "cancelled":
      return "bg-muted text-muted-foreground border-muted-foreground/20";
    case "failed":
      return "bg-destructive/10 text-destructive border-destructive/30";
    default:
      return "";
  }
}

function getComparisonBadge(comp: CashflowPeriodImpactComparison | string) {
  switch (comp) {
    case "unchanged":
      return <Badge variant="outline" className="text-muted-foreground border-border/50">Sem alterações</Badge>;
    case "changed":
      return <Badge className="bg-blue-100 text-blue-800 hover:bg-blue-100 border-none dark:bg-blue-900/50 dark:text-blue-300">Alterado</Badge>;
    case "pending_mapping":
      return <Badge variant="outline" className="border-amber-300 text-amber-700 bg-amber-50 dark:bg-amber-900/20 dark:text-amber-400 dark:border-amber-800">Aguardando mapeamento</Badge>;
    case "anomaly":
      return <Badge variant="destructive">Anomalia (Vazio interno)</Badge>;
    default:
      return <Badge variant="outline">{comp}</Badge>;
  }
}

function getStateLabel(state: PeriodState | string): string {
  switch (state) {
    case "draft": return "Rascunho";
    case "validated": return "Validado";
    case "published": return "Publicado";
    case "reopened": return "Reaberto";
    default: return state;
  }
}

export default function Importacao() {
  const [tab, setTab] = useUrlTab(["fluxo", "receber"], "fluxo");
  return (
    <div className="flex flex-col h-full w-full p-6 md:p-8 max-w-[1400px] mx-auto space-y-8">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Importação</h1>
        <p className="text-muted-foreground mt-2">Envie os arquivos exportados do Conta Azul.</p>
      </div>
      <Tabs value={tab} onValueChange={setTab} className="w-full min-w-0">
        <div className="overflow-x-auto">
          <TabsList>
            <TabsTrigger value="fluxo" data-testid="tab-fluxo">Fluxo de Caixa</TabsTrigger>
            <TabsTrigger value="receber" data-testid="tab-importar">Contas a Receber</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="fluxo" className="mt-6"><CashflowImportTab /></TabsContent>
        <TabsContent value="receber" className="mt-6"><ReceivablesImportTab /></TabsContent>
      </Tabs>
    </div>
  );
}

export function CashflowImportTab() {
  const [viewState, setViewState] = useState<ViewState>("upload");
  const [previewData, setPreviewData] = useState<CashflowPreview | null>(null);
  const [resultData, setResultData] = useState<ConfirmImportResult | null>(null);
  const [cancelTarget, setCancelTarget] = useState<{ id: number; filename: string } | null>(null);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [location, setLocation] = useLocation();
  const search = useSearch();
  const handledResume = useRef<string | null>(null);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: history, isLoading: isLoadingHistory } = useListImports({ limit: 25, kind: "cashflow_csv" });

  const previewMutation = useMutation({
    mutationFn: async (file: File) => {
      const formData = new FormData();
      formData.append("file", file);
      const endpoint = "/api/imports/cashflow/preview";
      try {
        return await customFetch<CashflowPreview>(endpoint, {
          method: "POST",
          body: formData,
        });
      } catch (err) {
        const anyErr = err as { status?: number; data?: unknown; message?: string };
        const backendMsg =
          (anyErr.data && typeof anyErr.data === "object" && "error" in (anyErr.data as Record<string, unknown>)
            ? String((anyErr.data as { error?: unknown }).error ?? "")
            : "") || anyErr.message || "Falha desconhecida";
        const status = anyErr.status ?? "—";
        throw new Error(`POST ${endpoint} → HTTP ${status}: ${backendMsg}`);
      }
    },
    onSuccess: (data) => {
      setPreviewData(data);
      setViewState("preview");
      queryClient.invalidateQueries({ queryKey: getListImportsQueryKey() });
    },
    onError: (error: Error) => {
      toast({
        variant: "destructive",
        title: "Erro na importação",
        description: error.message || "O arquivo não pôde ser processado.",
      });
    },
  });

  const resumeMutation = useMutation({
    mutationFn: async (importId: number) => getImportPreview(importId),
    onSuccess: (data) => {
      setPreviewData(data);
      setResultData(null);
      setViewState("preview");
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    onError: (error: unknown) => {
      const anyErr = error as { data?: { error?: string }; message?: string };
      toast({
        variant: "destructive",
        title: "Não foi possível retomar a prévia",
        description: anyErr.data?.error ?? anyErr.message ?? "Tente fazer um novo upload.",
      });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: async (importId: number) => cancelImport(importId),
    onSuccess: (data, importId) => {
      const removed = data.removedSourceCategoriesCount;
      toast({
        title: "Prévia cancelada",
        description:
          "Nenhum dado financeiro confirmado foi alterado." +
          (removed > 0
            ? ` ${removed} ${removed === 1 ? "categoria nova sem vínculo foi removida" : "categorias novas sem vínculo foram removidas"} do cadastro.`
            : ""),
      });
      queryClient.invalidateQueries({ queryKey: getListImportsQueryKey() });
      queryClient.invalidateQueries({ queryKey: getListMappingsQueryKey() });
      setCancelTarget(null);
      setLeaveOpen(false);
      if (previewData && previewData.importId === importId) {
        resetState();
      }
    },
    onError: (error: unknown) => {
      const anyErr = error as { data?: { error?: string }; message?: string };
      toast({
        variant: "destructive",
        title: "Erro ao cancelar",
        description: anyErr.data?.error ?? anyErr.message ?? "Tente novamente.",
      });
      setCancelTarget(null);
    },
  });

  useEffect(() => {
    const params = new URLSearchParams(search);
    const resume = params.get("resume");
    if (resume === null) {
      handledResume.current = null;
      return;
    }
    if (handledResume.current === resume) return;
    handledResume.current = resume;
    // Consume even a failed resume so reload never retries a stale preview.
    params.delete("resume");
    const remaining = params.toString();
    setLocation(`${location.split("?")[0]}${remaining ? `?${remaining}` : ""}`, { replace: true });
    const id = Number(resume);
    if (Number.isSafeInteger(id) && id > 0) resumeMutation.mutate(id);
    else toast({ variant: "destructive", title: "Não foi possível retomar a prévia", description: "Identificador de prévia inválido." });
  }, [search, location, setLocation, resumeMutation.mutate, toast]);

  const confirmMutation = useConfirmCashflowImport({
    mutation: {
      onSuccess: (data) => {
        setResultData(data);
        setViewState("done");
        queryClient.invalidateQueries({ queryKey: getListImportsQueryKey() });
        queryClient.invalidateQueries({ queryKey: getListMappingsQueryKey() });
        toast({ title: "Importação concluída", description: "Os dados foram salvos com sucesso." });
      },
      onError: () => {
        toast({
          variant: "destructive",
          title: "Erro ao confirmar",
          description: "Não foi possível concluir a importação.",
        });
      },
    },
  });

  const handleFileDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      const file = e.dataTransfer.files[0];
      if (file && file.name.endsWith(".csv")) {
        previewMutation.mutate(file);
      } else {
        toast({
          variant: "destructive",
          title: "Arquivo inválido",
          description: "Por favor, selecione um arquivo .csv.",
        });
      }
    },
    [previewMutation, toast],
  );

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && file.name.endsWith(".csv")) {
      previewMutation.mutate(file);
    }
  };

  const handleConfirm = () => {
    if (!previewData) return;
    confirmMutation.mutate({ data: { importId: previewData.importId } });
  };

  const resetState = () => {
    setPreviewData(null);
    setResultData(null);
    setViewState("upload");
    if (fileInputRef.current) fileInputRef.current.value = "";
  };
  const internalEmptyPeriods =
    previewData?.excludedPeriods.filter(
      (period) =>
        period.year === previewData.authoritativeRange.year &&
        period.month >= previewData.authoritativeRange.startMonth &&
        period.month <= previewData.authoritativeRange.endMonth,
    ) ?? [];
  // New categories already covered by mappings do not block confirmation.
  const uncoveredNewCount = countUncoveredNew(previewData?.categories.new);
  const hasMappingBlockers =
    uncoveredNewCount + (previewData?.categories.unmapped.length ?? 0) > 0;

  return (
    <div className="flex flex-col w-full space-y-8">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">Importação de Fluxo de Caixa</h2>
        <p className="text-muted-foreground mt-2">
          Faça upload de arquivos CSV exportados do Conta Azul.
        </p>
      </div>

      <AnimatePresence mode="wait">
        {viewState === "upload" && (
          <motion.div
            key="upload"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.2 }}
          >
            <Card className="border-dashed border-2 shadow-none hover:bg-muted/20 transition-colors">
              <CardContent className="p-12 flex flex-col items-center justify-center text-center">
                <input
                  type="file"
                  accept=".csv"
                  className="hidden"
                  ref={fileInputRef}
                  onChange={handleFileSelect}
                  disabled={previewMutation.isPending}
                />

                <div
                  className="w-full max-w-xl mx-auto flex flex-col items-center justify-center p-8 rounded-xl"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={handleFileDrop}
                >
                  {previewMutation.isPending ? (
                    <div className="flex flex-col items-center">
                      <div className="h-16 w-16 text-primary rounded-full flex items-center justify-center bg-primary/10 mb-4 animate-pulse">
                        <UploadCloud className="h-8 w-8 animate-bounce" />
                      </div>
                      <h3 className="text-lg font-medium">Processando arquivo...</h3>
                      <p className="text-sm text-muted-foreground mt-2">
                        Aguarde, validando dados e categorias.
                      </p>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center">
                      <div className="h-16 w-16 text-primary rounded-full flex items-center justify-center bg-primary/10 mb-4">
                        <FileUp className="h-8 w-8" />
                      </div>
                      <h3 className="text-lg font-medium">Arraste seu arquivo .csv aqui</h3>
                      <p className="text-sm text-muted-foreground mt-2 mb-6">
                        Ou clique abaixo para selecionar. O arquivo deve usar codificação Windows-1252 e separador de ponto e vírgula.
                      </p>
                      <Button onClick={() => fileInputRef.current?.click()} size="lg">
                        Selecionar Arquivo
                      </Button>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </motion.div>
        )}

        {viewState === "preview" && previewData && (
          <motion.div
            key="preview"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.3 }}
            className="space-y-6"
            data-testid="preview-section"
          >
            <div className="flex justify-between items-center">
              <div className="flex items-center gap-3">
                <div className="bg-primary/10 p-2 rounded-lg">
                  <FileIcon className="h-6 w-6 text-primary" />
                </div>
                <div>
                  <h2 className="text-xl font-semibold">{previewData.originalFilename}</h2>
                  <div className="flex items-center gap-3 text-xs text-muted-foreground mt-1">
                    <span>{formatBytes(previewData.bytes)}</span>
                    <span className="w-1 h-1 rounded-full bg-muted-foreground"></span>
                    <span>{previewData.parsedRowCount} linhas lidas</span>
                    <span className="w-1 h-1 rounded-full bg-muted-foreground"></span>
                    <span className="font-mono">SHA256: {previewData.fileHash.substring(0, 8)}</span>
                    <span className="w-1 h-1 rounded-full bg-muted-foreground"></span>
                    <Badge variant="outline" className={statusBadgeClass("pending_confirmation")}>
                      {statusLabel("pending_confirmation")} (#{previewData.importId})
                    </Badge>
                  </div>
                </div>
              </div>
              <Button variant="outline" onClick={() => setLeaveOpen(true)}>
                Voltar
              </Button>
            </div>

            {previewData.errors?.length > 0 && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertTitle>Erros de validação</AlertTitle>
                <AlertDescription>
                  <ul className="list-disc pl-5 mt-2 text-sm space-y-1">
                    {previewData.errors.map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            )}

            {previewData.alreadyImported && (
              <Alert variant="default" className="bg-yellow-50 border-yellow-200 text-yellow-900">
                <AlertTriangle className="h-4 w-4 text-yellow-600" />
                <AlertTitle className="text-yellow-800">Arquivo já importado</AlertTitle>
                <AlertDescription>
                  Este exato arquivo já foi importado anteriormente (Importação #{previewData.existingImportId}).
                   Se você confirmar, uma nova versão histórica será criada e substituirá integralmente os lançamentos das competências com movimento.
                </AlertDescription>
              </Alert>
            )}

            {previewData.confirmationBlocked && previewData.blockingMessage && (
              <Alert variant="destructive" className="bg-destructive/5 border-destructive/30">
                <Ban className="h-4 w-4" />
                <AlertTitle>Importação Bloqueada</AlertTitle>
                <AlertDescription>
                  {previewData.blockingMessage}
                </AlertDescription>
              </Alert>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <Card className="md:col-span-1 border-primary/20 bg-primary/5">
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-medium">Janela Autoritativa</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-xl font-semibold text-primary">
                    {formatYearMonthPt(previewData.authoritativeRange.year, previewData.authoritativeRange.startMonth)}
                    <span className="text-muted-foreground text-sm font-normal mx-2">até</span>
                    {formatYearMonthPt(previewData.authoritativeRange.year, previewData.authoritativeRange.endMonth)}
                  </div>
                  <p className="text-xs text-muted-foreground mt-2">
                    Apenas lançamentos dentro desta janela serão importados.
                  </p>
                </CardContent>
              </Card>

              {previewData.headerPaddingPeriods?.length > 0 && (
                <Card className="border-muted bg-muted/10 md:col-span-1">
                  <CardHeader className="pb-3">
                    <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-1.5">
                      <Info className="h-4 w-4" />
                      Cabeçalhos Ignorados
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="flex flex-wrap gap-1.5">
                      {previewData.headerPaddingPeriods.map((p, i) => (
                        <Badge key={i} variant="outline" className="text-muted-foreground opacity-70 text-[10px]">
                          {formatYearMonthPt(p.year, p.month)}
                        </Badge>
                      ))}
                    </div>
                    <p className="text-[11px] text-muted-foreground mt-2 leading-tight">
                      Saldos contínuos fora da janela não afetam os dados existentes.
                    </p>
                  </CardContent>
                </Card>
              )}

              {internalEmptyPeriods.length > 0 && (
                <Card className="md:col-span-1">
                  <CardHeader className="pb-3">
                    <CardTitle className="text-sm font-medium">Sem Movimentação</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="flex flex-wrap gap-1.5">
                      {internalEmptyPeriods.map((p, i) => (
                        <Badge key={i} variant="outline" className="text-muted-foreground text-[10px]">
                          {formatYearMonthPt(p.year, p.month)}
                        </Badge>
                      ))}
                    </div>
                    <p className="text-[11px] text-muted-foreground mt-2 leading-tight">
                      Meses na janela sem entradas nem saídas no arquivo atual.
                    </p>
                  </CardContent>
                </Card>
              )}
            </div>

            {previewData.periodImpacts?.length > 0 && (
              <Card className="overflow-hidden border-border/60 shadow-sm">
                <CardHeader className="bg-muted/20 border-b pb-4">
                  <CardTitle className="text-lg">Análise de Impacto por Período</CardTitle>
                  <CardDescription>
                    Detalhamento financeiro das alterações propostas frente ao estado atual.
                  </CardDescription>
                </CardHeader>
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader className="bg-muted/30">
                      <TableRow>
                        <TableHead className="w-[140px]">Período</TableHead>
                        <TableHead className="w-[120px]">Situação</TableHead>
                        <TableHead className="w-[180px]">Status</TableHead>
                        <TableHead>Impacto e Variações</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {previewData.periodImpacts.map((impact, i) => (
                        <TableRow key={i} className={impact.hasMaterialChange ? "bg-blue-50/30 dark:bg-blue-900/10" : ""}>
                          <TableCell className="font-medium align-top pt-4">
                            {formatYearMonthPt(impact.year, impact.month)}
                          </TableCell>
                          <TableCell className="align-top pt-4">
                            <Badge
                              variant="outline"
                              className={
                                impact.state === "published" ? "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-900/30 dark:text-indigo-300" :
                                impact.state === "validated" ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-300" :
                                impact.state === "reopened" ? "bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-900/30 dark:text-orange-300" :
                                "bg-slate-50 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300"
                              }
                            >
                              {getStateLabel(impact.state)}
                            </Badge>
                          </TableCell>
                          <TableCell className="align-top pt-4">
                            {getComparisonBadge(impact.comparison)}
                          </TableCell>
                          <TableCell className="py-3">
                            <div className="flex flex-col gap-2">
                              {(impact.willReplace || impact.warning || impact.valueAtRisk) && (
                                <div className="flex flex-wrap items-center gap-3">
                                  {impact.willReplace && (
                                    <span className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold flex items-center gap-1 bg-muted/50 px-2 py-0.5 rounded">
                                      <ArrowRightLeft className="h-3 w-3" />
                                      Substituição integral
                                    </span>
                                  )}
                                  {impact.warning && (
                                    <span className="text-[11px] uppercase tracking-wider text-amber-700 dark:text-amber-400 font-semibold flex items-center gap-1 bg-amber-50 dark:bg-amber-900/30 px-2 py-0.5 rounded border border-amber-200 dark:border-amber-800">
                                      <AlertTriangle className="h-3 w-3" />
                                      {impact.warning}
                                    </span>
                                  )}
                                  {impact.valueAtRisk && (
                                    <span className="text-[11px] uppercase tracking-wider text-destructive font-semibold flex items-center gap-1 bg-destructive/10 px-2 py-0.5 rounded border border-destructive/20">
                                      <AlertOctagon className="h-3 w-3" />
                                      Risco: {formatBRL(impact.valueAtRisk)}
                                    </span>
                                  )}
                                </div>
                              )}

                              {impact.hasMaterialChange && impact.deltas.length > 0 && (
                                <div className="grid grid-cols-1 gap-1.5 mt-1">
                                  {impact.deltas.map((d, di) => {
                                    const dVal = parseFloat(d.delta);
                                    const isPositive = dVal > 0;
                                    const isNegative = dVal < 0;
                                    return (
                                      <div key={di} className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 text-[13px] bg-background border px-3 py-1.5 rounded shadow-sm">
                                        <span className="font-medium text-foreground w-full sm:w-[160px] truncate" title={d.label}>{d.label}</span>
                                        <div className="flex items-center gap-3 font-mono text-xs flex-1">
                                          <span className="line-through text-muted-foreground decoration-destructive/40">{formatBRL(d.currentValue)}</span>
                                          <ArrowRight className="h-3 w-3 text-muted-foreground/50" />
                                          <span className="font-medium">{formatBRL(d.incomingValue)}</span>
                                        </div>
                                        <span className={`font-mono text-right w-[100px] font-semibold text-xs bg-muted/30 px-2 py-0.5 rounded ${
                                          isPositive ? "text-emerald-600 dark:text-emerald-400" : isNegative ? "text-destructive" : "text-muted-foreground"
                                        }`}>
                                          {isPositive ? "+" : ""}{formatBRL(d.delta)}
                                        </span>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                              {!impact.hasMaterialChange && !impact.warning && impact.comparison !== "pending_mapping" && (
                                <span className="text-sm text-muted-foreground mt-1">Nenhuma alteração financeira no período.</span>
                              )}
                              {impact.comparison === "pending_mapping" && (
                                <span className="text-sm text-muted-foreground mt-1">Valores retidos aguardando definição de categorias.</span>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </Card>
            )}

            {previewData.warnings && previewData.warnings.length > 0 && (
              <Alert variant="default" className="bg-yellow-50 border-yellow-200 text-yellow-900">
                <AlertTriangle className="h-4 w-4 text-yellow-600" />
                <AlertTitle className="text-yellow-800">Avisos do parser</AlertTitle>
                <AlertDescription>
                  <ul className="list-disc pl-5 space-y-1 text-xs">
                    {previewData.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            )}

            <Card>
              <CardHeader className="pb-0">
                <CardTitle className="text-lg">Totais por Mês</CardTitle>
              </CardHeader>
              <CardContent className="pt-4">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Período</TableHead>
                      <TableHead className="text-right">Entradas</TableHead>
                      <TableHead className="text-right">Saídas</TableHead>
                      <TableHead className="text-right">Resultado</TableHead>
                      <TableHead className="text-right">Saldo Final</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {previewData.monthlyTotals
                      .filter((tot) => tot.hasMovement !== false)
                      .map((tot, i) => {
                        const netNum = parseFloat(tot.net);
                        return (
                          <TableRow key={i}>
                            <TableCell className="font-medium">
                              {formatYearMonthPt(tot.year, tot.month)}
                            </TableCell>
                            <TableCell className="text-right text-green-600">{formatBRL(tot.inflow)}</TableCell>
                            <TableCell className="text-right text-red-600">{formatBRL(tot.outflow)}</TableCell>
                            <TableCell
                              className={`text-right font-semibold ${
                                netNum > 0 ? "text-secondary" : netNum < 0 ? "text-destructive" : ""
                              }`}
                            >
                              {formatBRL(tot.net)}
                            </TableCell>
                            <TableCell className="text-right font-mono text-xs">
                              {tot.saldoFinalCaixa ? formatBRL(tot.saldoFinalCaixa) : "—"}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Categorias Detectadas</CardTitle>
                <CardDescription>
                  Verifique o mapeamento das categorias antes de prosseguir.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {previewData.categories.unmapped.length > 0 && (
                  <Collapsible
                    defaultOpen
                    className="border border-destructive/30 rounded-lg overflow-hidden bg-destructive/5"
                  >
                    <CollapsibleTrigger className="flex w-full items-center justify-between p-4 font-medium hover:bg-destructive/10 transition-colors">
                      <div className="flex items-center gap-2 text-destructive">
                        <AlertCircle className="h-5 w-5" />
                        <span>Sem Mapeamento ({previewData.categories.unmapped.length})</span>
                      </div>
                      <ChevronDown className="h-4 w-4" />
                    </CollapsibleTrigger>
                    <CollapsibleContent className="p-4 pt-0">
                      <div className="mb-4 text-sm">
                        As categorias abaixo não possuem vínculo com categorias gerenciais no período atual.
                        <strong> É obrigatório mapear todas as categorias antes de importar.</strong>
                      </div>
                      <div className="space-y-2">
                        {previewData.categories.unmapped.map((cat, i) => (
                          <div
                            key={i}
                            className="flex flex-col sm:flex-row sm:items-center justify-between bg-background p-3 rounded border text-sm gap-3"
                          >
                            <div className="flex flex-col">
                              {cat.rawPath !== cat.rawName && <span className="text-xs text-muted-foreground">
                                {cat.rawPath.replace(` > ${cat.rawName}`, " › ")}
                              </span>}
                              <span className="font-semibold">{cat.rawName}</span>
                            </div>
                            <div className="flex items-center gap-3">
                              <Badge variant="outline" className="font-mono bg-muted/50">
                                {formatBRL(cat.sampleAmount)}
                              </Badge>
                              <Button
                                size="sm"
                                variant="default"
                                onClick={() =>
                                  setLocation(`/mapeamento?focus=${cat.sourceCategoryId}&fromImport=${previewData.importId}`)
                                }
                              >
                                Mapear Agora
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </CollapsibleContent>
                  </Collapsible>
                )}

                <Collapsible className="border rounded-lg overflow-hidden">
                  <CollapsibleTrigger className="flex w-full items-center justify-between p-4 font-medium hover:bg-muted/50 transition-colors">
                    <div className="flex items-center gap-2">
                      <Badge variant="secondary" className="bg-primary/20 text-primary-foreground">
                        {previewData.categories.new.length}
                      </Badge>
                      <span>Novas (ainda não usadas em importação confirmada)</span>
                    </div>
                    <ChevronDown className="h-4 w-4" />
                  </CollapsibleTrigger>
                  <CollapsibleContent className="p-4 pt-0">
                    {previewData.categories.new.length === 0 ? (
                      <p className="text-sm text-muted-foreground">Nenhuma categoria nova neste arquivo.</p>
                    ) : (
                      <div className="space-y-3">
                        <p className="text-sm text-muted-foreground">
                          Estas categorias ainda não foram usadas em uma importação confirmada.
                          As que já estão mapeadas para todos os meses do arquivo não impedem a confirmação.
                        </p>
                        {uncoveredNewCount > 0 && (
                          <div className="flex flex-col gap-3 rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
                            <span>
                              {uncoveredNewCount === 1
                                ? "1 categoria nova precisa de vínculo gerencial antes de confirmar."
                                : `${uncoveredNewCount} categorias novas precisam de vínculo gerencial antes de confirmar.`}
                            </span>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setLocation("/mapeamento")}
                            >
                              Ir para Mapeamento
                            </Button>
                          </div>
                        )}
                        {previewData.categories.new.map((cat) => (
                          <div
                            key={cat.sourceCategoryId}
                            className="flex flex-col sm:flex-row sm:items-center justify-between bg-muted/20 p-3 rounded text-sm gap-3"
                          >
                            <div className="flex flex-col">
                              {cat.rawPath !== cat.rawName && <span className="text-xs text-muted-foreground">
                                {cat.rawPath.replace(` > ${cat.rawName}`, " › ")}
                              </span>}
                              <span className="font-medium">{cat.rawName}</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                              <Badge variant="outline" className="font-mono bg-muted/50">
                                {formatBRL(cat.sampleAmount)}
                              </Badge>
                              {cat.fullyCovered ? (
                                <>
                                  <Badge
                                    variant="outline"
                                    className="border-green-200 bg-green-50 text-green-700"
                                  >
                                    <CheckCircle2 className="mr-1 h-3 w-3" />
                                    Já mapeada
                                  </Badge>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() =>
                                      setLocation(`/mapeamento?focus=${cat.sourceCategoryId}&fromImport=${previewData.importId}`)
                                    }
                                  >
                                    Revisar
                                  </Button>
                                </>
                              ) : (
                                <Button
                                  size="sm"
                                  variant="default"
                                  onClick={() =>
                                    setLocation(`/mapeamento?focus=${cat.sourceCategoryId}&fromImport=${previewData.importId}`)
                                  }
                                >
                                  Mapear Agora
                                </Button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </CollapsibleContent>
                </Collapsible>

                <Collapsible className="border rounded-lg overflow-hidden">
                  <CollapsibleTrigger className="flex w-full items-center justify-between p-4 font-medium hover:bg-muted/50 transition-colors">
                    <div className="flex items-center gap-2 text-green-700">
                      <CheckCircle2 className="h-5 w-5" />
                      <span>Já Mapeadas ({previewData.categories.mapped.length})</span>
                    </div>
                    <ChevronDown className="h-4 w-4" />
                  </CollapsibleTrigger>
                  <CollapsibleContent className="p-4 pt-0">
                    <div className="space-y-2">
                      {previewData.categories.mapped.map((cat, i) => (
                        <div
                          key={i}
                          className="flex flex-col sm:flex-row sm:items-center justify-between bg-muted/20 p-3 rounded text-sm gap-2"
                        >
                          <div className="flex flex-col w-full sm:w-1/2">
                            {cat.rawPath !== cat.rawName && <span className="text-xs text-muted-foreground">
                              {cat.rawPath.replace(` > ${cat.rawName}`, " › ")}
                            </span>}
                            <span className="font-medium">{cat.rawName}</span>
                          </div>
                          <div className="flex items-center gap-2 justify-end w-full sm:w-1/2 text-right">
                            <ArrowRight className="h-4 w-4 text-muted-foreground hidden sm:block" />
                            <div className="flex items-center gap-2">
                              <Badge
                                variant="outline"
                                className="font-mono text-[10px] bg-primary/10 border-primary/20 text-primary-foreground"
                              >
                                {cat.managerialCategoryCode}
                              </Badge>
                              <span className="text-xs font-semibold">{cat.managerialCategoryName}</span>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              </CardContent>
            </Card>

            <div className="flex flex-col items-end gap-2 bg-card p-6 rounded-lg border shadow-sm sticky bottom-0 z-10">
              <div className="flex gap-3 w-full md:w-auto">
                <Button
                  variant="outline"
                  size="lg"
                  onClick={() =>
                    setCancelTarget({ id: previewData.importId, filename: previewData.originalFilename })
                  }
                  disabled={cancelMutation.isPending}
                >
                  Cancelar prévia
                </Button>
                <Button
                  size="lg"
                  className="flex-1 md:flex-none"
                  disabled={
                    previewData.confirmationBlocked ||
                    hasMappingBlockers ||
                    confirmMutation.isPending
                  }
                  onClick={handleConfirm}
                >
                  {confirmMutation.isPending ? "Confirmando..." : "Confirmar Importação"}
                </Button>
              </div>
              {previewData.confirmationBlocked && previewData.blockingMessage && (
                <span className="text-xs text-destructive flex items-center gap-1 font-medium">
                  <Ban className="h-3 w-3" />
                  Ação bloqueada: {previewData.blockingMessage}
                </span>
              )}
              {!previewData.confirmationBlocked && hasMappingBlockers && (
                <span className="text-xs text-destructive flex items-center gap-1 font-medium">
                  <Ban className="h-3 w-3" />
                   Ação bloqueada: mapeie todas as categorias novas ou sem vínculo primeiro.
                </span>
              )}
            </div>
          </motion.div>
        )}

        {viewState === "done" && resultData && (
          <motion.div
            key="done"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="flex flex-col items-center justify-center py-12 text-center"
          >
            <div className="h-24 w-24 bg-green-100 text-green-600 rounded-full flex items-center justify-center mb-6">
              <CheckCircle2 className="h-12 w-12" />
            </div>
            <h2 className="text-3xl font-bold text-foreground mb-2">Importação Concluída</h2>
            <p className="text-muted-foreground text-lg mb-8 max-w-lg">
              Os dados foram salvos com sucesso e já estão disponíveis no fluxo de caixa.
            </p>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8 w-full max-w-3xl">
              <div className="bg-card border rounded-lg p-4 flex flex-col items-center justify-center shadow-sm">
                <span className="text-3xl font-semibold">{resultData.rowsInserted}</span>
                <span className="text-[11px] text-muted-foreground uppercase tracking-wider mt-2 text-center font-medium">
                  Linhas Inseridas
                </span>
              </div>
              <div className="bg-card border rounded-lg p-4 flex flex-col items-center justify-center shadow-sm">
                <span className="text-3xl font-semibold">{resultData.rowsSuperseded}</span>
                <span className="text-[11px] text-muted-foreground uppercase tracking-wider mt-2 text-center font-medium">
                  Linhas Substituídas
                </span>
              </div>
              <div className="bg-card border rounded-lg p-4 flex flex-col items-center justify-center md:col-span-2 text-center shadow-sm">
                <span className="text-3xl font-semibold text-primary">{resultData.periodsAffected.length}</span>
                <span className="text-[11px] text-muted-foreground uppercase tracking-wider mt-2 font-medium">
                  Meses Substituídos Integralmente
                </span>
                <span className="text-xs text-muted-foreground mt-1 px-4 leading-tight">
                  Os lançamentos dentro da janela autoritativa foram totalmente atualizados.
                </span>
              </div>
            </div>

            <div className="flex gap-4">
              <Button variant="outline" onClick={resetState}>
                Importar outro arquivo
              </Button>
              <Button onClick={() => setLocation("/fluxo-caixa")}>Ver fluxo de caixa</Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="mt-12 pt-8 border-t">
        <h3 className="text-xl font-semibold mb-4">Histórico de Importações</h3>
        <div className="bg-card rounded-lg border shadow-sm overflow-hidden">
          <div className="max-h-[336px] overflow-y-auto">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card shadow-[inset_0_-1px_0_0_hsl(var(--border))]">
                <TableRow>
                  <TableHead className="w-[28%]">Arquivo</TableHead>
                  <TableHead className="w-[14%]">Data</TableHead>
                  <TableHead className="w-[22%]">Períodos</TableHead>
                  <TableHead className="w-[8%]">Tamanho</TableHead>
                  <TableHead className="w-[6%] text-right">Linhas</TableHead>
                  <TableHead className="w-[10%] text-right">Status</TableHead>
                  <TableHead className="w-[12%] text-right">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoadingHistory ? (
                  Array.from({ length: 3 }).map((_, i) => (
                    <TableRow key={i}>
                      <TableCell><Skeleton className="h-4 w-40" /></TableCell>
                      <TableCell><Skeleton className="h-4 w-24" /></TableCell>
                      <TableCell><Skeleton className="h-6 w-32" /></TableCell>
                      <TableCell><Skeleton className="h-4 w-16" /></TableCell>
                      <TableCell><Skeleton className="h-4 w-12 ml-auto" /></TableCell>
                      <TableCell><Skeleton className="h-6 w-20 ml-auto" /></TableCell>
                      <TableCell><Skeleton className="h-8 w-24 ml-auto" /></TableCell>
                    </TableRow>
                  ))
                ) : history?.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="h-24 text-center text-muted-foreground">
                      Nenhuma importação registrada.
                    </TableCell>
                  </TableRow>
                ) : (
                  history?.map((imp) => {
                    const isPending = imp.status === "pending_confirmation";
                    const busyResume = resumeMutation.isPending && resumeMutation.variables === imp.id;
                    return (
                      <TableRow key={imp.id} data-testid={`import-row-${imp.id}`}>
                        <TableCell className="font-medium text-sm">
                          <div className="flex items-center gap-2 min-w-0">
                            <FileIcon className="h-4 w-4 text-muted-foreground shrink-0" />
                            <span className="truncate" title={imp.originalFilename}>
                              {imp.originalFilename}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground whitespace-nowrap">
                          {format(new Date(imp.importedAt), "dd/MM/yyyy HH:mm", { locale: ptBR })}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {imp.coveredPeriods.slice(0, 3).map((p, i) => (
                              <Badge key={i} variant="outline" className="text-[10px]">
                                {formatYearMonthPt(p.year, p.month)}
                              </Badge>
                            ))}
                            {imp.coveredPeriods.length > 3 && (
                              <Badge variant="outline" className="text-[10px]">
                                +{imp.coveredPeriods.length - 3}
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground whitespace-nowrap">
                          {formatBytes(imp.bytes)}
                        </TableCell>
                        <TableCell className="text-sm text-right tabular-nums">
                          {imp.rowCount}
                        </TableCell>
                        <TableCell className="text-right">
                          <Badge variant="outline" className={statusBadgeClass(imp.status)}>
                            {statusLabel(imp.status)}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          {isPending ? (
                            <div className="flex justify-end gap-2">
                              <Button
                                size="sm"
                                variant="default"
                                className="gap-1"
                                disabled={busyResume}
                                onClick={() => resumeMutation.mutate(imp.id)}
                                data-testid={`resume-import-${imp.id}`}
                              >
                                {busyResume ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Play className="h-3 w-3" />
                                )}
                                Continuar
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="gap-1 text-destructive hover:text-destructive"
                                disabled={cancelMutation.isPending}
                                onClick={() =>
                                  setCancelTarget({ id: imp.id, filename: imp.originalFilename })
                                }
                                data-testid={`cancel-import-${imp.id}`}
                              >
                                <Ban className="h-3 w-3" />
                                Cancelar
                              </Button>
                            </div>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </div>
      </div>

      <Dialog open={leaveOpen} onOpenChange={(open) => !cancelMutation.isPending && setLeaveOpen(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>O que fazer com esta prévia?</DialogTitle>
            <DialogDescription>Cancele a prévia ou mantenha-a pendente para continuar depois.</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" disabled={cancelMutation.isPending} onClick={() => {
              setLeaveOpen(false);
              resetState();
            }}>Manter para continuar depois</Button>
            <Button variant="destructive" disabled={cancelMutation.isPending} onClick={() => {
              if (previewData) cancelMutation.mutate(previewData.importId);
            }}>{cancelMutation.isPending ? "Cancelando..." : "Cancelar prévia"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={cancelTarget !== null}
        onOpenChange={(open) => !open && !cancelMutation.isPending && setCancelTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancelar prévia de importação?</AlertDialogTitle>
            <AlertDialogDescription>
              Tem certeza que deseja cancelar esta prévia de importação? Nenhum dado financeiro
              confirmado será alterado.
              {cancelTarget && (
                <span className="block mt-2 font-medium text-foreground">
                  Arquivo: {cancelTarget.filename}
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cancelMutation.isPending}>Voltar</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                if (cancelTarget) cancelMutation.mutate(cancelTarget.id);
              }}
              disabled={cancelMutation.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {cancelMutation.isPending ? "Cancelando..." : "Sim, cancelar prévia"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
