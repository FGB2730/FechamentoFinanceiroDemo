import { compareIsoDates } from "./parsers/brDate";
import { sumDecimalStrings } from "./parsers";

export const AGING_BUCKETS = ["vencido", "0_7", "8_30", "30_plus"] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

export const AGING_LABELS: Record<AgingBucket, string> = {
  vencido: "Vencido",
  "0_7": "0–7 dias",
  "8_30": "8–30 dias",
  "30_plus": ">30 dias",
};

/**
 * Returns the aging bucket for a row whose due date is `dueIso`, evaluated
 * against `referenceIso`. Rows with no due date land in `30_plus` so they
 * are visible without distorting the overdue total.
 */
export function bucketFor(
  dueIso: string | null | undefined,
  referenceIso: string,
): AgingBucket {
  if (!dueIso) return "30_plus";
  const cmp = compareIsoDates(dueIso, referenceIso);
  if (cmp < 0) return "vencido";
  // Days difference (UTC, integer)
  const days = daysBetweenIso(referenceIso, dueIso);
  if (days <= 7) return "0_7";
  if (days <= 30) return "8_30";
  return "30_plus";
}

function daysBetweenIso(fromIso: string, toIso: string): number {
  const from = Date.UTC(
    Number(fromIso.slice(0, 4)),
    Number(fromIso.slice(5, 7)) - 1,
    Number(fromIso.slice(8, 10)),
  );
  const to = Date.UTC(
    Number(toIso.slice(0, 4)),
    Number(toIso.slice(5, 7)) - 1,
    Number(toIso.slice(8, 10)),
  );
  return Math.round((to - from) / 86400000);
}

export interface AgingInput {
  dueDate: string | null;
  openAmount: string;
}

export interface AgingSummary {
  byBucket: Record<AgingBucket, { count: number; total: string }>;
  totalOpen: string;
  count: number;
}

export function summarizeAging(rows: AgingInput[], referenceIso: string): AgingSummary {
  const groups: Record<AgingBucket, string[]> = {
    vencido: [],
    "0_7": [],
    "8_30": [],
    "30_plus": [],
  };
  const counts: Record<AgingBucket, number> = {
    vencido: 0,
    "0_7": 0,
    "8_30": 0,
    "30_plus": 0,
  };
  for (const r of rows) {
    const b = bucketFor(r.dueDate, referenceIso);
    groups[b].push(r.openAmount);
    counts[b] += 1;
  }
  const byBucket = {} as AgingSummary["byBucket"];
  for (const b of AGING_BUCKETS) {
    byBucket[b] = { count: counts[b], total: sumDecimalStrings(groups[b]) };
  }
  return {
    byBucket,
    totalOpen: sumDecimalStrings(rows.map((r) => r.openAmount)),
    count: rows.length,
  };
}
