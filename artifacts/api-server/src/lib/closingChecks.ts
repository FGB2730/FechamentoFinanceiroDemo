import { and, desc, eq, isNull, lte, or, sql } from "drizzle-orm";
import {
  db,
  cashAccountsTable,
  cashBalancesTable,
  investmentBanksTable,
  investmentProductsTable,
  investmentPositionsTable,
  importsTable,
  cashflowEntriesTable,
  categoryMappingsTable,
} from "@workspace/db";
import { isActiveOn } from "./audit";

export type ClosingChecksExecutor = Pick<typeof db, "select" | "selectDistinct">;

export interface ReconciliationView {
  year: number;
  month: number;
  state: "no_cashflow" | "missing_cash_balances" | "ready";
  cashflowImport: { id: number; originalFilename: string; importedAt: string } | null;
  cashflowClosingBalance: string | null;
  manualCashTotal: string | null;
  totalInvestmentsNet: string | null;
  difference: string | null;
  status: "ok" | "warn" | "fail" | null;
  balanceIdentity: BalanceIdentity;
  tolerance: string;
  warnThreshold: string;
  missingCashAccounts: { id: number; name: string }[];
  missingInvestmentProducts: { id: number; name: string; bankName: string }[];
  unmappedCategoryCount: number;
  computedAt: string;
}

export interface BalanceIdentity {
  state: "ok" | "fail" | "not_evaluable";
  openingBalance: string | null;
  currentInflows: string;
  currentOutflows: string;
  closingBalance: string | null;
  residual: string | null;
  tolerance: string;
  message: string;
}

const TOLERANCE = 0.01;
const WARN_THRESHOLD = 100;

/**
 * Find the latest successful import that covers (year, month) and return its
 * saldoFinalCaixa for that month. If none exists or the saldo is null, returns
 * null.
 */
export async function loadCashflowClosingBalance(
  year: number,
  month: number,
  executor: ClosingChecksExecutor = db,
): Promise<{
  importRow: { id: number; originalFilename: string; importedAt: Date } | null;
  closingBalance: string | null;
}> {
  // The covered_periods column is a JSON array; we filter in JS for clarity
  // (volume is small — usually a handful of imports per month).
  const candidates = await executor
    .select({
      id: importsTable.id,
      originalFilename: importsTable.originalFilename,
      importedAt: importsTable.importedAt,
      coveredPeriods: importsTable.coveredPeriods,
      rawPayload: importsTable.rawPayload,
    })
    .from(importsTable)
    .where(and(eq(importsTable.kind, "cashflow_csv"), eq(importsTable.status, "success")))
    .orderBy(desc(importsTable.importedAt), desc(importsTable.id));

  for (const c of candidates) {
    const covered = (c.coveredPeriods as { year: number; month: number }[]) ?? [];
    const hit = covered.some((p) => p.year === year && p.month === month);
    if (!hit) continue;
    const payload = c.rawPayload as
      | { parsed?: { monthlyTotals?: Array<{ year: number; month: number; saldoFinalCaixa?: string | null }> } }
      | null;
    const totals = payload?.parsed?.monthlyTotals ?? [];
    const t = totals.find((x) => x.year === year && x.month === month);
    return {
      importRow: { id: c.id, originalFilename: c.originalFilename, importedAt: c.importedAt },
      closingBalance: t?.saldoFinalCaixa ?? null,
    };
  }
  return { importRow: null, closingBalance: null };
}

