import { Router, type IRouter } from "express";
import { and, asc, eq } from "drizzle-orm";
import { db, periodsTable } from "@workspace/db";
import {
  GetDashboardKpisParams,
  GetDashboardKpisResponse,
} from "@workspace/api-zod";
import { requireAuth } from "../middlewares/auth";
import { buildDashboardKpis } from "../lib/dashboardKpis";
import { buildInvestmentSummary } from "../lib/investmentSummary";
import { ReceivablesSnapshotInconsistentError } from "../lib/receivablesHistory";

const router: IRouter = Router();

function parsePeriodParams(
  raw: { year?: string; month?: string },
): { year: number; month: number } | null {
  const year = Number(raw.year);
  const month = Number(raw.month);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  return { year, month };
}

// Permission model for the viewer-facing dashboard (intentional, do not weaken):
//   - Every route here is requireAuth (admin OR viewer) and strictly read-only.
//   - Financial content is gated on the PERIOD being `published`. The closing
//     lifecycle is draft → validated → published → reopened; `published` is the
//     only state a viewer may ever see. A period that was published and later
//     reopened is NOT published any more and must go dark again.
//   - The gate is decided from the period record's state, never from the
//     presence of data: a published period with no positions is still published
//     (renders a valid empty Visão), and an unpublished period full of data
//     still 404s.
//   - Operational investment data (positions, events, products, banks, the
//     cross-check) stays admin-only under /investments/*. Nothing here may
//     expose it.

/** Mirrors the published-commentary 404 style. */
const NOT_PUBLISHED_MESSAGE = "Investimentos ainda não publicados para este período.";
const KPI_NOT_PUBLISHED_MESSAGE =
  "Indicadores ainda não publicados para este período.";

/**
 * GET /dashboard/published-periods
 * Authenticated (admin or viewer). Read-only.
 * Lists the periods a viewer is allowed to open, oldest first, so the client's
 * month navigation can offer published months only. Deliberately distinct from
 * the admin-only /closing/:year/:month status route, which exposes every state.
 */
router.get("/dashboard/published-periods", requireAuth, async (_req, res): Promise<void> => {
  const rows = await db
    .select({
      year: periodsTable.year,
      month: periodsTable.month,
      publishedAt: periodsTable.publishedAt,
    })
    .from(periodsTable)
    .where(eq(periodsTable.state, "published"))
    .orderBy(asc(periodsTable.year), asc(periodsTable.month));

  res.json({ periods: rows });
});

router.get(
  "/dashboard/:year/:month/kpis",
  requireAuth,
  async (req, res): Promise<void> => {
    const parsed = GetDashboardKpisParams.safeParse(req.params);
    if (
      !parsed.success ||
      !Number.isInteger(parsed.data.year) ||
      !Number.isInteger(parsed.data.month)
    ) {
      res.status(400).json({ error: "Período inválido" });
      return;
    }
    const { year, month } = parsed.data;
    const [period] = await db
      .select({ state: periodsTable.state })
      .from(periodsTable)
      .where(
        and(eq(periodsTable.year, year), eq(periodsTable.month, month)),
      );

    if (!period || period.state !== "published") {
      res.status(404).json({ error: KPI_NOT_PUBLISHED_MESSAGE });
      return;
    }

    try {
      const response = await buildDashboardKpis(year, month);
      GetDashboardKpisResponse.parse(response);
      res.json(response);
    } catch (error) {
      if (error instanceof ReceivablesSnapshotInconsistentError) {
        res.status(409).json({ error: error.message });
        return;
      }
      throw error;
    }
  },
);

/**
 * GET /dashboard/:year/:month/investments
 * Authenticated (admin or viewer). Read-only.
 * Returns the exact same executive summary payload as the admin route — it
 * calls the same aggregator, so the numbers cannot drift — but only for a
 * period in `published` state. Any other state (or a period that was never
 * opened) is indistinguishable from "does not exist" to the caller: 404.
 */
router.get("/dashboard/:year/:month/investments", requireAuth, async (req, res): Promise<void> => {
  const parsed = parsePeriodParams(req.params);
  if (!parsed) {
    res.status(400).json({ error: "Período inválido" });
    return;
  }
  const { year, month } = parsed;

  const [period] = await db
    .select({ state: periodsTable.state })
    .from(periodsTable)
    .where(and(eq(periodsTable.year, year), eq(periodsTable.month, month)));

  // Status gate BEFORE any financial read: a non-published period must not even
  // cause the summary to be computed, let alone returned.
  if (!period || period.state !== "published") {
    res.status(404).json({ error: NOT_PUBLISHED_MESSAGE });
    return;
  }

  res.json(await buildInvestmentSummary(year, month));
});

export default router;
