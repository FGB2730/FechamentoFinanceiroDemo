/**
 * Pure computation logic for the Fluxo de Caixa managerial report.
 *
 * Steps:
 * 1. Find the latest successful import covering (year, month).
 * 2. Load all cashflow_entries with is_current = true for the period.
 * 3. Resolve each source_category → managerial_category via the valid mapping.
 * 4. Roll up amounts through the managerial category hierarchy.
 * 5. Compute operating summary and cash totals.
 */

import { and, desc, eq, inArray } from "drizzle-orm";
import {
  db,
  importsTable,
  cashflowEntriesTable,
  sourceCategoriesTable,
  categoryMappingsTable,
  managerialCategoriesTable,
} from "@workspace/db";
import { selectCashflowMappingForPeriod } from "./cashflowMapping";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SourceBreakdownItem {
  sourceCategoryId: number;
  rawName: string;
  rawPath: string;
  amount: number;
}

export interface CashflowCategoryNode {
  managerialCategoryId: number;
  code: string;
  name: string;
  parentId: number | null;
  kind: string;
  affectsOperatingResult: boolean;
  sortOrder: number;
  /** Own amount + rolled-up children total. */
  amount: number;
  children: CashflowCategoryNode[];
  /** Source categories that are directly mapped to THIS node (not children). */
  sourceBreakdown: SourceBreakdownItem[];
}

export interface CashflowTotals {
  /** Sum of all positive cashflow_entries.amount for the period. */
  entradas: number;
  /** Sum of all negative cashflow_entries.amount (negative number). */
  saidas: number;
  resultado: number;
  /** From import rawPayload.parsed.monthlyTotals.saldoFinalCaixa. */
  saldoFinal: number | null;
}

export interface OperatingSummary {
  receitaOperacional: number;
  receitaFinanceira: number;
  cpv: number;
  margemBruta: number;
  despesasOperacionais: number;
  resultadoOperacional: number;
  nonOperatingMovements: number;
}

export interface UnmappedItem {
  sourceCategoryId: number;
  rawName: string;
  rawPath: string;
  amount: number;
}

export interface ImportInfo {
  id: number;
  filename: string;
  importedAt: string;
}

export interface CashflowReport {
  year: number;
  month: number;
  hasData: boolean;
  importInfo: ImportInfo | null;
  /** Latest confirmed period available (for "no data" hint). */
  latestAvailable: { year: number; month: number } | null;
  totals: CashflowTotals;
  operatingSummary: OperatingSummary;
  categories: CashflowCategoryNode[];
  unmapped: UnmappedItem[];
}

export interface TimeseriesMonth {
  year: number;
  month: number;
  entradas: number;
  saidas: number;
  resultado: number;
  saldoFinal: number | null;
}

export interface CashflowMetricInputEntry {
  sourceCategoryId: number;
  rawName: string;
  rawPath: string;
  amount: string | number;
  managerialCategoryId: number | null;
}

export interface ManagerialCategoryDefinition {
  id: number;
  code: string;
  namePt: string;
  parentId: number | null;
  kind: string;
  affectsOperatingResult: boolean;
  sortOrder: number;
}

