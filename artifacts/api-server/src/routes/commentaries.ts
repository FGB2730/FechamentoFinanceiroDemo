import { Router, type IRouter } from "express";
import { and, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db, monthlyCommentariesTable, periodsTable } from "@workspace/db";
import {
  GetMonthlyCommentaryParams,
  GetMonthlyCommentaryResponse,
  GetPublishedCommentaryParams,
  GetPublishedCommentaryResponse,
  PublishMonthlyCommentaryParams,
  PublishMonthlyCommentaryResponse,
  SaveMonthlyCommentaryDraftBody,
  SaveMonthlyCommentaryDraftParams,
  SaveMonthlyCommentaryDraftResponse,
} from "@workspace/api-zod";
import { requireAdmin, requireAuth } from "../middlewares/auth";

const router: IRouter = Router();
const publishBodySchema = z.object({}).strict();

function hasIntegerPeriod(params: { year: number; month: number }): boolean {
  return Number.isInteger(params.year) && Number.isInteger(params.month);
}

// Permission model for monthly commentaries (intentional, do not weaken):
//   - DRAFT and EDITED bodies are operational/internal — admin only.
//   - PUBLISHED body is the executive insight surface — readable by any
//     authenticated user (admin and viewer) for display in the Dashboard.
//   - All write/publish endpoints (POST/PUT/PATCH/DELETE/publish) MUST be
//     admin-only and mounted here under requireAdmin.

/**
 * GET /commentaries/:year/:month/published
 * Authenticated (admin or viewer).
 * Returns the published commentary body for the period, or 404 if none has
 * been published yet. Never exposes draft or edited content.
 */
router.get(
  "/commentaries/:year/:month/published",
  requireAuth,
  async (req, res): Promise<void> => {
    const params = GetPublishedCommentaryParams.safeParse(req.params);
    if (!params.success || !hasIntegerPeriod(params.data)) {
      res.status(400).json({ error: "Período inválido" });
      return;
    }
    const { year, month } = params.data;

    const [period] = await db
      .select({ state: periodsTable.state })
      .from(periodsTable)
      .where(and(eq(periodsTable.year, year), eq(periodsTable.month, month)));
    if (period?.state !== "published") {
      res.status(404).json({ error: "Resumo analítico ainda não publicado para este período." });
      return;
    }

    const [row] = await db
      .select({
        year: monthlyCommentariesTable.year,
        month: monthlyCommentariesTable.month,
        publishedCommentary: monthlyCommentariesTable.publishedCommentary,
        publishedAt: monthlyCommentariesTable.publishedAt,
      })
      .from(monthlyCommentariesTable)
      .where(
        and(
          eq(monthlyCommentariesTable.year, year),
          eq(monthlyCommentariesTable.month, month),
        ),
      );

    // A saved revision changes the internal status back to "edited", but the
    // last published snapshot remains viewer-visible until the next publish.
    if (!row?.publishedCommentary) {
      res.status(404).json({ error: "Resumo analítico ainda não publicado para este período." });
      return;
    }

    res.json(GetPublishedCommentaryResponse.parse(row));
  },
);

/**
 * GET /commentaries/:year/:month
 * ADMIN ONLY.
 * Returns the full record including draft and edited bodies — used by the
 * commentary editor. Viewers must never see this.
 */
router.get(
  "/commentaries/:year/:month",
  requireAdmin,
  async (req, res): Promise<void> => {
    const params = GetMonthlyCommentaryParams.safeParse(req.params);
    if (!params.success || !hasIntegerPeriod(params.data)) {
      res.status(400).json({ error: "Período inválido" });
      return;
    }
    const { year, month } = params.data;

    const [row] = await db
      .select()
      .from(monthlyCommentariesTable)
      .where(
        and(
          eq(monthlyCommentariesTable.year, year),
          eq(monthlyCommentariesTable.month, month),
        ),
      );

    if (!row) {
      res.status(404).json({ error: "Comentário não encontrado para este período." });
      return;
    }

    res.json(GetMonthlyCommentaryResponse.parse(row));
  },
);

