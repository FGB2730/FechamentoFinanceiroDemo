import type { InvestmentEventKind } from "@workspace/db";

/** DEC-50: opening balances include yield from before the system existed. */
export const INVESTMENT_BASE_MONTH = { year: 2025, month: 1 } as const;

export function isInvestmentBaseMonth(year: number, month: number): boolean {
  return year === INVESTMENT_BASE_MONTH.year && month === INVESTMENT_BASE_MONTH.month;
}

/**
 * Pure domain logic for deriving investment principal and monthly yield from
 * dated aporte/resgate events plus monthly gross positions.
 *
 * Money is handled in integer cents internally to avoid floating-point drift,
 * and returned as 2-decimal strings to match the rest of the codebase.
 */

export interface InvestmentEventLike {
  year: number;
  month: number;
  kind: InvestmentEventKind;
  /** Positive magnitude, 2-decimal money string. */
  amount: string;
}

export function toCents(v: string | number): number {
  return Math.round(Number(v) * 100);
}

export function fromCents(cents: number): string {
  return (cents / 100).toFixed(2);
}

function ymKey(year: number, month: number): number {
  return year * 100 + month;
}

/**
 * Effective principal (principal efetivo) at a given competência:
 * Σ aportes − Σ resgates over all events dated on or before (year, month).
 */
export function computeEffectivePrincipal(
  events: InvestmentEventLike[],
  year: number,
  month: number,
): string {
  const cutoff = ymKey(year, month);
  let cents = 0;
  for (const e of events) {
    if (ymKey(e.year, e.month) > cutoff) continue;
    const amt = toCents(e.amount);
    cents += e.kind === "aporte" ? amt : -amt;
  }
  return fromCents(cents);
}

/** Sum of event amounts of a given kind within a single competência month. */
export function sumEventsInMonth(
  events: InvestmentEventLike[],
  year: number,
  month: number,
  kind: InvestmentEventKind,
): string {
  let cents = 0;
  for (const e of events) {
    if (e.year === year && e.month === month && e.kind === kind) {
      cents += toCents(e.amount);
    }
  }
  return fromCents(cents);
}

/**
 * Monthly yield (rendimento do mês):
 *   grossCurrent − grossPrevious − aportes + resgates
 *
 * `grossPrevious` is the gross of the same product in the immediately previous
 * month (null/0 when there is no prior-month position). Yield may be NEGATIVE
 * and is never clamped.
 */
export interface MonthReturnInput {
  /** Rendimento do mês — 2-decimal money string, may be negative. */
  monthYield: string;
  /** Previous-month gross for the same product; null when there is no prior position. */
  grossPrevious: string | null;
  /** Σ aportes dated in the month, 2-decimal money string. */
  aportes: string;
}

/**
 * Monthly return as a decimal fraction:
 *   monthReturn = monthYield ÷ (grossPrevious + aportesInMonth)
 *
 * Null (never 0) when there is no previous-month position, or when the
 * denominator is ≤ 0. Negative yields yield negative returns — never clamped.
 */
export function computeMonthReturn(input: MonthReturnInput): number | null {
  if (input.grossPrevious == null) return null;
  const denom = toCents(input.grossPrevious) + toCents(input.aportes);
  if (denom <= 0) return null;
  return toCents(input.monthYield) / denom;
}

/**
 * Portfolio-level monthly return: aggregated numerator ÷ aggregated
 * denominator (Σ yields ÷ Σ (grossPrevious + aportes)) — NOT an average of
 * per-product returns. Products without a previous-month gross or with a
 * non-positive denominator contribute nothing. Null when nothing contributes.
 */
export function computePortfolioMonthReturn(items: MonthReturnInput[]): number | null {
  let numerator = 0;
  let denominator = 0;
  for (const it of items) {
    if (it.grossPrevious == null) continue;
    const d = toCents(it.grossPrevious) + toCents(it.aportes);
    if (d <= 0) continue;
    numerator += toCents(it.monthYield);
    denominator += d;
  }
  if (denominator <= 0) return null;
  return numerator / denominator;
}

/**
 * Compounded year-to-date return: (1+r₁)×(1+r₂)×…−1 over the NON-NULL monthly
 * returns, in order. Null months are skipped (not treated as zero). If every
 * month is null, the result is null. Never a simple sum.
 */
