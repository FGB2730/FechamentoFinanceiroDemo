import { Router, type IRouter } from "express";
import { and, eq, or, sql } from "drizzle-orm";
import {
  auditLogTable,
  db,
  monthlyCommentariesTable,
  periodsTable,
  periodEventsTable,
} from "@workspace/db";
import {
  GetClosingStatusParams,
  GetClosingStatusResponse,
  PublishClosingParams,
  PublishClosingResponse,
  ValidateClosingParams,
  ValidateClosingResponse,
  ReopenClosingParams,
  ReopenClosingBody,
  ReopenClosingResponse,
} from "@workspace/api-zod";
import { requireAdmin } from "../middlewares/auth";
import { computeTechnicalClosingChecks } from "../lib/technicalClosingChecks";

const router: IRouter = Router();

// Admin-only: this exposes draft/unpublished period state. Viewers will get a
// summarized status from a future published-only endpoint instead.
router.get("/closing/:year/:month", requireAdmin, async (req, res): Promise<void> => {
  const params = GetClosingStatusParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Período inválido" });
    return;
  }
  const { year, month } = params.data;

  const [row] = await db
    .select()
    .from(periodsTable)
    .where(and(eq(periodsTable.year, year), eq(periodsTable.month, month)));

  const payload = row
    ? {
        year: row.year,
        month: row.month,
        state: row.state,
        validatedAt: row.validatedAt ?? null,
        publishedAt: row.publishedAt ?? null,
      }
    : { year, month, state: "draft" as const, validatedAt: null, publishedAt: null };

  res.json(GetClosingStatusResponse.parse(payload));
});

/**
 * POST /closing/:year/:month/validate (admin)
 *
 * Runs every technical pre-condition required to move a period from
 * draft → validated. ALL checks are computed first; the response always
 * includes the full check matrix so the UI can render which step failed.
 *
 * Validation does NOT require a published commentary — that gate is moved
 * to a future "publish" action by design. This is purely the technical
 * data-integrity gate.
 */
router.post(
  "/closing/:year/:month/validate",
  requireAdmin,
  async (req, res): Promise<void> => {
    const params = ValidateClosingParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: "Período inválido" });
      return;
    }
    const { year, month } = params.data;

    const userId = req.currentUser?.id ?? null;
    const validatedAt = new Date();
    const result = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(periodsTable)
        .values({ year, month, state: "draft" })
        .onConflictDoNothing()
        .returning({ state: periodsTable.state });
      const [lockedPeriod] = await tx
        .select({ state: periodsTable.state })
        .from(periodsTable)
        .where(and(eq(periodsTable.year, year), eq(periodsTable.month, month)))
        .for("update");

      // Validation is rare. SHARE locks make every certification input a
      // stable snapshot, including predicate ranges where no row exists yet.
      await tx.execute(sql`
        lock table cashflow_entries, imports, cash_accounts, cash_balances,
          investment_products, investment_positions, category_mappings,
          investment_banks, monthly_billings in share mode
      `);

      const currentState = lockedPeriod?.state ?? "draft";
      const { checks, allOk } = await computeTechnicalClosingChecks(year, month, tx);

      if (currentState === "validated" || currentState === "published") {
        return { outcome: "conflict" as const, currentState, checks };
      }
      if (!allOk) {
        return { outcome: "invalid" as const, currentState, checks };
      }

      const fromState = inserted ? null : currentState;
      const [updated] = await tx
        .update(periodsTable)
        .set({ state: "validated", validatedBy: userId, validatedAt })
        .where(
          and(
            eq(periodsTable.year, year),
            eq(periodsTable.month, month),
            or(eq(periodsTable.state, "draft"), eq(periodsTable.state, "reopened")),
          ),
        )
        .returning({ state: periodsTable.state });
      if (!updated) return { outcome: "invalid" as const, currentState, checks };
      await tx.insert(periodEventsTable).values({
        year,
        month,
        fromState,
        toState: "validated",
        byUser: userId,
        reason: "Validação técnica aprovada",
      });
      await tx.insert(auditLogTable).values({
        userId,
        action: "validate",
        entity: "period",
        entityId: `${year}-${String(month).padStart(2, "0")}`,
        payload: { fromState, toState: "validated", checks },
      });
      return { outcome: "validated" as const, currentState, checks };
    });

    if (result.outcome === "conflict") {
      res.status(409).json({
        error:
          result.currentState === "published"
            ? "Este período está publicado. Reabra-o antes de validar novamente."
            : "Este período já está validado.",
        year,
        month,
        state: result.currentState,
        checks: result.checks,
      });
      return;
    }
    if (result.outcome === "invalid") {
      res.status(422).json({
        error: "Não é possível validar este período. Verifique as pendências.",
        year,
        month,
        state: result.currentState,
        checks: result.checks,
      });
      return;
    }
    res.json(
      ValidateClosingResponse.parse({ year, month, state: "validated", checks: result.checks }),
    );
  },
);

