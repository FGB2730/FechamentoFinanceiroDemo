import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileIcon,
  FileUp,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  UploadCloud,
  Wallet,
} from "lucide-react";
import {
  cancelReceivablesImport,
  customFetch,
  getGetDashboardReceivablesQueryKey,
  getGetReceivablesCurrentQueryKey,
  getListManualReceivableAdjustmentsQueryKey,
  getListReceivablesImportsQueryKey,
  getReceivablesImportPreview,
  useConfirmReceivablesImport,
  useCreateManualReceivableAdjustment,
  useGetDashboardReceivables,
  useGetMe,
  useGetReceivablesCurrent,
  useListManualReceivableAdjustments,
  useListReceivablesImports,
  useUpdateManualReceivableAdjustment,
} from "@workspace/api-client-react";
import type {
  ManualReceivableAdjustment,
  ReceivableRow,
  ReceivablesPreview,
  ReceivablesImportSummary,
  ImportStatus,
} from "@workspace/api-client-react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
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
import { useToast } from "@/hooks/use-toast";
import { formatBRL, formatBytes } from "@/lib/format";
import {
  applyWindow,
  groupBy,
  PAYMENT_METHOD_UNTAGGED,
  sumAmountsInCents,
} from "@/lib/receivablesWindow";
import { matchesReceivableSearch } from "@/lib/receivablesSearch";
import { paginateRows } from "@/lib/receivablesPaginate";
import {
  clientPct,
  concentrationPct,
  cardSeparators,
} from "@/lib/receivablesConcentration";
import { usePeriod } from "@/contexts/period-context";

const AGING_LABEL: Record<string, string> = {
  vencido: "Vencido",
  "0_7": "0–7 dias",
  "8_30": "8–30 dias",
  "30_plus": "Mais de 30 dias",
};
const AGING_TONE: Record<string, string> = {
  vencido: "border-destructive/40 bg-destructive/5",
  "0_7": "border-amber-300 bg-amber-50",
  "8_30": "border-blue-200 bg-blue-50/40",
  "30_plus": "border-emerald-200 bg-emerald-50/40",
};

const STATUS_LABEL: Record<string, string> = {
  atrasado: "Atrasado",
  em_aberto: "Em aberto",
  pago: "Pago",
};

const WINDOW_LABEL: Record<number, string> = {
  7:  "próxima 1 semana",
  14: "próximas 2 semanas",
  21: "próximas 3 semanas",
  30: "próximo 1 mês",
  60: "próximos 2 meses",
  90: "próximos 3 meses",
};

const IMPORT_STATUS_LABEL: Record<string, string> = {
  pending_confirmation: "Aguardando confirmação",
  success: "Confirmado",
  failed: "Falhou",
  cancelled: "Cancelado",
};

