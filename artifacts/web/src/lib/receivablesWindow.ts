/**
 * Pure helpers for the receivables due-window filter.
 * No React, no server calls — all logic is testable in isolation.
 */

export const PAYMENT_METHOD_UNTAGGED = "__nao_informado__";

/** Minimum row shape required by applyWindow / groupBy. */
export interface WindowableRow {
  dueDate?: string | null;
  openAmount: string;
  paymentMethod?: string | null;
  status?: string;
}

/**
 * Apply a due-date window to a list of receivable rows.
 *
 * Semantics (matches spec):
 *  - windowDays = null → "Tudo", return all rows unchanged.
 *  - Otherwise keep rows whose dueDate ∈ [refDate, refDate + windowDays].
 *  - Rows with dueDate < refDate are "vencidos"; included only when includeOverdue=true.
 *  - Rows with null dueDate are treated as vencidos (unknown due = assume overdue).
 */
export function applyWindow<T extends WindowableRow>(
  rows: T[],
  refDate: string,
  windowDays: number | null,
  includeOverdue: boolean,
): T[] {
  if (windowDays === null) return rows;
  const refMs = isoToMs(refDate);
  const maxMs = refMs + windowDays * 86_400_000;
  return rows.filter((r) => {
    if (!r.dueDate) return includeOverdue;
    const dueMs = isoToMs(r.dueDate);
    if (dueMs < refMs) return includeOverdue;
    return dueMs <= maxMs;
  });
}

function isoToMs(iso: string): number {
  return Date.UTC(
    Number(iso.slice(0, 4)),
    Number(iso.slice(5, 7)) - 1,
    Number(iso.slice(8, 10)),
  );
}

/**
 * Group rows by a key function and sum openAmount per group.
 * Returns groups sorted descending by total.
 */
export function groupBy<T extends WindowableRow>(
  rows: T[],
  keyFn: (r: T) => string,
  amountFn: (r: T) => string,
): { key: string; count: number; total: string }[] {
  const acc: Record<string, { count: number; amounts: string[] }> = {};
  for (const r of rows) {
    const k = keyFn(r);
    if (!acc[k]) acc[k] = { count: 0, amounts: [] };
    acc[k].count++;
    acc[k].amounts.push(amountFn(r));
  }
  return Object.entries(acc)
    .map(([key, v]) => ({ key, count: v.count, total: sumAmounts(v.amounts) }))
    .sort((a, b) => Number(b.total) - Number(a.total));
}

/**
 * Sum an array of decimal-string amounts to a 2-dp decimal string.
 * Safe for display of BRL amounts in typical receivables ranges.
 */
export function sumAmounts(amounts: string[]): string {
  return amounts.reduce((acc, v) => acc + Number(v), 0).toFixed(2);
}

/**
 * Sum monetary amounts as integer cents, avoiding floating-point arithmetic
 * while aggregating the filtered receivables set.
 */
export function sumAmountsInCents(amounts: readonly string[]): number {
  return amounts.reduce((total, amount) => total + amountToCents(amount), 0);
}

function amountToCents(amount: string): number {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(amount.trim());
  if (!match) return 0;

  const wholeCents = Number(match[2]) * 100;
  const fractionalCents = Number((match[3] ?? "").padEnd(2, "0"));
  const cents = wholeCents + fractionalCents;
  return match[1] === "-" ? -cents : cents;
}