export async function computeBalanceIdentity(
  year: number,
  month: number,
  executor: ClosingChecksExecutor = db,
): Promise<BalanceIdentity> {
  const candidates = await executor
    .select({
      id: importsTable.id,
      coveredPeriods: importsTable.coveredPeriods,
      rawPayload: importsTable.rawPayload,
    })
    .from(importsTable)
    .where(and(eq(importsTable.kind, "cashflow_csv"), eq(importsTable.status, "success")))
    .orderBy(desc(importsTable.importedAt), desc(importsTable.id));

  let openingBalance: string | null = null;
  let closingBalance: string | null = null;
  for (const candidate of candidates) {
    if (!candidate.coveredPeriods.some((period) => period.year === year && period.month === month)) {
      continue;
    }
    const payload = candidate.rawPayload as
      | {
          parsed?: {
            monthlyTotals?: Array<{
              year: number;
              month: number;
              saldoInicialCaixa?: string | null;
              saldoFinalCaixa?: string | null;
            }>;
          };
        }
      | null;
    const total = payload?.parsed?.monthlyTotals?.find(
      (item) => item.year === year && item.month === month,
    );
    openingBalance = total?.saldoInicialCaixa ?? null;
    closingBalance = total?.saldoFinalCaixa ?? null;
    break;
  }

  const [sums] = await executor
    .select({
      inflows: sql<string>`coalesce(sum(case when ${cashflowEntriesTable.amount} > 0 then ${cashflowEntriesTable.amount} else 0 end), 0)`,
      outflows: sql<string>`coalesce(sum(case when ${cashflowEntriesTable.amount} < 0 then ${cashflowEntriesTable.amount} else 0 end), 0)`,
    })
    .from(cashflowEntriesTable)
    .where(
      and(
        eq(cashflowEntriesTable.year, year),
        eq(cashflowEntriesTable.month, month),
        eq(cashflowEntriesTable.isCurrent, true),
      ),
    );
  const currentInflows = Number(sums?.inflows ?? 0).toFixed(2);
  const currentOutflows = Number(sums?.outflows ?? 0).toFixed(2);

  if (openingBalance == null || closingBalance == null) {
    return {
      state: "not_evaluable",
      openingBalance,
      currentInflows,
      currentOutflows,
      closingBalance,
      residual: null,
      tolerance: TOLERANCE.toFixed(2),
      message:
        "Identidade de saldo não avaliável: saldo inicial ou saldo final não informado na importação.",
    };
  }

  const toCents = (value: string): number => Math.round(Number(value) * 100);
  const residualCents =
    toCents(openingBalance) +
    toCents(currentInflows) +
    toCents(currentOutflows) -
    toCents(closingBalance);
  const residual = (residualCents / 100).toFixed(2);
  const state = Math.abs(residualCents) <= Math.round(TOLERANCE * 100) ? "ok" : "fail";
  return {
    state,
    openingBalance,
    currentInflows,
    currentOutflows,
    closingBalance,
    residual,
    tolerance: TOLERANCE.toFixed(2),
    message:
      state === "ok"
        ? `Identidade de saldo conferida: residual R$ ${residual} dentro da tolerância de R$ 0,01.`
        : `Identidade de saldo falhou: residual R$ ${residual} excede a tolerância de R$ 0,01.`,
  };
}

/**
 * Count source categories that have CURRENT cashflow_entries in the period
 * but no mapping covering it. Zero means every entry can be classified.
 */
export async function countUnmappedForPeriod(
  year: number,
  month: number,
  executor: ClosingChecksExecutor = db,
): Promise<number> {
  const key = year * 100 + month;
  // Distinct source categories with current entries in the period.
  const used = await executor
    .selectDistinct({ sourceCategoryId: cashflowEntriesTable.sourceCategoryId })
    .from(cashflowEntriesTable)
    .where(
      and(
        eq(cashflowEntriesTable.year, year),
        eq(cashflowEntriesTable.month, month),
        eq(cashflowEntriesTable.isCurrent, true),
      ),
    );
  if (used.length === 0) return 0;
  const usedIds = used.map((u) => u.sourceCategoryId);

  // For each used source category, check whether *any* mapping covers ym.
  const mappings = await executor
    .select({
      sourceCategoryId: categoryMappingsTable.sourceCategoryId,
      validFromYear: categoryMappingsTable.validFromYear,
      validFromMonth: categoryMappingsTable.validFromMonth,
      validToYear: categoryMappingsTable.validToYear,
      validToMonth: categoryMappingsTable.validToMonth,
    })
    .from(categoryMappingsTable)
    .where(
      and(
        // open-ended OR ends after ym
        or(
          isNull(categoryMappingsTable.validToYear),
          sql`${categoryMappingsTable.validToYear} * 100 + ${categoryMappingsTable.validToMonth} >= ${key}`,
        ),
        lte(
          sql`${categoryMappingsTable.validFromYear} * 100 + ${categoryMappingsTable.validFromMonth}`,
          key,
        ),
      ),
    );
  const mappedSet = new Set(mappings.map((m) => m.sourceCategoryId));
  let unmapped = 0;
  for (const id of usedIds) if (!mappedSet.has(id)) unmapped += 1;
  return unmapped;
}

