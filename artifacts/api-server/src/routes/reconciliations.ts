import { Router, type IRouter } from "express";
import { db, reconciliationsTable } from "@workspace/db";
import { requireAdmin } from "../middlewares/auth";
import { audit } from "../lib/audit";
import { computeReconciliation } from "../lib/closingChecks";
import { GetReconciliationParams, GetReconciliationResponse } from "@workspace/api-zod";

const router: IRouter = Router();

/**
 * GET /reconciliations/:year/:month
 * Auth-only. Computes (does not persist) the reconciliation view for a
 * period. Persists the snapshot only when the result is in "ready" state
 * so we keep an audit trail of the computed numbers without polluting the
 * table with placeholder rows for incomplete months.
 */
router.get("/reconciliations/:year/:month", requireAdmin, async (req, res): Promise<void> => {
  const ym = GetReconciliationParams.safeParse(req.params);
  if (!ym.success) {
    res.status(400).json({ error: "Período inválido" });
    return;
  }
  const view = await computeReconciliation(ym.data.year, ym.data.month);

  if (view.state === "ready" && view.cashflowClosingBalance != null && view.manualCashTotal != null && view.difference != null && view.status) {
    await db
      .insert(reconciliationsTable)
      .values({
        year: ym.data.year,
        month: ym.data.month,
        cashflowClosingBalance: view.cashflowClosingBalance,
        manualTotalBalance: view.manualCashTotal,
        difference: view.difference,
        status: view.status,
      })
      .onConflictDoUpdate({
        target: [reconciliationsTable.year, reconciliationsTable.month],
        set: {
          cashflowClosingBalance: view.cashflowClosingBalance,
          manualTotalBalance: view.manualCashTotal,
          difference: view.difference,
          status: view.status,
          computedAt: new Date(),
        },
      });
    await audit({
      userId: req.currentUser?.id,
      action: "snapshot",
      entity: "reconciliation",
      entityId: `${ym.data.year}-${String(ym.data.month).padStart(2, "0")}`,
      payload: {
        cashflowClosingBalance: view.cashflowClosingBalance,
        manualCashTotal: view.manualCashTotal,
        difference: view.difference,
        status: view.status,
      },
    });
  }
  res.json(GetReconciliationResponse.parse(view));
});

export default router;