function importStatusBadgeClass(s: ImportStatus | string): string {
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

function formatBrDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function httpStatus(error: unknown): number | undefined {
  return typeof error === "object" && error !== null && "status" in error
    ? (error as { status?: number }).status
    : undefined;
}

export default function ContasReceber() {
  const { data: user, isLoading: isLoadingUser } = useGetMe();

  if (isLoadingUser) return null;
  if (!user) return null;
  return user.role === "admin" ? <ContasReceberAdmin /> : <ContasReceberViewer />;
}

function ContasReceberViewer() {
  return (
    <div className="flex flex-col h-full w-full p-6 md:p-8 max-w-[1400px] mx-auto space-y-6">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Contas a Receber</h1>
        <p className="text-muted-foreground mt-2">
          Posição confirmada do fechamento publicado, em modo somente leitura.
        </p>
      </div>
      <DashboardTab viewer />
    </div>
  );
}

function ContasReceberAdmin() {
  return (
    <div className="flex flex-col h-full w-full p-6 md:p-8 max-w-[1400px] mx-auto space-y-6">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Contas a Receber</h1>
        <p className="text-muted-foreground mt-2">
          Consulte a posição atual de contas a receber do Conta Azul e monitore o aging.
        </p>
      </div>

      <DashboardTab />
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────────────
// Dashboard tab
// ────────────────────────────────────────────────────────────────────────────

function DashboardTab({ viewer = false }: { viewer?: boolean }) {
  const { period } = usePeriod();
  // Start with no date; initialize from the snapshot's referenceDate on first
  // successful fetch so aging is anchored to the photo date, not "today".
  const [refDate, setRefDate] = useState<string>("");
  const hasInitialized = useRef(false);

  const currentParams = refDate ? { referenceDate: refDate } : {};
  const adminQuery = useGetReceivablesCurrent(
    currentParams,
    {
      query: {
        enabled: !viewer,
        queryKey: getGetReceivablesCurrentQueryKey(currentParams),
      },
    },
  );
  const viewerQuery = useGetDashboardReceivables(period.year, period.month, {
    query: {
      enabled: viewer,
      queryKey: getGetDashboardReceivablesQueryKey(period.year, period.month),
      retry: (count, error) => httpStatus(error) !== 404 && count < 2,
    },
  });

  const viewerData = viewerQuery.data
    ? {
        ...viewerQuery.data,
        referenceDate: viewerQuery.data.referenceDate ?? "",
        referenceDateInferred: false,
        snapshot: null,
        manualAdjustmentCount: 0,
        importedRowCount: viewerQuery.data.rows.length,
        rows: viewerQuery.data.rows.map((row) => ({
          ...row,
          source: "imported" as const,
          bankAccount: null,
        })),
      }
    : undefined;
  const data = viewer ? viewerData : adminQuery.data;
  const isLoading = viewer ? viewerQuery.isLoading : adminQuery.isLoading;
  const isFetching = viewer ? viewerQuery.isFetching : adminQuery.isFetching;
  const refetch = viewer ? viewerQuery.refetch : adminQuery.refetch;
  const notPublished = viewer && httpStatus(viewerQuery.error) === 404;

  // Once: set refDate from the server-resolved date (snapshot-anchored default).
  // After that, user changes drive refDate and we never overwrite it.
  useEffect(() => {
    if (viewer) {
      setRefDate(viewerQuery.data?.referenceDate ?? "");
      return;
    }
    if (!hasInitialized.current && data?.referenceDate) {
      setRefDate(data.referenceDate);
      hasInitialized.current = true;
    }
  }, [data?.referenceDate, viewer, viewerQuery.data?.referenceDate]);

  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [bucketFilter, setBucketFilter] = useState<string>("all");
  const [paymentMethodFilter, setPaymentMethodFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [windowDays, setWindowDays] = useState<number | null>(null);
  const [includeOverdue, setIncludeOverdue] = useState(false);

  const rows = useMemo<ReceivableRow[]>(
    () => (data?.rows ?? []) as ReceivableRow[],
    [data?.rows],
  );

  // Window filter: applies to table + breakdowns; aging cards and Top 10 are unaffected.
  const windowedRows = useMemo(
    () => (refDate ? applyWindow(rows, refDate, windowDays, includeOverdue) : rows),
    [rows, refDate, windowDays, includeOverdue],
  );

  const windowedByPaymentMethod = useMemo(
    () =>
      groupBy(
        windowedRows,
        (r) => r.paymentMethod?.trim() || PAYMENT_METHOD_UNTAGGED,
        (r) => r.openAmount,
      ),
    [windowedRows],
  );

  const windowedByStatus = useMemo(
    () => groupBy(windowedRows, (r) => r.status ?? "", (r) => r.openAmount),
    [windowedRows],
  );

  const paymentMethodOptions = useMemo(() => {
    const methods = new Set(
      rows.map((r) => r.paymentMethod?.trim() || PAYMENT_METHOD_UNTAGGED),
    );
    return [...methods].sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [rows]);

  const filtered = useMemo(() => {
    return windowedRows.filter((r: ReceivableRow) => {
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (paymentMethodFilter !== "all") {
        const method = r.paymentMethod?.trim() || PAYMENT_METHOD_UNTAGGED;
        if (method !== paymentMethodFilter) return false;
      }
      if (bucketFilter !== "all") {
        const bucket = computeBucket(r.dueDate ?? null, refDate);
        if (bucket !== bucketFilter) return false;
      }
      if (!matchesReceivableSearch(r, search)) return false;
      return true;
    });
  }, [windowedRows, statusFilter, paymentMethodFilter, bucketFilter, search, refDate]);

  const filteredOpenAmountCents = useMemo(
    () => sumAmountsInCents(filtered.map((r) => r.openAmount)),
    [filtered],
  );

  const [pageSize, setPageSize] = useState(20);
  const [page, setPage] = useState(1);

  // Reset to page 1 whenever any filter or page size changes.
  useEffect(() => {
    setPage(1);
  }, [
    statusFilter,
    paymentMethodFilter,
    bucketFilter,
    search,
    windowDays,
    includeOverdue,
    pageSize,
  ]);

  const { pageRows, totalPages, startIndex, endIndex, currentPage } = useMemo(
    () => paginateRows(filtered, page, pageSize),
    [filtered, page, pageSize],
  );

  if (notPublished) {
    return (
      <Card data-testid="receivables-not-published">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Wallet className="h-5 w-5" />
            Período ainda não publicado
          </CardTitle>
          <CardDescription>
            O fechamento selecionado ainda não foi publicado. Escolha uma competência
            publicada no seletor de período para consultar Contas a Receber.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  if (viewer && viewerQuery.error) {
    return (
      <Card data-testid="receivables-load-error">
        <CardHeader>
          <CardTitle>Não foi possível carregar</CardTitle>
          <CardDescription>
            Houve uma falha ao buscar a posição publicada de Contas a Receber. Tente
            novamente em instantes.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  if (isLoading || !data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const noSnapshot = viewer
    ? data.referenceDate === ""
    : data.snapshot === null && data.manualAdjustmentCount === 0;

  const totalOpenNum = Number(data.summary.totalOpenAmount || "0");
  const pct = (amount: string) =>
    totalOpenNum === 0 ? "—" : ((Number(amount) / totalOpenNum) * 100).toFixed(1) + "%";

  // Five-card row definitions — order matters: Total first, then the four buckets.
  // cardSeparators() generates ["=", "+", "+", "+"] from this length, never hard-coded.
  const agingDefs = [
    {
      key: "total",
      title: "Total a receber",
      value: data.summary.totalOpenAmount,
      count: rows.length,
      className: "border-2 border-foreground/20 bg-card shadow-sm",
      titleClass: "text-sm font-medium text-foreground",
      testId: "total-card" as string | undefined,
      amountTestId: "total-open-amount",
    },
    ...data.summary.aging.map((b) => ({
      key: b.bucket,
      title: AGING_LABEL[b.bucket] ?? b.bucket,
      value: b.total,
      count: b.count,
      className: `border ${AGING_TONE[b.bucket] ?? ""}`,
      titleClass: "text-sm font-medium text-muted-foreground",
      testId: undefined as string | undefined,
      amountTestId: `aging-${b.bucket}-total`,
    })),
  ];
  const seps = cardSeparators(agingDefs.length);

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end gap-3 justify-between">
        <div className="flex flex-col gap-1">
          <Label
            htmlFor={viewer ? undefined : "ref-date"}
            className="text-xs text-muted-foreground"
          >
            {viewer ? "Data de referência do fechamento" : "Data de referência (aging)"}
          </Label>
          {viewer ? (
            <p className="text-sm font-medium" data-testid="viewer-reference-date">
              {formatBrDate(refDate)}
            </p>
          ) : (
            <Input
              id="ref-date"
              type="date"
              value={refDate}
              onChange={(e) => setRefDate(e.target.value)}
              className="w-48"
              data-testid="input-ref-date"
            />
          )}
          {refDate && (
            <p className="text-[11px] text-muted-foreground" data-testid="ref-date-display">
              Data usada no cálculo: {refDate.split("-").reverse().join("/")}
              {!viewer && data.referenceDateInferred && (
                <span className="ml-1 italic">(data inferida do horário de importação)</span>
              )}
            </p>
          )}
        </div>
        <div className="flex items-center gap-3">
          {viewer && refDate ? (
            <p className="text-xs text-muted-foreground" data-testid="viewer-snapshot-status">
              Posição confirmada para o fechamento selecionado.
            </p>
          ) : data.snapshot ? (
            <p className="text-xs text-muted-foreground">
              Último snapshot: <strong>{data.snapshot.originalFilename}</strong> em{" "}
              {new Date(data.snapshot.importedAt).toLocaleString("pt-BR")}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">Nenhum snapshot importado.</p>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            disabled={isFetching}
            data-testid="button-refresh"
          >
            <RefreshCw className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      {noSnapshot && (
        <Alert data-testid="receivables-no-snapshot">
          <Wallet className="h-4 w-4" />
          <AlertTitle>Sem posição confirmada para este período</AlertTitle>
          <AlertDescription>
            {viewer ? (
              "O fechamento está publicado, mas ainda não existe uma fotografia atual de Contas a Receber associada a ele."
            ) : (
              <>
                Use <strong>Operacional → Importação → Contas a Receber</strong> para enviar a primeira planilha de contas a
                receber exportada do Conta Azul.
              </>
            )}
          </AlertDescription>
        </Alert>
      )}

      {/* ── Posição total — aging card row with math-symbol separators ──────── */}
      <div>
        <p className="text-[11px] text-muted-foreground mb-2">Posição total</p>

        {/*
         * lg+ screens: flex row with "=" and "+" separators between cards.
         * Separators are generated from agingDefs.length — never hard-coded.
         * aria-hidden keeps them out of screen-reader flow.
         */}
        <div className="hidden lg:flex items-stretch gap-1">
          {agingDefs.map((def, i) => (
            <Fragment key={def.key}>
              {i > 0 && (
                <span
                  aria-hidden="true"
                  className="flex items-center px-1.5 text-xl font-light text-muted-foreground select-none self-center"
                >
                  {seps[i - 1]}
                </span>
              )}
              <Card
                className={`flex-1 ${def.className}`}
                {...(def.testId ? { "data-testid": def.testId } : {})}
              >
                <CardHeader className="pb-2">
                  <CardTitle className={def.titleClass}>{def.title}</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-semibold" data-testid={def.amountTestId}>
                    {formatBRL(def.value)}
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">
                    {def.count} {def.count === 1 ? "lançamento" : "lançamentos"}
                  </p>
                </CardContent>
              </Card>
            </Fragment>
          ))}
        </div>

        {/* Smaller screens: grid without symbols (they'd break wrapped layout) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 lg:hidden">
          {agingDefs.map((def) => (
            <Card
              key={def.key}
              className={def.className}
              {...(def.testId ? { "data-testid": def.testId } : {})}
            >
              <CardHeader className="pb-2">
                <CardTitle className={def.titleClass}>{def.title}</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-semibold" data-testid={def.amountTestId}>
                  {formatBRL(def.value)}
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  {def.count} {def.count === 1 ? "lançamento" : "lançamentos"}
                </p>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>

      {/* ── Top 10 clientes — full width, full snapshot, unaffected by window ── */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Top 10 clientes por valor em aberto</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {data.summary.topClients.length === 0 ? (
            <p className="text-sm text-muted-foreground">—</p>
          ) : (
            <>
              {/*
               * Outer grid — all rows share the same 3-column track definition so
               * every amount and percentage cell inherits the same column width.
               * Column 1 (name): stretches to fill; long names wrap naturally.
               * Column 2 (amount): sized to the widest value, right-aligned.
               * Column 3 (%): fixed-narrow, right-aligned.
               * items-start keeps amount/% aligned with the FIRST line of the name.
               * tabular-nums ensures digits in amounts/percents sit on the same axis.
               */}
              <div
                className="grid text-sm gap-y-2 items-start"
                style={{ gridTemplateColumns: "1fr minmax(7.5rem, auto) minmax(3.75rem, auto)" }}
              >
                {data.summary.topClients.map((c) => (
                  <Fragment key={c.client}>
                    <span className="break-words pr-3 leading-snug">{c.client}</span>
                    <span className="font-mono text-right tabular-nums leading-snug">
                      {formatBRL(c.totalOpen)}
                    </span>
                    <span className="text-muted-foreground text-xs text-right tabular-nums pl-2 leading-snug">
                      {clientPct(c.totalOpen, data.summary.totalOpenAmount)}
                    </span>
                  </Fragment>
                ))}
              </div>
              {/* Concentration summary — top-N sum / totalOpenAmount */}
              <div className="border-t pt-2 mt-1 text-xs text-muted-foreground">
                Top 10 ={" "}
                <strong>
                  {concentrationPct(
                    data.summary.topClients.map((c) => c.totalOpen),
                    data.summary.totalOpenAmount,
                  )}
                </strong>{" "}
                do total em aberto
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* ── Grouped section: everything the window affects ──────────────────── */}
      {/*
       * Solid border + tinted background visually groups the three elements
       * that respond to the window (payment-method, status, Lançamentos).
       * The window selector lives here — nowhere else on the page.
       */}
      <div className="border border-border rounded-xl bg-muted/30 p-5 space-y-5">

        {/* Header strip: window preset selector + "Incluir vencidos" toggle */}
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <Label className="text-xs font-semibold text-foreground whitespace-nowrap">
              Janela de vencimento
            </Label>
            <select
              value={windowDays === null ? "" : String(windowDays)}
              onChange={(e) =>
                setWindowDays(e.target.value === "" ? null : Number(e.target.value))
              }
              className="h-9 rounded-md border bg-background px-2 text-sm"
              data-testid="filter-window"
            >
              <option value="">Tudo</option>
              <option value="7">1 semana</option>
              <option value="14">2 semanas</option>
              <option value="21">3 semanas</option>
              <option value="30">1 mês</option>
              <option value="60">2 meses</option>
              <option value="90">3 meses</option>
            </select>
          </div>
          {windowDays !== null && (
            <div className="flex items-center gap-2">
              <Switch
                id="include-overdue"
                checked={includeOverdue}
                onCheckedChange={setIncludeOverdue}
              />
              <Label htmlFor="include-overdue" className="text-xs cursor-pointer">
                Incluir vencidos
              </Label>
            </div>
          )}
        </div>

        {/* Payment method + status side by side */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Por forma de pagamento</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {windowedByPaymentMethod.length === 0 ? (
                <p className="text-sm text-muted-foreground">—</p>
              ) : (
                windowedByPaymentMethod.map((s) => (
                  <div key={s.key} className="flex items-center justify-between text-sm gap-2">
                    <span className="min-w-0 flex-1 break-words">
                      {s.key === PAYMENT_METHOD_UNTAGGED ? "Não informado" : s.key}{" "}
                      <span className="text-muted-foreground">({s.count})</span>
                    </span>
                    <span className="font-mono shrink-0">{formatBRL(s.total)}</span>
                    <span className="text-muted-foreground text-xs w-12 text-right shrink-0">
                      {pct(s.total)}
                    </span>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Por status</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {windowedByStatus.length === 0 ? (
                <p className="text-sm text-muted-foreground">—</p>
              ) : (
                windowedByStatus.map((s) => (
                  <div key={s.key} className="flex items-center justify-between text-sm gap-2">
                    <span className="min-w-0 flex-1">
                      {STATUS_LABEL[s.key] ?? s.key}{" "}
                      <span className="text-muted-foreground">({s.count})</span>
                    </span>
                    <span className="font-mono shrink-0">{formatBRL(s.total)}</span>
                    <span className="text-muted-foreground text-xs w-12 text-right shrink-0">
                      {pct(s.total)}
                    </span>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>

        {/* Lançamentos card — filters, pagination and internal scroll unchanged */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-col md:flex-row gap-3 md:items-center justify-between">
              <div>
                <CardTitle className="text-lg">Lançamentos</CardTitle>
                <CardDescription>
                  {windowDays !== null
                    ? `Janela: ${WINDOW_LABEL[windowDays]}${includeOverdue ? " + vencidos" : ""} · ${filtered.length} lançamento${filtered.length !== 1 ? "s" : ""}`
                    : `Posição total · ${filtered.length} lançamento${filtered.length !== 1 ? "s" : ""}`}
                </CardDescription>
                <CardDescription>
                  Total em aberto:{" "}
                  <strong>{formatBRL(filteredOpenAmountCents / 100)}</strong>
                </CardDescription>
                {filtered.length > 0 ? (
                  <CardDescription data-testid="pagination-info">
                    Exibindo {startIndex}–{endIndex} de {filtered.length} lançamento{filtered.length !== 1 ? "s" : ""}
                  </CardDescription>
                ) : (
                  <CardDescription className="text-muted-foreground">
                    Nenhum lançamento corresponde aos filtros.
                  </CardDescription>
                )}
              </div>
              <div className="flex flex-wrap gap-2 items-center">
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="h-9 rounded-md border bg-background px-2 text-sm"
                  data-testid="filter-status"
                >
                  <option value="all">Todos os status</option>
                  {Object.entries(STATUS_LABEL).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
                <select
                  value={paymentMethodFilter}
                  onChange={(e) => setPaymentMethodFilter(e.target.value)}
                  className="h-9 rounded-md border bg-background px-2 text-sm"
                  aria-label="Forma de pagamento"
                  data-testid="filter-payment-method"
                >
                  <option value="all">Todas as formas</option>
                  {paymentMethodOptions.map((method) => (
                    <option key={method} value={method}>
                      {method === PAYMENT_METHOD_UNTAGGED ? "Não informado" : method}
                    </option>
                  ))}
                </select>
                <select
                  value={bucketFilter}
                  onChange={(e) => setBucketFilter(e.target.value)}
                  className="h-9 rounded-md border bg-background px-2 text-sm"
                  data-testid="filter-bucket"
                >
                  <option value="all">Todas as faixas</option>
                  {Object.entries(AGING_LABEL).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
                <Input
                  placeholder="Buscar por NF, cliente ou valor em aberto…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="h-9 w-64"
                  data-testid="input-search"
                />
                <div className="flex items-center gap-1.5 ml-auto">
                  <label htmlFor="page-size" className="text-xs text-muted-foreground whitespace-nowrap">
                    Linhas por página:
                  </label>
                  <select
                    id="page-size"
                    value={pageSize}
                    onChange={(e) => setPageSize(Number(e.target.value))}
                    className="h-9 rounded-md border bg-background px-2 text-sm"
                    data-testid="page-size-select"
                  >
                    {[10, 20, 50, 100].map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {filtered.length === 0 ? (
              <p className="text-center text-muted-foreground py-10">
                Nenhum lançamento corresponde aos filtros.
              </p>
            ) : (
              <>
                <div className="overflow-x-auto overflow-y-auto max-h-[480px] rounded-md border">
                  <Table>
                    <TableHeader className="sticky top-0 bg-card z-10">
                      <TableRow>
                        <TableHead>NF / Ref.</TableHead>
                        <TableHead>Cliente</TableHead>
                        <TableHead>Vencimento</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Forma</TableHead>
                        {!viewer && <TableHead>Conta</TableHead>}
                        <TableHead className="text-right">Original</TableHead>
                        <TableHead className="text-right">Em aberto</TableHead>
                        {!viewer && <TableHead>Origem</TableHead>}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {pageRows.map((r) => (
                        <TableRow key={r.id} data-testid={`row-${r.id}`}>
                          <TableCell className="text-xs text-muted-foreground">
                            {r.invoiceNumber ?? r.referenceCode ?? "—"}
                          </TableCell>
                          <TableCell className="max-w-[260px] truncate" title={r.clientName}>
                            {r.clientName}
                          </TableCell>
                          <TableCell>{formatBrDate(r.dueDate)}</TableCell>
                          <TableCell>
                            <Badge variant="outline">
                              {STATUS_LABEL[r.status] ?? r.status}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-xs">{r.paymentMethod ?? "—"}</TableCell>
                          {!viewer && (
                            <TableCell className="text-xs">{r.bankAccount ?? "—"}</TableCell>
                          )}
                          <TableCell className="text-right font-mono text-xs">
                            {formatBRL(r.originalAmount)}
                          </TableCell>
                          <TableCell className="text-right font-mono">
                            {formatBRL(r.openAmount)}
                          </TableCell>
                          {!viewer && (
                            <TableCell>
                              <Badge
                                variant={r.source === "manual" ? "secondary" : "outline"}
                                className="text-xs"
                              >
                                {r.source === "manual" ? "Ajuste" : "Importação"}
                              </Badge>
                            </TableCell>
                          )}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>

                {totalPages > 1 && (
                  <div className="flex items-center justify-between mt-3">
                    <span className="text-xs text-muted-foreground">
                      Página {currentPage} de {totalPages}
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        disabled={currentPage === 1}
                        data-testid="page-prev"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        disabled={currentPage === totalPages}
                        data-testid="page-next"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>

      </div>
    </div>
  );
}

function computeBucket(dueIso: string | null, refIso: string): string {
  if (!dueIso) return "30_plus";
  if (dueIso < refIso) return "vencido";
  const a = Date.UTC(
    Number(refIso.slice(0, 4)),
    Number(refIso.slice(5, 7)) - 1,
    Number(refIso.slice(8, 10)),
  );
  const b = Date.UTC(
    Number(dueIso.slice(0, 4)),
    Number(dueIso.slice(5, 7)) - 1,
    Number(dueIso.slice(8, 10)),
  );
  const days = Math.round((b - a) / 86400000);
  if (days <= 7) return "0_7";
  if (days <= 30) return "8_30";
  return "30_plus";
}

// ────────────────────────────────────────────────────────────────────────────
// Import tab
// ────────────────────────────────────────────────────────────────────────────

type ImportView = "upload" | "preview" | "done";

function todayInSaoPauloIso(): string {
  // The dashboard is operated from America/Sao_Paulo. Force the default to the
  // local civil date so the date input is unambiguous (always today in BR),
  // regardless of the browser's locale or timezone.
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  // en-CA gives YYYY-MM-DD which is the format <input type="date"> expects.
  return fmt.format(new Date());
}

export function ReceivablesImportTab() {
  const [view, setView] = useState<ImportView>("upload");
  const [preview, setPreview] = useState<ReceivablesPreview | null>(null);
  const [refDate, setRefDate] = useState<string>(todayInSaoPauloIso);
  const [confirmed, setConfirmed] = useState<{
    rowsInserted: number;
    rowsSuperseded: number;
  } | null>(null);
  const [cancelTarget, setCancelTarget] = useState<{ id: number; filename: string } | null>(
    null,
  );
  const fileRef = useRef<HTMLInputElement>(null);
  // Monotonic counter for refDate-driven preview refetches; only the latest
  // request's response is allowed to overwrite local preview state. Prevents
  // out-of-order responses from clobbering newer aging numbers.
  const refetchSeqRef = useRef(0);
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data: imports, isLoading: loadingImports } = useListReceivablesImports();

  const previewMutation = useMutation({
    mutationFn: async (file: File) => {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("referenceDate", refDate);
      try {
        return await customFetch<ReceivablesPreview>(
          "/api/receivables/imports/preview",
          { method: "POST", body: fd },
        );
      } catch (err) {
        const e = err as { status?: number; data?: { error?: string }; message?: string };
        throw new Error(
          e.data?.error ?? e.message ?? `HTTP ${e.status ?? "?"}: falha ao enviar arquivo`,
        );
      }
    },
    onSuccess: (data) => {
      setPreview(data);
      setRefDate(data.referenceDate);
      setView("preview");
      queryClient.invalidateQueries({ queryKey: getListReceivablesImportsQueryKey() });
    },
    onError: (err: Error) => {
      toast({
        variant: "destructive",
        title: "Erro ao processar arquivo",
        description: err.message,
      });
    },
  });

  const resumeMutation = useMutation({
    mutationFn: async (id: number) =>
      getReceivablesImportPreview(id, { referenceDate: refDate }),
    onSuccess: (data) => {
      setPreview(data);
      setRefDate(data.referenceDate);
      setView("preview");
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    onError: (err: unknown) => {
      const e = err as { data?: { error?: string }; message?: string };
      toast({
        variant: "destructive",
        title: "Não foi possível retomar a prévia",
        description: e.data?.error ?? e.message ?? "Tente fazer um novo upload.",
      });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: async (id: number) => cancelReceivablesImport(id),
    onSuccess: () => {
      toast({
        title: "Prévia cancelada",
        description: "Nenhum dado confirmado foi alterado.",
      });
      queryClient.invalidateQueries({ queryKey: getListReceivablesImportsQueryKey() });
      setCancelTarget(null);
    },
    onError: (err: unknown) => {
      const e = err as { data?: { error?: string }; message?: string };
      toast({
        variant: "destructive",
        title: "Erro ao cancelar",
        description: e.data?.error ?? e.message ?? "Tente novamente.",
      });
      setCancelTarget(null);
    },
  });

  const confirmMutation = useConfirmReceivablesImport({
    mutation: {
      onSuccess: (data) => {
        setConfirmed({
          rowsInserted: data.rowsInserted,
          rowsSuperseded: data.rowsSuperseded,
        });
        setView("done");
        queryClient.invalidateQueries({ queryKey: getListReceivablesImportsQueryKey() });
        queryClient.invalidateQueries({ queryKey: getGetReceivablesCurrentQueryKey() });
        toast({
          title: "Importação concluída",
          description: `${data.rowsInserted} lançamentos salvos.`,
        });
      },
      onError: (err: unknown) => {
        const e = err as { data?: { error?: string }; message?: string };
        toast({
          variant: "destructive",
          title: "Erro ao confirmar",
          description: e.data?.error ?? e.message ?? "Tente novamente.",
        });
      },
    },
  });

  const onPickFile = (file: File | undefined) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!lower.endsWith(".xls") && !lower.endsWith(".xlsx")) {
      toast({
        variant: "destructive",
        title: "Arquivo inválido",
        description: "Selecione um arquivo .xls ou .xlsx.",
      });
      return;
    }
    previewMutation.mutate(file);
  };

  const reset = () => {
    setPreview(null);
    setConfirmed(null);
    setView("upload");
    if (fileRef.current) fileRef.current.value = "";
  };

  return (
    <div className="space-y-6">
      {view === "upload" && (
        <Card className="border-dashed border-2">
          <CardContent className="p-12 flex flex-col items-center text-center">
            <input
              type="file"
              accept=".xls,.xlsx"
              className="hidden"
              ref={fileRef}
              onChange={(e) => onPickFile(e.target.files?.[0])}
              disabled={previewMutation.isPending}
              data-testid="input-file"
            />
            <div
              className="w-full max-w-xl p-8 rounded-xl"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                onPickFile(e.dataTransfer.files[0]);
              }}
            >
              {previewMutation.isPending ? (
                <div className="flex flex-col items-center">
                  <UploadCloud className="h-10 w-10 animate-bounce text-primary mb-3" />
                  <h3 className="text-lg font-medium">Processando planilha…</h3>
                </div>
              ) : (
                <div className="flex flex-col items-center">
                  <div className="h-16 w-16 rounded-full bg-primary/10 text-primary flex items-center justify-center mb-4">
                    <FileUp className="h-8 w-8" />
                  </div>
                  <h3 className="text-lg font-medium">
                    Arraste o arquivo .xls ou .xlsx aqui
                  </h3>
                  <p className="text-sm text-muted-foreground mt-2 mb-6">
                    Exporte de Conta Azul → Contas a Receber → Exportar planilha. A confirmação
                    substitui o snapshot atual.
                  </p>
                  <div className="flex flex-col items-center gap-1 mb-4">
                    <div className="flex items-center gap-3">
                      <Label htmlFor="ref-date-import" className="text-sm">
                        Data de referência (aging):
                      </Label>
                      <Input
                        id="ref-date-import"
                        type="date"
                        value={refDate}
                        onChange={(e) => setRefDate(e.target.value)}
                        className="w-44"
                        data-testid="input-ref-date-import"
                      />
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Padrão: hoje em Brasília ({refDate.split("-").reverse().join("/")}).
                      Usada apenas para classificar vencidos × a vencer.
                    </p>
                  </div>
                  <Button
                    onClick={() => fileRef.current?.click()}
                    size="lg"
                    data-testid="button-select-file"
                  >
                    Selecionar arquivo
                  </Button>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {view === "preview" && preview && (
        <PreviewPanel
          preview={preview}
          refDate={refDate}
          onRefDateChange={async (next) => {
            const previousRefDate = refDate;
            setRefDate(next);
            const seq = ++refetchSeqRef.current;
            try {
              const fresh = await getReceivablesImportPreview(preview.importId, {
                referenceDate: next,
              });
              // Drop stale responses: a newer request was fired after this one.
              if (seq !== refetchSeqRef.current) return;
              setPreview(fresh);
              // Sync local refDate to what the server actually used (server may
              // normalize / clamp), and only when this is still the latest call.
              if (fresh.referenceDate) setRefDate(fresh.referenceDate);
            } catch (err) {
              if (seq !== refetchSeqRef.current) return;
              // Revert the displayed date so the input never disagrees with the
              // aging cards (the cards still show numbers for previousRefDate).
              setRefDate(previousRefDate);
              const e = err as { data?: { error?: string }; message?: string };
              toast({
                variant: "destructive",
                title: "Não foi possível recalcular o aging",
                description:
                  (e.data?.error ?? e.message ?? "Tente novamente.") +
                  ` Data revertida para ${previousRefDate.split("-").reverse().join("/")}.`,
              });
            }
          }}
          isConfirming={confirmMutation.isPending}
          onConfirm={() =>
            confirmMutation.mutate({
              data: { importId: preview.importId, referenceDate: refDate },
            })
          }
          onCancel={reset}
        />
      )}

      {view === "done" && confirmed && (
        <Alert>
          <CheckCircle2 className="h-4 w-4" />
          <AlertTitle>Importação concluída</AlertTitle>
          <AlertDescription>
            {confirmed.rowsInserted} novos lançamentos importados.{" "}
            {confirmed.rowsSuperseded > 0
              ? `${confirmed.rowsSuperseded} lançamentos do snapshot anterior foram substituídos.`
              : "Nenhum snapshot anterior existia."}{" "}
            <Button variant="link" className="p-0 h-auto" onClick={reset}>
              Importar outro arquivo
            </Button>
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Histórico de importações</CardTitle>
          <CardDescription>Últimas 50 importações de contas a receber.</CardDescription>
        </CardHeader>
        <CardContent>
          {loadingImports ? (
            <Skeleton className="h-32 w-full" />
          ) : !imports || imports.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma importação ainda.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Arquivo</TableHead>
                  <TableHead>Data ref.</TableHead>
                  <TableHead>Linhas</TableHead>
                  <TableHead>Importado em</TableHead>
                  <TableHead>Por</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {imports.map((imp: ReceivablesImportSummary) => (
                  <TableRow key={imp.id}>
                    <TableCell className="max-w-[280px]">
                      <div className="flex items-center gap-2">
                        <FileIcon className="h-4 w-4 text-muted-foreground shrink-0" />
                        <div className="min-w-0">
                          <div className="truncate text-sm" title={imp.originalFilename}>
                            {imp.originalFilename}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {formatBytes(imp.bytes)} ·{" "}
                            <span className="font-mono">
                              {imp.fileHash.substring(0, 8)}
                            </span>
                          </div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="text-xs">{formatBrDate(imp.referenceDate)}</TableCell>
                    <TableCell className="text-xs">{imp.rowCount}</TableCell>
                    <TableCell className="text-xs">
                      {new Date(imp.importedAt).toLocaleString("pt-BR")}
                    </TableCell>
                    <TableCell className="text-xs">{imp.importedByName ?? "—"}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className={importStatusBadgeClass(imp.status)}>
                        {IMPORT_STATUS_LABEL[imp.status] ?? imp.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      {imp.status === "pending_confirmation" && (
                        <div className="flex justify-end gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => resumeMutation.mutate(imp.id)}
                            disabled={resumeMutation.isPending}
                          >
                            <Play className="h-3 w-3 mr-1" /> Retomar
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              setCancelTarget({ id: imp.id, filename: imp.originalFilename })
                            }
                          >
                            <Ban className="h-3 w-3" />
                          </Button>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <AlertDialog open={cancelTarget !== null} onOpenChange={(o) => !o && setCancelTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancelar prévia?</AlertDialogTitle>
            <AlertDialogDescription>
              A prévia "{cancelTarget?.filename}" será marcada como cancelada. Nenhum dado
              confirmado é alterado.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => cancelTarget && cancelMutation.mutate(cancelTarget.id)}
            >
              Cancelar prévia
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function PreviewPanel({
  preview,
  refDate,
  onRefDateChange,
  onConfirm,
  onCancel,
  isConfirming,
}: {
  preview: ReceivablesPreview;
  refDate: string;
  onRefDateChange: (s: string) => void | Promise<void>;
  onConfirm: () => void;
  onCancel: () => void;
  isConfirming: boolean;
}) {
  return (
    <div className="space-y-4" data-testid="preview-section">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold">{preview.originalFilename}</h2>
          <div className="flex items-center gap-2 text-xs text-muted-foreground mt-1 flex-wrap">
            <span>{formatBytes(preview.bytes)}</span>
            <span>·</span>
            <span>{preview.parsedRowCount} linhas</span>
            <span>·</span>
            <span className="font-mono">SHA256: {preview.fileHash.substring(0, 8)}</span>
            <span>·</span>
            <Badge
              variant="outline"
              className={importStatusBadgeClass("pending_confirmation")}
            >
              {IMPORT_STATUS_LABEL.pending_confirmation} (#{preview.importId})
            </Badge>
          </div>
        </div>
        <Button variant="outline" onClick={onCancel}>
          Voltar
        </Button>
      </div>

      {preview.alreadyImported && (
        <Alert className="bg-yellow-50 border-yellow-200 text-yellow-900">
          <AlertTriangle className="h-4 w-4 text-yellow-600" />
          <AlertTitle className="text-yellow-800">Arquivo já importado</AlertTitle>
          <AlertDescription>
            Este exato arquivo já foi importado anteriormente (#{preview.existingImportId}).
            Confirmar criará um novo snapshot que substitui o atual.
          </AlertDescription>
        </Alert>
      )}

      {preview.warnings.length > 0 && (
        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Avisos do parser</AlertTitle>
          <AlertDescription>
            <ul className="list-disc pl-5 mt-2 text-sm space-y-1">
              {preview.warnings.slice(0, 10).map((w, i) => (
                <li key={i}>{w}</li>
              ))}
              {preview.warnings.length > 10 && (
                <li className="text-muted-foreground">
                  + {preview.warnings.length - 10} avisos…
                </li>
              )}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Resumo da importação</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Stat label="Total de linhas" value={String(preview.summary.totalRows)} />
            <Stat
              label="Total em aberto"
              value={formatBRL(preview.summary.totalOpenAmount)}
            />
            <div className="flex flex-col gap-1">
              <Label className="text-xs text-muted-foreground">
                Data de referência (aging)
              </Label>
              <Input
                type="date"
                value={refDate}
                onChange={(e) => onRefDateChange(e.target.value)}
                className="h-8 w-40"
                data-testid="input-confirm-ref-date"
              />
              <p className="text-[11px] text-muted-foreground">
                Data usada no cálculo: {refDate.split("-").reverse().join("/")}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            {preview.summary.aging.map((b) => (
              <div
                key={b.bucket}
                className={`rounded-md border p-3 ${AGING_TONE[b.bucket] ?? ""}`}
              >
                <div className="text-xs text-muted-foreground">
                  {AGING_LABEL[b.bucket] ?? b.bucket}
                </div>
                <div className="font-semibold text-lg">{formatBRL(b.total)}</div>
                <div className="text-xs text-muted-foreground">{b.count} lançamentos</div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Colunas detectadas</CardTitle>
          <CardDescription>
            Mapeamento das colunas da planilha para os campos do sistema.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
            {Object.entries(preview.detectedColumns).map(([k, v]) => (
              <div key={k} className="flex justify-between border rounded px-2 py-1">
                <span className="font-medium">{k}</span>
                <span className="text-muted-foreground">{v}</span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-end gap-2 sticky bottom-0 bg-background/80 backdrop-blur p-2 rounded-md">
        <Button variant="outline" onClick={onCancel}>
          Cancelar
        </Button>
        <Button onClick={onConfirm} disabled={isConfirming} data-testid="button-confirm">
          {isConfirming ? (
            <>
              <Loader2 className="h-4 w-4 mr-2 animate-spin" /> Confirmando…
            </>
          ) : (
            <>Confirmar e substituir snapshot</>
          )}
        </Button>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border p-3 bg-muted/30">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="font-semibold text-lg mt-1">{value}</div>
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────────────
// Manual adjustments tab
// ────────────────────────────────────────────────────────────────────────────

function ManualAdjustmentsTab() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data, isLoading } = useListManualReceivableAdjustments();
  const [editing, setEditing] = useState<ManualReceivableAdjustment | null>(null);
  const [open, setOpen] = useState(false);

  const createMutation = useCreateManualReceivableAdjustment({
    mutation: {
      onSuccess: () => {
        toast({ title: "Ajuste manual criado." });
        queryClient.invalidateQueries({ queryKey: getListManualReceivableAdjustmentsQueryKey() });
        queryClient.invalidateQueries({ queryKey: getGetReceivablesCurrentQueryKey() });
        setOpen(false);
      },
      onError: (err: unknown) => {
        const e = err as { data?: { error?: string }; message?: string };
        toast({
          variant: "destructive",
          title: "Erro ao criar",
          description: e.data?.error ?? e.message ?? "Tente novamente.",
        });
      },
    },
  });

  const updateMutation = useUpdateManualReceivableAdjustment({
    mutation: {
      onSuccess: () => {
        toast({ title: "Ajuste atualizado." });
        queryClient.invalidateQueries({ queryKey: getListManualReceivableAdjustmentsQueryKey() });
        queryClient.invalidateQueries({ queryKey: getGetReceivablesCurrentQueryKey() });
        setOpen(false);
        setEditing(null);
      },
      onError: (err: unknown) => {
        const e = err as { data?: { error?: string }; message?: string };
        toast({
          variant: "destructive",
          title: "Erro ao atualizar",
          description: e.data?.error ?? e.message ?? "Tente novamente.",
        });
      },
    },
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold">Ajustes manuais</h2>
          <p className="text-sm text-muted-foreground">
            Lançamentos extras (ou exclusões) aplicados sobre o snapshot importado. Apenas
            ajustes ativos entram nos totais.
          </p>
        </div>
        <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setEditing(null); }}>
          <DialogTrigger asChild>
            <Button data-testid="button-new-adjustment">
              <Plus className="h-4 w-4 mr-2" /> Novo ajuste
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{editing ? "Editar ajuste manual" : "Novo ajuste manual"}</DialogTitle>
              <DialogDescription>
                Use para corrigir omissões ou registrar recebíveis que não estão na planilha
                exportada.
              </DialogDescription>
            </DialogHeader>
            <AdjustmentForm
              key={editing?.id ?? "new"}
              initial={editing}
              isPending={createMutation.isPending || updateMutation.isPending}
              onSubmit={(values) => {
                if (editing) {
                  updateMutation.mutate({ id: editing.id, data: values });
                } else {
                  createMutation.mutate({ data: values });
                }
              }}
            />
          </DialogContent>
        </Dialog>
      </div>

      <Card>
        <CardContent className="pt-6">
          {isLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : !data || data.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum ajuste manual cadastrado.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Vencimento</TableHead>
                  <TableHead>Descrição</TableHead>
                  <TableHead>Motivo</TableHead>
                  <TableHead className="text-right">Valor</TableHead>
                  <TableHead>Ativo</TableHead>
                  <TableHead></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.map((a) => (
                  <TableRow key={a.id} data-testid={`adj-row-${a.id}`}>
                    <TableCell>{a.clientName}</TableCell>
                    <TableCell>{formatBrDate(a.dueDate)}</TableCell>
                    <TableCell className="text-sm">{a.description}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {a.reason}
                    </TableCell>
                    <TableCell className="text-right font-mono">
                      {formatBRL(a.amount)}
                    </TableCell>
                    <TableCell>
                      <Switch
                        checked={a.active}
                        onCheckedChange={(checked) =>
                          updateMutation.mutate({
                            id: a.id,
                            data: { active: checked },
                          })
                        }
                        data-testid={`adj-active-${a.id}`}
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setEditing(a);
                          setOpen(true);
                        }}
                      >
                        <Pencil className="h-3 w-3" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

interface AdjFormValues {
  clientName: string;
  description: string;
  amount: string;
  dueDate: string;
  reason: string;
  active?: boolean;
}

function AdjustmentForm({
  initial,
  isPending,
  onSubmit,
}: {
  initial: ManualReceivableAdjustment | null;
  isPending: boolean;
  onSubmit: (v: AdjFormValues) => void;
}) {
  const [clientName, setClientName] = useState(initial?.clientName ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [amount, setAmount] = useState(initial?.amount ?? "");
  const [dueDate, setDueDate] = useState(initial?.dueDate ?? "");
  const [reason, setReason] = useState(initial?.reason ?? "");
  const [active, setActive] = useState(initial?.active ?? true);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        // Accept both pt-BR ("1.234,56") and dot-decimal ("1234.56"); only
        // strip thousand-dots when a comma decimal is present.
        const trimmed = amount.trim();
        const normalizedAmount = trimmed.includes(",")
          ? trimmed.replace(/\./g, "").replace(",", ".")
          : trimmed;
        onSubmit({
          clientName: clientName.trim(),
          description: description.trim(),
          amount: normalizedAmount,
          dueDate,
          reason: reason.trim(),
          active,
        });
      }}
      className="space-y-3"
    >
      <div>
        <Label htmlFor="adj-client">Cliente</Label>
        <Input
          id="adj-client"
          value={clientName}
          onChange={(e) => setClientName(e.target.value)}
          required
          data-testid="input-adj-client"
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="adj-amount">Valor (BRL)</Label>
          <Input
            id="adj-amount"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="1234.56"
            required
            data-testid="input-adj-amount"
          />
        </div>
        <div>
          <Label htmlFor="adj-due">Vencimento</Label>
          <Input
            id="adj-due"
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            required
            data-testid="input-adj-due"
          />
        </div>
      </div>
      <div>
        <Label htmlFor="adj-desc">Descrição</Label>
        <Input
          id="adj-desc"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          required
          data-testid="input-adj-desc"
        />
      </div>
      <div>
        <Label htmlFor="adj-reason">Motivo do ajuste</Label>
        <Textarea
          id="adj-reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          required
          rows={2}
          data-testid="input-adj-reason"
        />
      </div>
      <div className="flex items-center gap-2">
        <Switch checked={active} onCheckedChange={setActive} id="adj-active" />
        <Label htmlFor="adj-active" className="text-sm">
          Ativo (entra nos totais)
        </Label>
      </div>
      <DialogFooter>
        <Button type="submit" disabled={isPending} data-testid="button-save-adj">
          {isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
          Salvar
        </Button>
      </DialogFooter>
    </form>
  );
}