/**
 * PUT /commentaries/:year/:month
 * ADMIN ONLY.
 *
 * Saves one operator-managed body in editedCommentary. Saving after a publish
 * preserves the published snapshot but marks the working version as edited,
 * so the closing gate requires an explicit republish.
 */
router.put(
  "/commentaries/:year/:month",
  requireAdmin,
  async (req, res): Promise<void> => {
    const params = SaveMonthlyCommentaryDraftParams.safeParse(req.params);
    if (!params.success || !hasIntegerPeriod(params.data)) {
      res.status(400).json({ error: "Período inválido" });
      return;
    }
    const body = SaveMonthlyCommentaryDraftBody.strict().safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: "Corpo da requisição inválido" });
      return;
    }
    const { year, month } = params.data;
    const editedCommentary = body.data.body.trim();
    const editedBy = req.currentUser!.id;

    const [row] = await db
      .insert(monthlyCommentariesTable)
      .values({
        year,
        month,
        editedCommentary,
        editedBy,
        status: "edited",
      })
      .onConflictDoUpdate({
        target: [monthlyCommentariesTable.year, monthlyCommentariesTable.month],
        set: {
          editedCommentary,
          editedBy,
          status: "edited",
          updatedAt: new Date(),
        },
      })
      .returning();

    res.json(SaveMonthlyCommentaryDraftResponse.parse(row));
  },
);

/**
 * POST /commentaries/:year/:month/publish
 * ADMIN ONLY.
 *
 * Copies the current edited body to the viewer snapshot in one conditional
 * update. The status predicate is the transition lock: concurrent requests
 * can produce at most one successful publication.
 */
router.post(
  "/commentaries/:year/:month/publish",
  requireAdmin,
  async (req, res): Promise<void> => {
    const params = PublishMonthlyCommentaryParams.safeParse(req.params);
    if (!params.success || !hasIntegerPeriod(params.data)) {
      res.status(400).json({ error: "Período inválido" });
      return;
    }
    const body = publishBodySchema.safeParse(req.body ?? {});
    if (!body.success) {
      res.status(400).json({ error: "Corpo da requisição inválido" });
      return;
    }
    const { year, month } = params.data;

    const publishedAt = new Date();
    const [row] = await db
      .update(monthlyCommentariesTable)
      .set({
        publishedCommentary: sql<string>`btrim(${monthlyCommentariesTable.editedCommentary})`,
        status: "published",
        publishedBy: req.currentUser!.id,
        publishedAt,
        updatedAt: publishedAt,
      })
      .where(
        and(
          eq(monthlyCommentariesTable.year, year),
          eq(monthlyCommentariesTable.month, month),
          ne(monthlyCommentariesTable.status, "published"),
          sql`length(btrim(coalesce(${monthlyCommentariesTable.editedCommentary}, ''))) > 0`,
        ),
      )
      .returning();

    if (row) {
      res.json(PublishMonthlyCommentaryResponse.parse(row));
      return;
    }

    // The conditional update can fail because the row is missing, the body is
    // empty, or another concurrent request already published it. Re-read only
    // to select the correct safe error response.
    const [latest] = await db
      .select({
        status: monthlyCommentariesTable.status,
        editedCommentary: monthlyCommentariesTable.editedCommentary,
      })
      .from(monthlyCommentariesTable)
      .where(
        and(
          eq(monthlyCommentariesTable.year, year),
          eq(monthlyCommentariesTable.month, month),
        ),
      );

    if (!latest) {
      res.status(404).json({ error: "Comentário não encontrado para este período." });
      return;
    }
    if (latest.status === "published") {
      res.status(409).json({ error: "Este resumo já está publicado." });
      return;
    }
    res.status(422).json({ error: "Escreva o resumo antes de publicar." });
  },
);

export default router;
