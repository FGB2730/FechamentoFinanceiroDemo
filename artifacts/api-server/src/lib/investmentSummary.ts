import { asc, eq, inArray } from "drizzle-orm";
import {
  db,
  investmentBanksTable,
  investmentProductsTable,
  investmentPositionsTable,
  investmentEventsTable,
} from "@workspace/db";
import { isActiveOn } from "./audit";
import {
  computeEffectivePrincipal,
  isInvestmentBaseMonth,
  sumEventsInMonth,
  computeMonthYield,
  computeMonthReturn,
  computePortfolioMonthReturn,
  computeYtdReturn,
  aggregateSeriesMonth,
  monthRange,
  toCents,
  fromCents,
  type InvestmentEventLike,
  type MonthReturnInput,
  type PortfolioSeriesEntry,
  type SeriesProductMonth,
} from "../domain/investments";

/**
 * Executive portfolio summary for a competência.
 *
 * This is the SINGLE source of the investment summary numbers. Both the
 * admin-only `GET /investments/summary/:year/:month` and the viewer-facing,
 * published-only `GET /dashboard/:year/:month/investments` call it, so the two
 * surfaces can never drift apart. The published-status gate lives in the
 * dashboard route, NOT here: this function is status-agnostic and simply
 * reports what the data says for the requested period.
 *
 * Read-only — it never writes, and it must stay that way.
 */