export interface CashflowMetrics {
  totals: Pick<CashflowTotals, "entradas" | "saidas" | "resultado">;
  operatingSummary: OperatingSummary;
  categories: CashflowCategoryNode[];
  unmapped: UnmappedItem[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Walk up the tree and return the root category's code. */
function getRootCode(id: number, catMap: Map<number, ManagerialCategoryDefinition>): string {
  let current: number | null = id;
  let rootCode = "";
  while (current != null) {
    const cat = catMap.get(current);
    if (!cat) break;
    rootCode = cat.code;
    current = cat.parentId;
  }
  return rootCode;
}

/**
 * Shared financial aggregation for persisted reports and import previews.
 * Keeping this computation in one place prevents preview deltas from drifting
 * from the figures shown in Fluxo de Caixa after confirmation.
 */
export function computeCashflowMetrics(
  entries: CashflowMetricInputEntry[],
  allCats: ManagerialCategoryDefinition[],
): CashflowMetrics {
  const catMap = new Map<number, ManagerialCategoryDefinition>(allCats.map((c) => [c.id, c]));
  const directAmountCents = new Map<number, number>();
  const directBreakdown = new Map<number, SourceBreakdownItem[]>();
  const unmapped: UnmappedItem[] = [];

  let inflowCents = 0;
  let outflowCents = 0;

  for (const entry of entries) {
    const amountCents = Math.round(Number(entry.amount) * 100);
    const amount = amountCents / 100;
    if (amountCents >= 0) inflowCents += amountCents;
    else outflowCents += amountCents;

    if (entry.managerialCategoryId == null) {
      unmapped.push({
        sourceCategoryId: entry.sourceCategoryId,
        rawName: entry.rawName,
        rawPath: entry.rawPath,
        amount,
      });
      continue;
    }

    directAmountCents.set(
      entry.managerialCategoryId,
      (directAmountCents.get(entry.managerialCategoryId) ?? 0) + amountCents,
    );
    const breakdown = directBreakdown.get(entry.managerialCategoryId) ?? [];
    breakdown.push({
      sourceCategoryId: entry.sourceCategoryId,
      rawName: entry.rawName,
      rawPath: entry.rawPath,
      amount,
    });
    directBreakdown.set(entry.managerialCategoryId, breakdown);
  }

  function buildNode(cat: ManagerialCategoryDefinition): CashflowCategoryNode {
    const children = allCats
      .filter((candidate) => candidate.parentId === cat.id)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((candidate) => buildNode(candidate));
    const ownAmountCents = directAmountCents.get(cat.id) ?? 0;
    const childrenTotalCents = children.reduce(
      (sum, child) => sum + Math.round(child.amount * 100),
      0,
    );
    return {
      managerialCategoryId: cat.id,
      code: cat.code,
      name: cat.namePt,
      parentId: cat.parentId,
      kind: cat.kind,
      affectsOperatingResult: cat.affectsOperatingResult,
      sortOrder: cat.sortOrder,
      amount: (ownAmountCents + childrenTotalCents) / 100,
      children,
      sourceBreakdown: (directBreakdown.get(cat.id) ?? []).sort((a, b) =>
        a.rawName.localeCompare(b.rawName),
      ),
    };
  }

  const roots = allCats
    .filter((cat) => cat.parentId === null)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((cat) => buildNode(cat));

  let operatingRevenueCents = 0;
  let financialRevenueCents = 0;
  let cpvCents = 0;
  let operatingExpensesCents = 0;
  let nonOperatingMovementCents = 0;

  for (const [managerialCategoryId, amountCents] of directAmountCents) {
    const cat = catMap.get(managerialCategoryId);
    if (!cat) continue;
    const rootCode = getRootCode(managerialCategoryId, catMap);

    if (rootCode === "RECEITA") {
      operatingRevenueCents += amountCents;
    } else if (rootCode === "RECEITA_FIN") {
      financialRevenueCents += amountCents;
      nonOperatingMovementCents += amountCents;
    } else if (rootCode === "CPV") {
      cpvCents += amountCents;
    } else if (cat.affectsOperatingResult) {
      operatingExpensesCents += amountCents;
    } else {
      nonOperatingMovementCents += amountCents;
    }
  }

  const grossMarginCents = operatingRevenueCents + cpvCents;
  const operatingResultCents = grossMarginCents + operatingExpensesCents;

  return {
    totals: {
      entradas: inflowCents / 100,
      saidas: outflowCents / 100,
      resultado: (inflowCents + outflowCents) / 100,
    },
    operatingSummary: {
      receitaOperacional: operatingRevenueCents / 100,
      receitaFinanceira: financialRevenueCents / 100,
      cpv: cpvCents / 100,
      margemBruta: grossMarginCents / 100,
      despesasOperacionais: operatingExpensesCents / 100,
      resultadoOperacional: operatingResultCents / 100,
      nonOperatingMovements: nonOperatingMovementCents / 100,
    },
    categories: roots,
    unmapped,
  };
}

/** Latest covered period across all successful imports (for "no data" hint). */
async function findLatestAvailable(): Promise<{ year: number; month: number } | null> {
  const rows = await db
    .select({ coveredPeriods: importsTable.coveredPeriods })
    .from(importsTable)
    .where(eq(importsTable.status, "success"));

  let best: { year: number; month: number } | null = null;
  for (const row of rows) {
    const periods = (row.coveredPeriods as { year: number; month: number }[]) ?? [];
    for (const p of periods) {
      if (!best || p.year * 100 + p.month > best.year * 100 + best.month) {
        best = p;
      }
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Main computation
// ---------------------------------------------------------------------------

export async function computeCashflowReport(year: number, month: number): Promise<CashflowReport> {
  const latestAvailable = await findLatestAvailable();

  // 1. Find the latest successful import that covers (year, month)
  const allImports = await db
    .select({
      id: importsTable.id,
      originalFilename: importsTable.originalFilename,
      importedAt: importsTable.importedAt,
      coveredPeriods: importsTable.coveredPeriods,
      rawPayload: importsTable.rawPayload,
    })
    .from(importsTable)
    .where(eq(importsTable.status, "success"))
    .orderBy(desc(importsTable.importedAt));

  let importInfo: ImportInfo | null = null;
  let saldoFinal: number | null = null;

  for (const imp of allImports) {
    const covered = (imp.coveredPeriods as { year: number; month: number }[]) ?? [];
    if (!covered.some((p) => p.year === year && p.month === month)) continue;
    importInfo = {
      id: imp.id,
      filename: imp.originalFilename,
      importedAt: imp.importedAt.toISOString(),
    };
    const payload = imp.rawPayload as {
      parsed?: {
        monthlyTotals?: Array<{ year: number; month: number; saldoFinalCaixa?: string | null }>;
      };
    } | null;
    const t = (payload?.parsed?.monthlyTotals ?? []).find(
      (x) => x.year === year && x.month === month,
    );
    if (t?.saldoFinalCaixa != null) saldoFinal = parseFloat(t.saldoFinalCaixa);
    break;
  }

  const emptyResult: CashflowReport = {
    year,
    month,
    hasData: false,
    importInfo,
    latestAvailable,
    totals: { entradas: 0, saidas: 0, resultado: 0, saldoFinal },
    operatingSummary: {
      receitaOperacional: 0,
      receitaFinanceira: 0,
      cpv: 0,
      margemBruta: 0,
      despesasOperacionais: 0,
      resultadoOperacional: 0,
      nonOperatingMovements: 0,
    },
    categories: [],
    unmapped: [],
  };

  // 2. Fetch cashflow_entries for the period (is_current = true)
  const entries = await db
    .select({
      sourceCategoryId: cashflowEntriesTable.sourceCategoryId,
      amount: cashflowEntriesTable.amount,
    })
    .from(cashflowEntriesTable)
    .where(
      and(
        eq(cashflowEntriesTable.year, year),
        eq(cashflowEntriesTable.month, month),
        eq(cashflowEntriesTable.isCurrent, true),
      ),
    );

  if (entries.length === 0) return emptyResult;

  const sourceCatIds = [...new Set(entries.map((e) => e.sourceCategoryId))];

  // 3. Fetch source categories for those ids
  const sourceCategories = await db
    .select({
      id: sourceCategoriesTable.id,
      rawName: sourceCategoriesTable.rawName,
      rawPath: sourceCategoriesTable.rawPath,
    })
    .from(sourceCategoriesTable)
    .where(inArray(sourceCategoriesTable.id, sourceCatIds));

  const sourceCatMap = new Map(sourceCategories.map((sc) => [sc.id, sc]));

  // 4. Load all category_mappings and resolve best valid mapping per source cat
  const allMappings = await db
    .select({
      sourceCategoryId: categoryMappingsTable.sourceCategoryId,
      managerialCategoryId: categoryMappingsTable.managerialCategoryId,
      validFromYear: categoryMappingsTable.validFromYear,
      validFromMonth: categoryMappingsTable.validFromMonth,
      validToYear: categoryMappingsTable.validToYear,
      validToMonth: categoryMappingsTable.validToMonth,
      mappedAt: categoryMappingsTable.mappedAt,
      id: categoryMappingsTable.id,
    })
    .from(categoryMappingsTable);

  // Group by sourceCategoryId
  const mappingsBySrc = new Map<number, typeof allMappings>();
  for (const m of allMappings) {
    const arr = mappingsBySrc.get(m.sourceCategoryId) ?? [];
    arr.push(m);
    mappingsBySrc.set(m.sourceCategoryId, arr);
  }

  // Best = most-recent validFrom that is still valid
  const bestMapping = new Map<number, number>(); // sourceCatId → managerialCatId
  for (const srcId of sourceCatIds) {
    const managerialCategoryId = selectCashflowMappingForPeriod(
      mappingsBySrc.get(srcId) ?? [],
      year,
      month,
    )?.managerialCategoryId;
    if (managerialCategoryId != null) bestMapping.set(srcId, managerialCategoryId);
  }

  // 5. Fetch all managerial categories
  const allCats = await db
    .select()
    .from(managerialCategoriesTable)
    .orderBy(managerialCategoriesTable.sortOrder);

  const metrics = computeCashflowMetrics(
    entries.map((entry) => {
      const source = sourceCatMap.get(entry.sourceCategoryId);
      return {
        sourceCategoryId: entry.sourceCategoryId,
        rawName: source?.rawName ?? `#${entry.sourceCategoryId}`,
        rawPath: source?.rawPath ?? "",
        amount: entry.amount,
        managerialCategoryId: bestMapping.get(entry.sourceCategoryId) ?? null,
      };
    }),
    allCats,
  );

  return {
    year,
    month,
    hasData: true,
    importInfo,
    latestAvailable,
    totals: { ...metrics.totals, saldoFinal },
    operatingSummary: metrics.operatingSummary,
    categories: metrics.categories,
    unmapped: metrics.unmapped,
  };
}

// ---------------------------------------------------------------------------
// Timeseries endpoint
// ---------------------------------------------------------------------------

export async function computeCashflowTimeseries(
  year: number,
  allowedMonths?: ReadonlySet<number>,
): Promise<TimeseriesMonth[]> {
  const allImports = await db
    .select({
      coveredPeriods: importsTable.coveredPeriods,
      rawPayload: importsTable.rawPayload,
      importedAt: importsTable.importedAt,
    })
    .from(importsTable)
    .where(eq(importsTable.status, "success"))
    .orderBy(desc(importsTable.importedAt));

  const availableMonths = new Set<number>();
  const saldoByMonth = new Map<number, number>();

  for (const imp of allImports) {
    const covered = (imp.coveredPeriods as { year: number; month: number }[]) ?? [];
    const payload = imp.rawPayload as {
      parsed?: {
        monthlyTotals?: Array<{ year: number; month: number; saldoFinalCaixa?: string | null }>;
      };
    } | null;
    const totalsArr = payload?.parsed?.monthlyTotals ?? [];

    for (const p of covered) {
      if (
        p.year !== year ||
        availableMonths.has(p.month) ||
        (allowedMonths && !allowedMonths.has(p.month))
      ) {
        continue;
      }
      availableMonths.add(p.month);
      const t = totalsArr.find((x) => x.year === year && x.month === p.month);
      if (t?.saldoFinalCaixa != null) saldoByMonth.set(p.month, parseFloat(t.saldoFinalCaixa));
    }
  }

  const months = [...availableMonths].sort((a, b) => a - b);
  const result: TimeseriesMonth[] = [];

  for (const month of months) {
    const entries = await db
      .select({ amount: cashflowEntriesTable.amount })
      .from(cashflowEntriesTable)
      .where(
        and(
          eq(cashflowEntriesTable.year, year),
          eq(cashflowEntriesTable.month, month),
          eq(cashflowEntriesTable.isCurrent, true),
        ),
      );

    let entradas = 0;
    let saidas = 0;
    for (const e of entries) {
      const a = Number(e.amount);
      if (a >= 0) entradas += a;
      else saidas += a;
    }
    result.push({ year, month, entradas, saidas, resultado: entradas + saidas, saldoFinal: saldoByMonth.get(month) ?? null });
  }

  return result;
}
