import type { ReactNode } from "react";
import { Info, TrendingUp } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

export function formatDashboardBRL(
  value: number | string | null | undefined,
): string {
  if (value == null) return "—";
  const amount = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(amount)) return "—";
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(amount);
}

export function formatDashboardPct(value: number | null | undefined): string {
  if (value == null) return "—";
  const prefix = value > 0 ? "+" : "";
  return `${prefix}${(value * 100).toFixed(1).replace(".", ",")}%`;
}

export function formatCompactBRL(value: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
    notation: "compact",
    compactDisplay: "short",
    maximumFractionDigits: 1,
  }).format(value);
}

export function HelpTooltip({
  text,
  testId,
}: {
  text: string;
  testId: string;
}) {
  return (
    <Tooltip delayDuration={300}>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="inline-flex shrink-0 items-center justify-center rounded-full text-muted-foreground/60 transition-colors hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={text}
          data-testid={testId}
        >
          <Info className="h-3.5 w-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent
        sideOffset={6}
        className="max-w-[280px] border bg-popover p-3 text-popover-foreground shadow-md"
      >
        <p className="text-center text-[13px] font-normal leading-relaxed">
          {text}
        </p>
      </TooltipContent>
    </Tooltip>
  );
}

export function ChartEmpty({ message }: { message: string }) {
  return (
    <div className="flex h-full min-h-[200px] flex-col items-center justify-center text-muted-foreground">
      <TrendingUp className="mb-2 h-10 w-10 opacity-30" />
      <p className="px-4 text-center text-sm">{message}</p>
    </div>
  );
}

export function TooltipShell({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="rounded-lg border bg-popover px-3 py-2 text-sm shadow-md">
      <p className="mb-1.5 font-medium">{title}</p>
      <div className="space-y-1">{children}</div>
    </div>
  );
}

export function TooltipRow({
  color,
  label,
  value,
  tone,
}: {
  color?: string;
  label: string;
  value: string;
  tone?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-6">
      <span className="flex items-center gap-1.5 text-muted-foreground">
        {color && (
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ background: color }}
          />
        )}
        {label}
      </span>
      <span className={`font-mono tabular-nums ${tone ?? ""}`}>{value}</span>
    </div>
  );
}

export function signClass(value: number): string {
  if (value > 0) return "text-emerald-600 dark:text-emerald-500";
  if (value < 0) return "text-destructive";
  return "text-muted-foreground";
}

export function KpiComparison({
  pct,
  delta,
  isFolego,
  label,
  testId,
}: {
  pct: number | null;
  delta: string | number | null;
  isFolego?: boolean;
  label: string;
  testId: string;
}) {
  if (pct != null) {
    const val = pct * 100;
    const sign = val > 0 ? "+" : "";
    const color =
      val > 0
        ? "text-emerald-700 bg-emerald-50 dark:text-emerald-400 dark:bg-emerald-400/10"
        : val < 0
          ? "text-destructive bg-destructive/10 dark:text-destructive dark:bg-destructive/10"
          : "text-muted-foreground bg-muted";
    return (
      <div
        className={`text-[11px] px-1.5 py-0.5 rounded flex items-center font-medium ${color}`}
        data-testid={testId}
      >
        {label} {sign}
        {val.toFixed(1).replace(".", ",")}%
      </div>
    );
  }

  if (delta != null) {
    const val = Number(delta);
    const sign = val > 0 ? "+" : "";
    const color =
      val > 0
        ? "text-emerald-700 bg-emerald-50 dark:text-emerald-400 dark:bg-emerald-400/10"
        : val < 0
          ? "text-destructive bg-destructive/10 dark:text-destructive dark:bg-destructive/10"
          : "text-muted-foreground bg-muted";

    if (isFolego) {
      return (
        <div
          className={`text-[11px] px-1.5 py-0.5 rounded flex items-center font-medium ${color}`}
          data-testid={testId}
        >
          {label} {sign}
          {val.toFixed(1).replace(".", ",")}m
        </div>
      );
    }

    return (
      <div
        className={`text-[11px] px-1.5 py-0.5 rounded flex items-center font-medium ${color}`}
        data-testid={testId}
      >
        {label} {sign}
        {formatCompactBRL(val)}
      </div>
    );
  }

  return (
    <div
      className="text-[11px] px-1.5 py-0.5 rounded flex items-center font-medium text-muted-foreground bg-muted"
      data-testid={testId}
    >
      {label} N/D
    </div>
  );
}

const MONTHS_PT_SHORT = [
  "Jan",
  "Fev",
  "Mar",
  "Abr",
  "Mai",
  "Jun",
  "Jul",
  "Ago",
  "Set",
  "Out",
  "Nov",
  "Dez",
];

export function formatRollingLabel(month: number, year: number): string {
  const m = MONTHS_PT_SHORT[month - 1];
  const y = String(year).slice(-2);
  return `${m}/${y}`;
}
