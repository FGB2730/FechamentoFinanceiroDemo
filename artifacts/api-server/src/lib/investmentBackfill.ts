import { db as defaultDb, investmentProductsTable, investmentEventsTable } from "@workspace/db";

/**
 * Backfill: give every existing product an "opening aporte" event equal to its
 * current principal_amount at its activeFrom competência, so that the derived
 * effective principal reproduces exactly today's value with no visible change
 * to already-recorded months. Idempotent: a product that already has any event
 * is skipped.
 */

export interface ProductForBackfill {
  id: number;
  principalAmount: string | null;
  activeFromYear: number;
  activeFromMonth: number;
  eventCount: number;
}

export interface PlannedOpeningEvent {
  investmentProductId: number;
  year: number;
  month: number;
  kind: "aporte";
  amount: string;
}

/** Pure planner — decides which products need an opening aporte event. */
export function planOpeningEvents(products: ProductForBackfill[]): PlannedOpeningEvent[] {
  const out: PlannedOpeningEvent[] = [];
  for (const p of products) {
    if (p.eventCount > 0) continue; // already has events — idempotent skip
    if (p.principalAmount == null) continue;
    if (Math.round(Number(p.principalAmount) * 100) === 0) continue;
    out.push({
      investmentProductId: p.id,
      year: p.activeFromYear,
      month: p.activeFromMonth,
      kind: "aporte",
      amount: Number(p.principalAmount).toFixed(2),
    });
  }
  return out;
}

/** Runs the backfill against the database. Idempotent. Returns rows created. */
export async function backfillOpeningEvents(database = defaultDb): Promise<number> {
  const products = await database
    .select({
      id: investmentProductsTable.id,
      principalAmount: investmentProductsTable.principalAmount,
      activeFromYear: investmentProductsTable.activeFromYear,
      activeFromMonth: investmentProductsTable.activeFromMonth,
    })
    .from(investmentProductsTable);

  const existing = await database
    .select({ investmentProductId: investmentEventsTable.investmentProductId })
    .from(investmentEventsTable);
  const counts = new Map<number, number>();
  for (const e of existing) {
    counts.set(e.investmentProductId, (counts.get(e.investmentProductId) ?? 0) + 1);
  }

  const planned = planOpeningEvents(
    products.map((p) => ({ ...p, eventCount: counts.get(p.id) ?? 0 })),
  );
  if (planned.length === 0) return 0;
  await database.insert(investmentEventsTable).values(planned);
  return planned.length;
}