export function computeYtdReturn(monthlyReturns: Array<number | null>): number | null {
  let acc = 1;
  let any = false;
  for (const r of monthlyReturns) {
    if (r == null) continue;
    acc *= 1 + r;
    any = true;
  }
  return any ? acc - 1 : null;
}

export function computeMonthYield(input: {
  grossCurrent: string;
  grossPrevious: string | null;
  aportes: string;
  resgates: string;
}): string {
  const cents =
    toCents(input.grossCurrent) -
    toCents(input.grossPrevious ?? "0") -
    toCents(input.aportes) +
    toCents(input.resgates);
  return fromCents(cents);
}

// ---------- PORTFOLIO HISTORY SERIES ----------

/**
 * One competência of the portfolio history series.
 *
 * Monetary fields are ALL null for a month in which no product has a recorded
 * position — a real gap. Gaps are never interpolated nor carried forward, so
 * the chart renders a discontinuity instead of a fabricated flat line.
 */
export interface PortfolioSeriesEntry {
  year: number;
  month: number;
  isBaseMonth: boolean;
  grossTotal: string | null;
  netTotal: string | null;
  effectivePrincipalTotal: string | null;
  monthYieldTotal: string | null;
  monthReturn: number | null;
}

/** Per-product inputs for a single competência of the series. */
export interface SeriesProductMonth {
  /** Null when no position was recorded for this product in this competência. */
  position: { grossValue: string; irProvision: string } | null;
  /** Previous-month gross for the same product; null when there is no prior position. */
  grossPrevious: string | null;
  aportes: string;
  resgates: string;
  effectivePrincipal: string;
}

/**
 * Aggregate one competência of the portfolio series.
 *
 * This is an aggregation layer only — every number comes from the existing
 * derivations (`computeMonthYield`, `computePortfolioMonthReturn`); no new
 * financial formula is introduced here.
 *
 * Mirrors the per-month totals of the summary endpoint exactly:
 *  - effective principal sums over EVERY active product (a product with no
 *    recorded position still carries principal from its events),
 *  - gross / net / yield / return only over products WITH a recorded position.
 *
 * When no product has a position, the entry is a gap (all monetary null).
 * Yields may be negative and are never clamped.
 */
export function aggregateSeriesMonth(
  year: number,
  month: number,
  items: SeriesProductMonth[],
): PortfolioSeriesEntry {
  const isBaseMonth = isInvestmentBaseMonth(year, month);
  const withPosition = items.filter((it) => it.position !== null);
  if (withPosition.length === 0) {
    return {
      year,
      month,
      isBaseMonth,
      grossTotal: null,
      netTotal: null,
      effectivePrincipalTotal: null,
      monthYieldTotal: null,
      monthReturn: null,
    };
  }

  let principalC = 0;
  for (const it of items) principalC += toCents(it.effectivePrincipal);

  let grossC = 0;
  let netC = 0;
  let yieldC = 0;
  const returnInputs: MonthReturnInput[] = [];
  for (const it of withPosition) {
    const pos = it.position!;
    const g = toCents(pos.grossValue);
    grossC += g;
    netC += g - toCents(pos.irProvision);
    const monthYield = computeMonthYield({
      grossCurrent: pos.grossValue,
      grossPrevious: it.grossPrevious,
      aportes: it.aportes,
      resgates: it.resgates,
    });
    yieldC += toCents(monthYield);
    returnInputs.push({ monthYield, grossPrevious: it.grossPrevious, aportes: it.aportes });
  }

  return {
    year,
    month,
    isBaseMonth,
    grossTotal: fromCents(grossC),
    netTotal: fromCents(netC),
    effectivePrincipalTotal: fromCents(principalC),
    monthYieldTotal: isBaseMonth ? null : fromCents(yieldC),
    monthReturn: isBaseMonth ? null : computePortfolioMonthReturn(returnInputs),
  };
}

/**
 * Inclusive chronological list of competências from `from` through `to`.
 * Empty when `from` is after `to`.
 */
export function monthRange(
  from: { year: number; month: number },
  to: { year: number; month: number },
): Array<{ year: number; month: number }> {
  const out: Array<{ year: number; month: number }> = [];
  let y = from.year;
  let m = from.month;
  const end = ymKey(to.year, to.month);
  while (ymKey(y, m) <= end) {
    out.push({ year: y, month: m });
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}