router.post(
  "/closing/:year/:month/reopen",
  requireAdmin,
  async (req, res): Promise<void> => {
    const params = ReopenClosingParams.safeParse(req.params);
    const body = ReopenClosingBody.strict().safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({ error: params.success ? "Motivo de reabertura inválido." : "Período inválido" });
      return;
    }
    const { year, month } = params.data;
    const reason = body.data.reason.trim();
    if (reason.length < 5) {
      res.status(400).json({ error: "Motivo de reabertura inválido." });
      return;
    }
    const userId = req.currentUser!.id;
    const transitioned = await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(periodsTable)
        .set({ state: "reopened" })
        .where(
          and(
            eq(periodsTable.year, year),
            eq(periodsTable.month, month),
            eq(periodsTable.state, "published"),
          ),
        )
        .returning();
      if (!updated) return false;
      await tx.insert(periodEventsTable).values({
        year,
        month,
        fromState: "published",
        toState: "reopened",
        byUser: userId,
        reason,
      });
      await tx.insert(auditLogTable).values({
        userId,
        action: "reopen",
        entity: "period",
        entityId: `${year}-${String(month).padStart(2, "0")}`,
        payload: { fromState: "published", toState: "reopened", reason },
      });
      return true;
    });
    if (!transitioned) {
      res.status(409).json({ error: "Somente um período publicado pode ser reaberto." });
      return;
    }
    res.json(ReopenClosingResponse.parse({ year, month, state: "reopened", reason }));
  },
);

/**
 * POST /closing/:year/:month/publish (admin)
 *
 * Promotes validated → published after the executive commentary is published.
 * Reopened periods deliberately require a new technical validation first.
 *
 * Period and commentary are locked in one transaction before the gate is
 * evaluated, so neither state nor commentary status can race the transition.
 */
router.post(
  "/closing/:year/:month/publish",
  requireAdmin,
  async (req, res): Promise<void> => {
    const params = PublishClosingParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: "Período inválido" });
      return;
    }
    const { year, month } = params.data;

    const userId = req.currentUser?.id ?? null;
    const publishedAt = new Date();
    const result = await db.transaction(async (tx) => {
      const [period] = await tx
        .select({ state: periodsTable.state })
        .from(periodsTable)
        .where(and(eq(periodsTable.year, year), eq(periodsTable.month, month)))
        .for("update");

      // Publication certifies the same stable technical snapshot as validate,
      // plus the commentary. This closes the gap where data could change after
      // validation and be published without re-running the financial gates.
      await tx.execute(sql`
        lock table cashflow_entries, imports, cash_accounts, cash_balances,
          investment_products, investment_positions, category_mappings,
          investment_banks, monthly_billings, monthly_commentaries in share mode
      `);
      const [commentary] = await tx
        .select({
          status: monthlyCommentariesTable.status,
          publishedCommentary: monthlyCommentariesTable.publishedCommentary,
        })
        .from(monthlyCommentariesTable)
        .where(
          and(
            eq(monthlyCommentariesTable.year, year),
            eq(monthlyCommentariesTable.month, month),
          ),
        )
        .for("update");

      const commentaryOk =
        commentary?.status === "published" && Boolean(commentary.publishedCommentary);
      const technical = await computeTechnicalClosingChecks(year, month, tx);
      const checks = {
        ...technical.checks,
        commentary: {
          pass: commentaryOk,
          message: commentaryOk
            ? "Comentário analítico do mês publicado."
            : "Publique o comentário analítico do mês antes de publicar o fechamento.",
        },
      };
      const currentState = period?.state ?? "draft";
      if (currentState !== "validated" || !technical.allOk || !commentaryOk) {
        return { outcome: "rejected" as const, currentState, checks };
      }

      const [updated] = await tx
        .update(periodsTable)
        .set({ state: "published", publishedBy: userId, publishedAt })
        .where(
          and(
            eq(periodsTable.year, year),
            eq(periodsTable.month, month),
            eq(periodsTable.state, "validated"),
          ),
        )
        .returning({ state: periodsTable.state });

      if (!updated) return { outcome: "rejected" as const, currentState, checks };

      await tx.insert(periodEventsTable).values({
        year,
        month,
        fromState: "validated",
        toState: "published",
        byUser: userId,
        reason: "Comentário analítico publicado; fechamento publicado",
      });
      await tx.insert(auditLogTable).values({
        userId,
        action: "publish",
        entity: "period",
        entityId: `${year}-${String(month).padStart(2, "0")}`,
        payload: { fromState: "validated", toState: "published", checks },
      });
      return { outcome: "published" as const, currentState, checks };
    });

    if (result.outcome === "rejected") {
      const error =
        result.currentState === "published"
          ? "Este período já está publicado."
          : result.currentState === "draft"
            ? "Valide o período antes de publicar o fechamento."
            : result.currentState === "reopened"
              ? "Revalide o período antes de republicar o fechamento."
              : Object.values(result.checks).find((check) => !check.pass)?.message ??
                "Não é possível publicar este período. Verifique as pendências.";
      res.status(result.currentState === "published" ? 409 : 422).json({
        error,
        year,
        month,
        state: result.currentState,
        checks: result.checks,
      });
      return;
    }

    res.json(
      PublishClosingResponse.parse({
        year,
        month,
        state: "published",
        checks: result.checks,
      }),
    );
  },
);

export default router;