export async function computeReconciliation(
  year: number,
  month: number,
  executor: ClosingChecksExecutor = db,
): Promise<ReconciliationView> {
  const [{ importRow, closingBalance }, balanceIdentity] = await Promise.all([
    loadCashflowClosingBalance(year, month, executor),
    computeBalanceIdentity(year, month, executor),
  ]);

  // Active cash accounts that participate in the cashflow total.
  const allAccounts = await executor.select().from(cashAccountsTable);
  const activeIncluded = allAccounts.filter(
    (a) => a.includedInCashflowTotal && isActiveOn(a, year, month),
  );

  // Balances filled for the period.
  const balances = await executor
    .select({ cashAccountId: cashBalancesTable.cashAccountId, balance: cashBalancesTable.balance })
    .from(cashBalancesTable)
    .where(and(eq(cashBalancesTable.year, year), eq(cashBalancesTable.month, month)));
  const balByAcc = new Map(balances.map((b) => [b.cashAccountId, b.balance]));

  const missingCashAccounts = activeIncluded
    .filter((a) => !balByAcc.has(a.id))
    .map((a) => ({ id: a.id, name: a.name }));

  // Investment positions (informational; required for validation but not for
  // the reconciliation diff itself).
  const products = await executor
    .select({
      id: investmentProductsTable.id,
      name: investmentProductsTable.name,
      bankId: investmentProductsTable.bankId,
      activeFromYear: investmentProductsTable.activeFromYear,
      activeFromMonth: investmentProductsTable.activeFromMonth,
      activeToYear: investmentProductsTable.activeToYear,
      activeToMonth: investmentProductsTable.activeToMonth,
    })
    .from(investmentProductsTable);
  const activeProducts = products.filter((p) => isActiveOn(p, year, month));
  const positions = await executor
    .select({
      investmentProductId: investmentPositionsTable.investmentProductId,
      netValue: investmentPositionsTable.netValue,
    })
    .from(investmentPositionsTable)
    .where(
      and(eq(investmentPositionsTable.year, year), eq(investmentPositionsTable.month, month)),
    );
  const posByProduct = new Map(positions.map((p) => [p.investmentProductId, p.netValue]));

  // Resolve bank names for missing-products list.
  const productBankMap = new Map<number, string>();
  if (activeProducts.length > 0) {
    const bankRows = await executor.select().from(investmentBanksTable);
    for (const b of bankRows) productBankMap.set(b.id, b.name);
  }
  const missingInvestmentProducts = activeProducts
    .filter((p) => !posByProduct.has(p.id))
    .map((p) => ({ id: p.id, name: p.name, bankName: productBankMap.get(p.bankId) ?? "" }));

  // Compute totals only when we have a closing balance to compare against.
  let manualCashTotal: string | null = null;
  let totalInvestmentsNet: string | null = null;
  let difference: string | null = null;
  let status: "ok" | "warn" | "fail" | null = null;
  let state: ReconciliationView["state"] = "ready";

  if (!importRow || closingBalance == null) {
    state = "no_cashflow";
  } else if (missingCashAccounts.length > 0) {
    state = "missing_cash_balances";
  } else {
    const sumCash = activeIncluded.reduce((acc, a) => acc + Number(balByAcc.get(a.id) ?? 0), 0);
    const sumInv = activeProducts.reduce((acc, p) => acc + Number(posByProduct.get(p.id) ?? 0), 0);
    manualCashTotal = sumCash.toFixed(2);
    totalInvestmentsNet = sumInv.toFixed(2);
    const diff = Number(closingBalance) - sumCash;
    difference = diff.toFixed(2);
    const absDiff = Math.abs(diff);
    status = absDiff <= TOLERANCE ? "ok" : absDiff <= WARN_THRESHOLD ? "warn" : "fail";
  }

  const unmappedCategoryCount = await countUnmappedForPeriod(year, month, executor);

  return {
    year,
    month,
    state,
    cashflowImport: importRow
      ? {
          id: importRow.id,
          originalFilename: importRow.originalFilename,
          importedAt: importRow.importedAt.toISOString(),
        }
      : null,
    cashflowClosingBalance: closingBalance,
    manualCashTotal,
    totalInvestmentsNet,
    difference,
    status,
    balanceIdentity,
    tolerance: TOLERANCE.toFixed(2),
    warnThreshold: WARN_THRESHOLD.toFixed(2),
    missingCashAccounts,
    missingInvestmentProducts,
    unmappedCategoryCount,
    computedAt: new Date().toISOString(),
  };
}
