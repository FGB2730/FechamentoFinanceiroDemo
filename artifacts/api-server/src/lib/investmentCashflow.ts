import { and, desc, eq } from "drizzle-orm";
import {
  db,
  cashflowEntriesTable,
  categoryMappingsTable,
  managerialCategoriesTable,
  sourceCategoriesTable,
  importsTable,
} from "@workspace/db";
import type { CrossCheckUnknownLine } from "../domain/investmentCrossCheck";

/**
 * READ-ONLY accessor for the investment cash observed in the already-parsed
 * Conta Azul cashflow matrix, for a single month. Nothing here mutates or
 * re-parses import data.
 *
 * Double-counting guard: the cashflow parser stores ONLY leaf categories in
 * `cashflow_entries` — the generic totalizer rows (e.g. "Aplicações
 * Financeiras") are discarded at import time and their bank-named detail lines
 * are what actually gets persisted. In months that have no detail lines, the
 * generic line is itself the leaf. Either way, summing the stored entries mapped
 * to the investment-movement direction categories counts each cash amount
 * exactly once. We deliberately rely on that existing totals-vs-children
 * structure instead of regex-matching investment-looking labels.
 */

const APORTE_CODE = "MOV_INV_APL"; // aplicação = aporte (cash out, negative in CSV)
const RESGATE_CODE = "MOV_INV_RES"; // resgate (cash in, positive in CSV)
const INVESTMENT_KIND = "investment_movement";

export interface InvestmentCashflowMonth {
  /** Whether a successful cashflow import covers this period. */
  hasCashflow: boolean;
  /** Positive magnitude of aportes observed in the CSV, 2-decimal string. */
  csvAporte: string;
  /** Positive magnitude of resgates (líquido) observed in the CSV, 2-decimal string. */
  csvResgate: string;
  /** Investment-movement lines that are neither aporte nor resgate. */
  unknownLines: CrossCheckUnknownLine[];
}

function isMappingValidFor(
  m: {
    validFromYear: number;
    validFromMonth: number;
    validToYear: number | null;
    validToMonth: number | null;
  },
  year: number,
  month: number,
): boolean {
  const key = year * 100 + month;
  const from = m.validFromYear * 100 + m.validFromMonth;
  if (from > key) return false;
  if (m.validToYear != null && m.validToMonth != null) {
    const to = m.validToYear * 100 + m.validToMonth;
    if (to < key) return false;
  }
  return true;
}

async function hasSuccessfulImportForPeriod(year: number, month: number): Promise<boolean> {
  const candidates = await db
    .select({ coveredPeriods: importsTable.coveredPeriods })
    .from(importsTable)
    .where(and(eq(importsTable.status, "success"), eq(importsTable.kind, "cashflow_csv")))
    .orderBy(desc(importsTable.importedAt));
  for (const c of candidates) {
    const covered = (c.coveredPeriods as { year: number; month: number }[]) ?? [];
    if (covered.some((p) => p.year === year && p.month === month)) return true;
  }
  return false;
}

export async function loadInvestmentCashflowForMonth(
  year: number,
  month: number,
): Promise<InvestmentCashflowMonth> {
  const hasCashflow = await hasSuccessfulImportForPeriod(year, month);

  // Current entries for the period, joined to their source category label.
  const entries = await db
    .select({
      sourceCategoryId: cashflowEntriesTable.sourceCategoryId,
      amount: cashflowEntriesTable.amount,
      rawName: sourceCategoriesTable.rawName,
    })
    .from(cashflowEntriesTable)
    .innerJoin(
      sourceCategoriesTable,
      eq(sourceCategoriesTable.id, cashflowEntriesTable.sourceCategoryId),
    )
    .where(
      and(
        eq(cashflowEntriesTable.year, year),
        eq(cashflowEntriesTable.month, month),
        eq(cashflowEntriesTable.isCurrent, true),
      ),
    );

  if (entries.length === 0) {
    return { hasCashflow, csvAporte: "0.00", csvResgate: "0.00", unknownLines: [] };
  }

  // Resolve the best valid mapping (most recent validFrom that still covers ym)
  // for each source category present in the period.
  const srcIds = [...new Set(entries.map((e) => e.sourceCategoryId))];
  const mappings = await db
    .select({
      sourceCategoryId: categoryMappingsTable.sourceCategoryId,
      managerialCategoryId: categoryMappingsTable.managerialCategoryId,
      validFromYear: categoryMappingsTable.validFromYear,
      validFromMonth: categoryMappingsTable.validFromMonth,
      validToYear: categoryMappingsTable.validToYear,
      validToMonth: categoryMappingsTable.validToMonth,
    })
    .from(categoryMappingsTable);

  const bySrc = new Map<number, typeof mappings>();
  for (const m of mappings) {
    const arr = bySrc.get(m.sourceCategoryId) ?? [];
    arr.push(m);
    bySrc.set(m.sourceCategoryId, arr);
  }
  const bestMapping = new Map<number, number>();
  for (const id of srcIds) {
    const valid = (bySrc.get(id) ?? [])
      .filter((m) => isMappingValidFor(m, year, month))
      .sort(
        (a, b) =>
          b.validFromYear * 100 + b.validFromMonth - (a.validFromYear * 100 + a.validFromMonth),
      );
    if (valid.length > 0) bestMapping.set(id, valid[0]!.managerialCategoryId);
  }

  const cats = await db
    .select({
      id: managerialCategoriesTable.id,
      code: managerialCategoriesTable.code,
      kind: managerialCategoriesTable.kind,
    })
    .from(managerialCategoriesTable);
  const catById = new Map(cats.map((c) => [c.id, c]));

  let aporteCents = 0;
  let resgateCents = 0;
  const unknownLines: CrossCheckUnknownLine[] = [];

  for (const e of entries) {
    const manCatId = bestMapping.get(e.sourceCategoryId);
    if (manCatId == null) continue; // unmapped: not an investment line by definition
    const cat = catById.get(manCatId);
    if (!cat) continue;
    const cents = Math.round(Number(e.amount) * 100);
    if (cat.code === APORTE_CODE) {
      aporteCents += Math.abs(cents);
    } else if (cat.code === RESGATE_CODE) {
      resgateCents += Math.abs(cents);
    } else if (cat.kind === INVESTMENT_KIND) {
      // Investment movement but not a recognized direction (e.g. mapped to the
      // parent MOV_INV or a new subcategory). Never counted; always surfaced.
      unknownLines.push({ label: e.rawName, amount: (cents / 100).toFixed(2) });
    }
    // Non-investment categories are ignored.
  }

  return {
    hasCashflow,
    csvAporte: (aporteCents / 100).toFixed(2),
    csvResgate: (resgateCents / 100).toFixed(2),
    unknownLines,
  };
}
