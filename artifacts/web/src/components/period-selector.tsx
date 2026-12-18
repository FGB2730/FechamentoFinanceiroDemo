import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { usePeriod } from "@/contexts/period-context";
import { Button } from "@/components/ui/button";
import { ChevronLeft, ChevronRight, Calendar as CalendarIcon } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import {
  useGetMe,
  getPublishedPeriods,
  getGetPublishedPeriodsQueryKey,
} from "@workspace/api-client-react";
import { formatYearMonthPt } from "@/lib/format";

const ymKey = (p: { year: number; month: number }) => p.year * 100 + p.month;

export function PeriodSelector() {
  const { period, setPeriod, nextMonth, prevMonth, periodText } = usePeriod();
  const { data: me } = useGetMe();
  const isViewer = me != null && me.role !== "admin";

  // Viewers may only ever open published competências, so their navigation is
  // driven by the published list rather than a free month/year range. Admins
  // keep the full range and never issue this query.
  const publishedQuery = useQuery({
    queryKey: getGetPublishedPeriodsQueryKey(),
    queryFn: () => getPublishedPeriods(),
    enabled: isViewer,
  });
  const published = publishedQuery.data?.periods;

  // The stored period comes from sessionStorage and may point anywhere — at a
  // month that was never published, or one that has since been reopened. Snap
  // viewers to the most recent published competência instead of leaving them
  // parked on a month they are not allowed to see.
  useEffect(() => {
    if (!isViewer || !published?.length) return;
    if (published.some((p) => ymKey(p) === ymKey(period))) return;
    const latest = published[published.length - 1]!;
    setPeriod({ year: latest.year, month: latest.month });
    // setPeriod is recreated every render by the context, so it is intentionally
    // not a dependency — including it would re-run this effect endlessly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isViewer, published, period.year, period.month]);

  const years = Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - 2 + i);
  const months = Array.from({ length: 12 }, (_, i) => i + 1);

  // ---- Viewer: published periods only ----
  if (isViewer) {
    const options = published ?? [];
    const index = options.findIndex((p) => ymKey(p) === ymKey(period));
    const goTo = (i: number) => {
      const target = options[i];
      if (target) setPeriod({ year: target.year, month: target.month });
    };

    return (
      <div className="flex items-center gap-1 bg-card border rounded-md p-1 shadow-sm">
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          disabled={index <= 0}
          onClick={() => goTo(index - 1)}
          data-testid="period-prev"
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>

        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              className="h-8 font-medium px-3 text-sm min-w-[140px] flex justify-center gap-2"
              disabled={!options.length}
              data-testid="period-trigger"
            >
              <CalendarIcon className="h-4 w-4 text-muted-foreground" />
              {periodText}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-2" align="end">
            {!options.length ? (
              <p className="text-sm text-muted-foreground px-2 py-1.5">
                {publishedQuery.isLoading
                  ? "Carregando períodos…"
                  : "Nenhum período publicado ainda."}
              </p>
            ) : (
              <div className="flex flex-col max-h-72 overflow-y-auto min-w-[160px]">
                <p className="text-xs text-muted-foreground px-2 pb-1.5">
                  Competências publicadas
                </p>
                {[...options].reverse().map((p) => {
                  const selected = ymKey(p) === ymKey(period);
                  return (
                    <button
                      key={ymKey(p)}
                      type="button"
                      onClick={() => setPeriod({ year: p.year, month: p.month })}
                      className={`text-left text-sm rounded px-2 py-1.5 hover:bg-accent ${
                        selected ? "bg-accent font-medium" : ""
                      }`}
                      data-testid={`period-option-${ymKey(p)}`}
                    >
                      {formatYearMonthPt(p.year, p.month)}
                    </button>
                  );
                })}
              </div>
            )}
          </PopoverContent>
        </Popover>

        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          disabled={index < 0 || index >= options.length - 1}
          onClick={() => goTo(index + 1)}
          data-testid="period-next"
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    );
  }

  // ---- Admin: unrestricted range ----
  return (
    <div className="flex items-center gap-1 bg-card border rounded-md p-1 shadow-sm">
      <Button variant="ghost" size="icon" className="h-8 w-8" onClick={prevMonth} data-testid="period-prev">
        <ChevronLeft className="h-4 w-4" />
      </Button>

      <Popover>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            className="h-8 font-medium px-3 text-sm min-w-[140px] flex justify-center gap-2"
            data-testid="period-trigger"
          >
            <CalendarIcon className="h-4 w-4 text-muted-foreground" />
            {periodText}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-4" align="end">
          <div className="flex gap-4">
            <div className="space-y-2">
              <div className="text-sm font-medium">Mês</div>
              <Select
                value={period.month.toString()}
                onValueChange={(val) => setPeriod({ ...period, month: parseInt(val, 10) })}
              >
                <SelectTrigger className="w-[120px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {months.map((m) => (
                    <SelectItem key={m} value={m.toString()}>
                      <span className="capitalize">
                        {format(new Date(2000, m - 1), "MMMM", { locale: ptBR })}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <div className="text-sm font-medium">Ano</div>
              <Select
                value={period.year.toString()}
                onValueChange={(val) => setPeriod({ ...period, year: parseInt(val, 10) })}
              >
                <SelectTrigger className="w-[100px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {years.map((y) => (
                    <SelectItem key={y} value={y.toString()}>
                      {y}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </PopoverContent>
      </Popover>

      <Button variant="ghost" size="icon" className="h-8 w-8" onClick={nextMonth} data-testid="period-next">
        <ChevronRight className="h-4 w-4" />
      </Button>
    </div>
  );
}
