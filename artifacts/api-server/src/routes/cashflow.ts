import { Router, type IRouter } from "express";
import { and, eq } from "drizzle-orm";
import { db, periodsTable } from "@workspace/db";
import {
  GetCashflowReportParams,
  GetCashflowReportResponse,
} from "@workspace/api-zod";
import { requireAuth } from "../middlewares/auth";
import { computeCashflowReport, computeCashflowTimeseries } from "../lib/cashflowReport";
import { loadAvailableFundsValues } from "../lib/dashboardKpis";
import {
  centsToDecimalMoney,
  deriveOperatingAnalysis,
  serializeOperatingAnalysis,
} from "../domain/dashboardKpis";

const router: IRouter = Router();

function parseYear(raw: string): number | null {
  const y = Number(raw);
  if (!Number.isInteger(y) || y < 2000 || y > 2100) return null;
  return y;
}

/**
 * GET /cashflow/:year/timeseries
 * Auth-required (admin + viewer).
 * Returns monthly totals for all confirmed months in the year.
 * Must be registered BEFORE /:year/:month to avoid "timeseries" being
 * captured as the :month param.
 */
router.get("/cashflow/:year/timeseries", requireAuth, async (req, res): Promise<void> => {
  const year = parseYear(req.params["year"] as string);
  if (!year) {
    res.status(400).json({ error: "Ano inválido" });
    return;
  }
  let publishedMonths: Set<number> | undefined;
  if (req.currentUser?.role !== "admin") {
    const rows = await db
      .select({ month: periodsTable.month })
      .from(periodsTable)
      .where(and(eq(periodsTable.year, year), eq(periodsTable.state, "published")));
    publishedMonths = new Set(rows.map((row) => row.month));
    if (publishedMonths.size === 0) {
      res.json([]);
      return;
    }
  }
  const series = await computeCashflowTimeseries(year, publishedMonths);
  res.json(series);
});

/**
 * GET /cashflow/:year/:month
 * Auth-required (admin + viewer).
 * Returns the full managerial cashflow report for a given month.
 */
router.get("/cashflow/:year/:month", requireAuth, async (req, res): Promise<void> => {
  const parsed = GetCashflowReportParams.safeParse(req.params);
  if (
    !parsed.success ||
    !Number.isInteger(parsed.data.year) ||
    !Number.isInteger(parsed.data.month)
  ) {
    res.status(400).json({ error: "Período inválido" });
    return;
  }
  const ym = parsed.data;
  if (req.currentUser?.role !== "admin") {
    const [period] = await db
      .select({ state: periodsTable.state })
      .from(periodsTable)
      .where(and(eq(periodsTable.year, ym.year), eq(periodsTable.month, ym.month)));
    if (period?.state !== "published") {
      res.status(404).json({ error: "Relatório não encontrado" });
      return;
    }
  }
  const [report, availableFunds] = await Promise.all([
    computeCashflowReport(ym.year, ym.month),
    loadAvailableFundsValues(ym),
  ]);
  res.json(
    GetCashflowReportResponse.parse({
      ...report,
      operatingAnalysis: serializeOperatingAnalysis(
        deriveOperatingAnalysis(report),
      ),
      availableFunds: {
        cashInAccounts:
          availableFunds.cashInAccounts == null
            ? null
            : Number(availableFunds.cashInAccounts),
        investmentsNet:
          availableFunds.investmentsNet == null
            ? null
            : Number(availableFunds.investmentsNet),
        total:
          availableFunds.total == null
            ? null
            : Number(centsToDecimalMoney(availableFunds.total)),
      },
    }),
  );
});

export default router;