export async function buildInvestmentSummary(year: number, month: number) {
  const ym = { year, month };
  const isBaseMonth = isInvestmentBaseMonth(year, month);

  // Active products for the requested competência (mirrors the reconciliation
  // "missing investment products" identification via isActiveOn).
  const products = await db
    .select({
      id: investmentProductsTable.id,
      bankId: investmentProductsTable.bankId,
      bankName: investmentBanksTable.name,
      name: investmentProductsTable.name,
      startDate: investmentProductsTable.startDate,
      activeFromYear: investmentProductsTable.activeFromYear,
      activeFromMonth: investmentProductsTable.activeFromMonth,
      activeToYear: investmentProductsTable.activeToYear,
      activeToMonth: investmentProductsTable.activeToMonth,
    })
    .from(investmentProductsTable)
    .innerJoin(investmentBanksTable, eq(investmentBanksTable.id, investmentProductsTable.bankId))
    .orderBy(asc(investmentBanksTable.name), asc(investmentProductsTable.name));
  const active = products.filter((p) => isActiveOn(p, ym.year, ym.month));
  // The history series walks from the first competência with any recorded
  // position — which can predate the requested year — so positions and
  // events are loaded for EVERY product, not only those active in the
  // requested year. This is a superset of what the YTD loop and the
  // per-product rows read, so their results are unchanged: both filter by
  // `isActiveOn` before touching the indexed data.
  const activeIds = products.map((p) => p.id);

  // Events for every product (all history — needed for effective principal).
  const eventRows = activeIds.length
    ? await db
        .select({
          investmentProductId: investmentEventsTable.investmentProductId,
          year: investmentEventsTable.year,
          month: investmentEventsTable.month,
          kind: investmentEventsTable.kind,
          amount: investmentEventsTable.amount,
        })
        .from(investmentEventsTable)
        .where(inArray(investmentEventsTable.investmentProductId, activeIds))
    : [];
  const eventsByProduct = new Map<number, InvestmentEventLike[]>();
  for (const e of eventRows) {
    const list = eventsByProduct.get(e.investmentProductId) ?? [];
    list.push({ year: e.year, month: e.month, kind: e.kind, amount: e.amount });
    eventsByProduct.set(e.investmentProductId, list);
  }

  // Full position history for all relevant products is loaded intentionally —
  // there is no year/month predicate, only a product-ID filter.  The posByYm
  // map (keyed by year*100+month) indexes every row by competência, so the
  // YTD loop can retrieve any month's gross and the previous month's baseline
  // without a second query.  This is a deliberate trade-off: one broad read
  // now rather than N per-month reads.  Revisit if the table grows large.
  const positionRows = activeIds.length
    ? await db
        .select({
          investmentProductId: investmentPositionsTable.investmentProductId,
          year: investmentPositionsTable.year,
          month: investmentPositionsTable.month,
          grossValue: investmentPositionsTable.grossValue,
          irProvision: investmentPositionsTable.irProvision,
        })
        .from(investmentPositionsTable)
        .where(inArray(investmentPositionsTable.investmentProductId, activeIds))
    : [];
  // posByYm.get(ymKey) => Map(productId -> {gross, ir})
  const posByYm = new Map<number, Map<number, { grossValue: string; irProvision: string }>>();
  for (const p of positionRows) {
    const key = p.year * 100 + p.month;
    const inner = posByYm.get(key) ?? new Map();
    inner.set(p.investmentProductId, { grossValue: p.grossValue, irProvision: p.irProvision });
    posByYm.set(key, inner);
  }
  const prevOf = (y: number, m: number) => (m === 1 ? (y - 1) * 100 + 12 : y * 100 + (m - 1));

  // Portfolio monthly returns for January..requested month (for YTD compounding).
  const monthlyReturns: Array<number | null> = [];
  for (let m = 1; m <= ym.month; m++) {
    const cur = posByYm.get(ym.year * 100 + m) ?? new Map();
    const prev = posByYm.get(prevOf(ym.year, m)) ?? new Map();
    const items: MonthReturnInput[] = [];
    for (const p of products.filter((pr) => isActiveOn(pr, ym.year, m))) {
      const pos = cur.get(p.id);
      if (!pos) continue; // no position recorded → yield undefined, contributes nothing
      const evs = eventsByProduct.get(p.id) ?? [];
      const aportes = sumEventsInMonth(evs, ym.year, m, "aporte");
      const monthYield = computeMonthYield({
        grossCurrent: pos.grossValue,
        grossPrevious: prev.get(p.id)?.grossValue ?? null,
        aportes,
        resgates: sumEventsInMonth(evs, ym.year, m, "resgate"),
      });
      items.push({
        monthYield,
        grossPrevious: prev.get(p.id)?.grossValue ?? null,
        aportes,
      });
    }
    monthlyReturns.push(computePortfolioMonthReturn(items));
  }
  const monthReturn = monthlyReturns[ym.month - 1] ?? null;
  const ytdReturn = computeYtdReturn(monthlyReturns);

  // Per-product rows for the requested month.
  const curPositions = posByYm.get(ym.year * 100 + ym.month) ?? new Map<number, { grossValue: string; irProvision: string }>();
  const prevPositions = posByYm.get(prevOf(ym.year, ym.month)) ?? new Map<number, { grossValue: string; irProvision: string }>();

  let grossTotalC = 0;
  let irTotalC = 0;
  let netTotalC = 0;
  let principalTotalC = 0;
  let yieldTotalC = 0;
  let aportesTotalC = 0;
  let resgatesTotalC = 0;
  const bankNetC = new Map<number, { bankName: string; cents: number }>();

  const byProduct = active.map((p) => {
    const evs = eventsByProduct.get(p.id) ?? [];
    const effectivePrincipal = computeEffectivePrincipal(evs, ym.year, ym.month);
    principalTotalC += toCents(effectivePrincipal);
    aportesTotalC += toCents(sumEventsInMonth(evs, ym.year, ym.month, "aporte"));
    resgatesTotalC += toCents(sumEventsInMonth(evs, ym.year, ym.month, "resgate"));

    const bankEntry = bankNetC.get(p.bankId) ?? { bankName: p.bankName, cents: 0 };
    bankNetC.set(p.bankId, bankEntry);

    const pos = curPositions.get(p.id);
    if (!pos) {
      // Position not recorded yet — surface as pending, never omit.
      return {
        productId: p.id,
        productName: p.name,
        bankName: p.bankName,
        startDate: p.startDate ?? `${p.activeFromYear}-${String(p.activeFromMonth).padStart(2, "0")}-01`,
        effectivePrincipal,
        grossValue: null,
        irProvision: null,
        netValue: null,
        monthYield: null,
        monthReturn: null,
        accumulatedYield: null,
      };
    }

    const grossC = toCents(pos.grossValue);
    const irC = toCents(pos.irProvision);
    const netC = grossC - irC;
    const grossPrevious = prevPositions.get(p.id)?.grossValue ?? null;
    const aportes = sumEventsInMonth(evs, ym.year, ym.month, "aporte");
    const monthYieldStr = computeMonthYield({
      grossCurrent: pos.grossValue,
      grossPrevious,
      aportes,
      resgates: sumEventsInMonth(evs, ym.year, ym.month, "resgate"),
    });
    grossTotalC += grossC;
    irTotalC += irC;
    netTotalC += netC;
    yieldTotalC += toCents(monthYieldStr);
    bankEntry.cents += netC;

    return {
      productId: p.id,
      productName: p.name,
      bankName: p.bankName,
      startDate: p.startDate ?? `${p.activeFromYear}-${String(p.activeFromMonth).padStart(2, "0")}-01`,
      effectivePrincipal,
      grossValue: pos.grossValue as string | null,
      irProvision: pos.irProvision as string | null,
      netValue: fromCents(netC) as string | null,
      monthYield: isBaseMonth ? null : monthYieldStr,
      monthReturn: computeMonthReturn({ monthYield: monthYieldStr, grossPrevious, aportes }),
      accumulatedYield: fromCents(grossC - toCents(effectivePrincipal)) as string | null,
    };
  });

  const byBank = [...bankNetC.entries()].map(([bankId, b]) => ({
    bankId,
    bankName: b.bankName,
    netValue: fromCents(b.cents),
  }));

  // ---- Portfolio history series (additive; read-only) ----
  // Spans the first competência holding any recorded position through the
  // requested month, inclusive and chronological. A competência with no
  // recorded position is emitted with null monetary values (a real gap) so
  // the client draws a discontinuity rather than an interpolated segment.
  // Built entirely from the already-indexed posByYm/eventsByProduct data —
  // no extra per-month queries.
  const requestedKey = ym.year * 100 + ym.month;
  const pastKeys = positionRows
    .map((p) => p.year * 100 + p.month)
    .filter((k) => k <= requestedKey);
  const series: PortfolioSeriesEntry[] = [];
  if (pastKeys.length) {
    const firstKey = Math.min(...pastKeys);
    const from = { year: Math.floor(firstKey / 100), month: firstKey % 100 };
    for (const { year: sy, month: sm } of monthRange(from, { year: ym.year, month: ym.month })) {
      const cur = posByYm.get(sy * 100 + sm) ?? new Map<number, { grossValue: string; irProvision: string }>();
      const prev = posByYm.get(prevOf(sy, sm)) ?? new Map<number, { grossValue: string; irProvision: string }>();
      const items: SeriesProductMonth[] = [];
      for (const p of products) {
        if (!isActiveOn(p, sy, sm)) continue;
        const evs = eventsByProduct.get(p.id) ?? [];
        items.push({
          position: cur.get(p.id) ?? null,
          grossPrevious: prev.get(p.id)?.grossValue ?? null,
          aportes: sumEventsInMonth(evs, sy, sm, "aporte"),
          resgates: sumEventsInMonth(evs, sy, sm, "resgate"),
          effectivePrincipal: computeEffectivePrincipal(evs, sy, sm),
        });
      }
      series.push(aggregateSeriesMonth(sy, sm, items));
    }
  }

  return {
    year: ym.year,
    month: ym.month,
    isBaseMonth,
    grossTotal: fromCents(grossTotalC),
    irTotal: fromCents(irTotalC),
    netTotal: fromCents(netTotalC),
    effectivePrincipalTotal: fromCents(principalTotalC),
    monthYieldTotal: isBaseMonth ? null : fromCents(yieldTotalC),
    aportesTotal: fromCents(aportesTotalC),
    resgatesTotal: fromCents(resgatesTotalC),
    monthReturn,
    ytdReturn,
    byBank,
    byProduct,
    series,
  };
}

export type InvestmentSummary = Awaited<ReturnType<typeof buildInvestmentSummary>>;
