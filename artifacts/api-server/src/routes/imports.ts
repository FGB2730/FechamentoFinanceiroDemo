import { createHash } from "node:crypto";
import { Router, type IRouter } from "express";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import {
  auditLogTable,
  db,
  importsTable,
  cashflowEntriesTable,
  periodEventsTable,
  periodsTable,
  usersTable,
  sourceCategoriesTable,
} from "@workspace/db";
import {
  ListImportsResponse,
  ListImportsQueryParams,
  PreviewCashflowImportResponse,
  ConfirmCashflowImportBody,
  ConfirmCashflowImportResponse,
} from "@workspace/api-zod";
import { requireAdmin } from "../middlewares/auth";
import { upload } from "../lib/upload";
import { parseContaAzulCashflow, type ParsedCashflow } from "../lib/parsers";
import { classifyParsedCashflow } from "../lib/cashflowImport";
import {
  computeCashflowImportAnalysis,
  determineAuthoritativeRange,
  filterHeaderPaddingWarnings,
} from "../lib/cashflowImportImpact";

const router: IRouter = Router();

router.get("/imports", requireAdmin, async (req, res): Promise<void> => {
  const parsed = ListImportsQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Parâmetros inválidos" });
    return;
  }
  const limit = parsed.data.limit ?? 25;
  const rows = await db
    .select({
      id: importsTable.id,
      kind: importsTable.kind,
      originalFilename: importsTable.originalFilename,
      fileHash: importsTable.fileHash,
      bytes: importsTable.bytes,
      rowCount: importsTable.rowCount,
      importedAt: importsTable.importedAt,
      importedByName: usersTable.name,
      status: importsTable.status,
      coveredPeriods: importsTable.coveredPeriods,
    })
    .from(importsTable)
    .leftJoin(usersTable, eq(usersTable.id, importsTable.importedBy))
    .where(parsed.data.kind ? eq(importsTable.kind, parsed.data.kind) : undefined)
    .orderBy(desc(importsTable.importedAt))
    .limit(limit);
  res.json(ListImportsResponse.parse(rows));
});

router.post(
  "/imports/cashflow/preview",
  requireAdmin,
  upload.single("file"),
  async (req, res): Promise<void> => {
    if (!req.file) {
      res.status(400).json({ error: "Arquivo não enviado" });
      return;
    }
    const file = req.file;
    const fileHash = createHash("sha256").update(file.buffer).digest("hex");

    let parsed: ParsedCashflow;
    try {
      parsed = parseContaAzulCashflow({ buffer: file.buffer, filename: file.originalname });
    } catch (err) {
      req.log.warn({ err }, "cashflow preview: parse failed");
      res
        .status(400)
        .json({ error: (err as Error).message || "Falha ao interpretar o arquivo" });
      return;
    }

    // Idempotency: if there is a successful import with the same hash already,
    // surface it (but still allow the user to upload again — they may want to
    // re-supersede).
    const previousSuccess = await db
      .select({ id: importsTable.id })
      .from(importsTable)
      .where(and(eq(importsTable.fileHash, fileHash), eq(importsTable.status, "success")))
      .orderBy(desc(importsTable.importedAt))
      .limit(1);
    const existingImportId = previousSuccess[0]?.id ?? null;
    const rowCount = parsed.categories.reduce((acc, c) => acc + c.amounts.length, 0);

    // One transaction for source registration, analysis and the import row:
    // any failure (analysis, persistence or response validation) rolls back
    // inserted/touched source categories together with the preview row.
    let response: ReturnType<typeof PreviewCashflowImportResponse.parse>;
    try {
      response = await db.transaction(async (tx) => {
        // Re-use a pending preview for the same hash to avoid churn. Its row is
        // locked BEFORE the data-table locks (same order as confirm/cancel).
        const [reusable] = await tx
          .select({ id: importsTable.id })
          .from(importsTable)
          .where(
            and(
              eq(importsTable.fileHash, fileHash),
              eq(importsTable.kind, "cashflow_csv"),
              eq(importsTable.status, "pending_confirmation"),
            ),
          )
          .orderBy(desc(importsTable.importedAt))
          .limit(1)
          .for("update");

        // Same table order as confirm and cancel. Taken before any write to
        // source_categories or imports so no RowExclusive on imports is held
        // while waiting for cashflow_entries (closing locks cashflow first).
        await tx.execute(sql`
          lock table cashflow_entries, category_mappings, source_categories
            in share row exclusive mode
        `);

        let classification: Awaited<ReturnType<typeof classifyParsedCashflow>>;
        let analysis: Awaited<ReturnType<typeof computeCashflowImportAnalysis>>;
        try {
          determineAuthoritativeRange(parsed);
          classification = await classifyParsedCashflow(parsed, tx);
          analysis = await computeCashflowImportAnalysis(parsed, classification, tx);
        } catch (err) {
          throw new PreviewAnalysisError(err);
        }

        const rawPayload = { parsed, classification: serializeClassification(classification) };
        let importId: number;
        if (reusable) {
          const [refreshed] = await tx
            .update(importsTable)
            .set({
              rawPayload,
              coveredPeriods: analysis.replacementPeriods,
              rowCount,
              importedBy: req.currentUser!.id,
              importedAt: new Date(),
              originalFilename: file.originalname,
              bytes: file.size,
            })
            .where(eq(importsTable.id, reusable.id))
            .returning({ id: importsTable.id });
          importId = refreshed!.id;
        } else {
          const [inserted] = await tx
            .insert(importsTable)
            .values({
              kind: "cashflow_csv",
              originalFilename: file.originalname,
              fileHash,
              bytes: file.size,
              rowCount,
              importedBy: req.currentUser!.id,
              status: "pending_confirmation",
              coveredPeriods: analysis.replacementPeriods,
              rawPayload,
            })
            .returning({ id: importsTable.id });
          importId = inserted!.id;
        }

        return PreviewCashflowImportResponse.parse({
          importId,
          originalFilename: file.originalname,
          fileHash,
          bytes: file.size,
          parsedRowCount: rowCount,
          alreadyImported: existingImportId !== null,
          existingImportId,
          coveredPeriods: analysis.replacementPeriods,
          excludedPeriods: parsed.excludedPeriods,
          authoritativeRange: analysis.authoritativeRange,
          headerPaddingPeriods: analysis.headerPaddingPeriods,
          periodImpacts: analysis.periodImpacts,
          blockedPeriods: analysis.blockedPeriods,
          confirmationBlocked: analysis.confirmationBlocked,
          blockingMessage: analysis.blockingMessage,
          monthlyTotals: parsed.monthlyTotals.map((t) => ({
            year: t.year,
            month: t.month,
            inflow: t.inflow,
            outflow: t.outflow,
            net: t.net,
            saldoFinalCaixa: t.saldoFinalCaixa,
            saldoInicialCaixa: t.saldoInicialCaixa,
            hasMovement: t.hasMovement,
          })),
          categories: {
            new: classification.newCategories,
            mapped: classification.mappedCategories,
            unmapped: classification.unmappedCategories,
          },
          warnings: filterHeaderPaddingWarnings(parsed.warnings, analysis.headerPaddingPeriods),
          errors: [],
        });
      });
    } catch (err) {
      if (err instanceof PreviewAnalysisError) {
        req.log.warn({ err: err.cause }, "cashflow preview: impact analysis failed");
        res.status(400).json({
          error:
            (err.cause as Error)?.message || "Falha ao analisar o impacto da importação",
        });
        return;
      }
      throw err;
    }

    res.json(response);
  },
);

const MISSING_SOURCE_MESSAGE =
  "Uma categoria de origem desta prévia não existe mais no cadastro. Cancele esta prévia e envie o arquivo novamente.";

class PreviewAnalysisError extends Error {
  constructor(cause: unknown) {
    super("cashflow preview analysis failed", { cause });
  }
}

function serializeClassification(c: Awaited<ReturnType<typeof classifyParsedCashflow>>) {
  return {
    knownByKey: [...c.knownByKey.entries()].map(([k, v]) => [k, v]),
    mappedCategories: c.mappedCategories,
    unmappedCategories: c.unmappedCategories,
    newCategories: c.newCategories,
  };
}

/**
 * GET /imports/:id/preview — admin only.
 * Re-build the preview payload for an EXISTING pending import so the admin
 * can resume an interrupted upload. Read-only: re-classifies in memory
 * against current mappings (so newly mapped categories show their coverage)
 * and never creates source categories, touches lastSeenAt or updates the
 * import. Confirm always re-classifies under its own locks.
 */
router.get(
  "/imports/:id/preview",
  requireAdmin,
  async (req, res): Promise<void> => {
    const importId = Number(req.params.id);
    if (!Number.isInteger(importId) || importId <= 0) {
      res.status(400).json({ error: "ID de importação inválido" });
      return;
    }
    const [imp] = await db
      .select()
      .from(importsTable)
      .where(eq(importsTable.id, importId));
    if (!imp) {
      res.status(404).json({ error: "Importação não encontrada" });
      return;
    }
    if (imp.status !== "pending_confirmation") {
      res.status(409).json({
        error:
          "Esta importação não está mais aguardando confirmação. Faça um novo upload se necessário.",
      });
      return;
    }
    const payload = imp.rawPayload as { parsed: ParsedCashflow } | null;
    if (!payload?.parsed) {
      res.status(400).json({ error: "Payload da importação corrompido — faça um novo upload." });
      return;
    }
    const parsedData = payload.parsed;

    // Re-classify so the resumed preview reflects any mappings the admin
    // saved meanwhile. No writes.
    let classification: Awaited<ReturnType<typeof classifyParsedCashflow>>;
    let analysis: Awaited<ReturnType<typeof computeCashflowImportAnalysis>>;
    try {
      determineAuthoritativeRange(parsedData);
      classification = await classifyParsedCashflow(parsedData, db, {
        mutateSourceCategories: false,
      });
      if (classification.missingSourceCategories.length) {
        res.status(409).json({ error: MISSING_SOURCE_MESSAGE });
        return;
      }
      analysis = await computeCashflowImportAnalysis(parsedData, classification);
    } catch (err) {
      req.log.warn({ err, importId }, "cashflow resume: impact analysis failed");
      res.status(400).json({
        error: (err as Error).message || "Falha ao analisar o impacto da importação",
      });
      return;
    }

    const response = {
      importId: imp.id,
      originalFilename: imp.originalFilename,
      fileHash: imp.fileHash,
      bytes: imp.bytes,
      parsedRowCount: parsedData.categories.reduce((acc, c) => acc + c.amounts.length, 0),
      alreadyImported: false,
      existingImportId: null as number | null,
      coveredPeriods: analysis.replacementPeriods,
      excludedPeriods: parsedData.excludedPeriods,
      authoritativeRange: analysis.authoritativeRange,
      headerPaddingPeriods: analysis.headerPaddingPeriods,
      periodImpacts: analysis.periodImpacts,
      blockedPeriods: analysis.blockedPeriods,
      confirmationBlocked: analysis.confirmationBlocked,
      blockingMessage: analysis.blockingMessage,
      monthlyTotals: parsedData.monthlyTotals.map((t) => ({
        year: t.year,
        month: t.month,
        inflow: t.inflow,
        outflow: t.outflow,
        net: t.net,
        saldoFinalCaixa: t.saldoFinalCaixa,
        saldoInicialCaixa: t.saldoInicialCaixa,
        hasMovement: t.hasMovement,
      })),
      categories: {
        new: classification.newCategories,
        mapped: classification.mappedCategories,
        unmapped: classification.unmappedCategories,
      },
      warnings: filterHeaderPaddingWarnings(
        parsedData.warnings,
        analysis.headerPaddingPeriods,
      ),
      errors: [] as string[],
    };

    res.json(PreviewCashflowImportResponse.parse(response));
  },
);

/**
 * POST /imports/:id/cancel — admin only.
 * Mark a pending import preview as cancelled. Confirmed financial data is
 * NEVER touched: this endpoint refuses to act on anything other than a
 * pending_confirmation row, and pending rows have no cashflow_entries by
 * design (rows are inserted only on confirm).
 *
 * For cash-flow previews, the same transaction removes source categories
 * listed in THIS preview's parsed.categories that have no cashflow entry (any
 * import status), no mapping (any validity) and are not listed by another
 * pending cash-flow preview. If this or any other relevant pending payload is
 * unreadable, nothing is removed.
 *
 * Lock order: this import row FOR UPDATE → cashflow_entries →
 * category_mappings → source_categories (same as confirm). The status UPDATE
 * runs only after the data locks, so no RowExclusive on imports is held while
 * waiting for cashflow_entries (closing locks cashflow before imports).
 */
router.post(
  "/imports/:id/cancel",
  requireAdmin,
  async (req, res): Promise<void> => {
    const importId = Number(req.params.id);
    if (!Number.isInteger(importId) || importId <= 0) {
      res.status(400).json({ error: "ID de importação inválido" });
      return;
    }
    const result = await db.transaction(async (tx) => {
      const [imp] = await tx
        .select({ id: importsTable.id, status: importsTable.status, kind: importsTable.kind })
        .from(importsTable)
        .where(eq(importsTable.id, importId))
        .for("update");
      if (!imp) return { outcome: "not_found" as const };
      if (imp.status !== "pending_confirmation") {
        return { outcome: "not_pending" as const, status: imp.status };
      }
      const isCashflow = imp.kind === "cashflow_csv";
      if (isCashflow) {
        await tx.execute(sql`
          lock table cashflow_entries, category_mappings, source_categories
            in share row exclusive mode
        `);
      }
      await tx
        .update(importsTable)
        .set({ status: "cancelled" })
        .where(eq(importsTable.id, imp.id));
      const removed = isCashflow ? await deleteUnusedPreviewSourceCategories(tx, imp.id) : 0;
      return { outcome: "cancelled" as const, importId: imp.id, removed };
    });

    if (result.outcome === "not_found") {
      res.status(404).json({ error: "Importação não encontrada" });
      return;
    }
    if (result.outcome === "not_pending") {
      res.status(409).json({
        error:
          "Apenas importações em 'Aguardando confirmação' podem ser canceladas. Esta importação está em '" +
          result.status +
          "'.",
      });
      return;
    }
    res.json({
      importId: result.importId,
      status: "cancelled",
      removedSourceCategoriesCount: result.removed,
    });
  },
);

/**
 * Guarded removal of source categories registered by a cancelled cash-flow
 * preview. Candidates come only from the (rawPath, normalizedName) pairs in
 * the preview's raw_payload.parsed.categories; the serialized classification
 * is ignored. Must run inside the cancel transaction, after the data locks.
 * Returns the number of removed rows.
 */
async function deleteUnusedPreviewSourceCategories(
  tx: Pick<typeof db, "execute">,
  importId: number,
): Promise<number> {
  // A payload is readable only if parsed.categories is an array of objects
  // whose rawPath and normalizedName are strings. CASE guards keep
  // jsonb_array_elements from ever seeing a non-array value.
  const result = await tx.execute(sql`
    WITH this_payload AS (
      SELECT (raw_payload -> 'parsed') -> 'categories' AS cats
      FROM imports
      WHERE id = ${importId}
    ),
    other_payloads AS (
      SELECT (raw_payload -> 'parsed') -> 'categories' AS cats
      FROM imports
      WHERE kind = 'cashflow_csv'
        AND status = 'pending_confirmation'
        AND id <> ${importId}
    ),
    all_payloads AS (
      SELECT cats FROM this_payload
      UNION ALL
      SELECT cats FROM other_payloads
    ),
    readable AS (
      SELECT coalesce(bool_and(
        CASE WHEN jsonb_typeof(cats) = 'array' THEN NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(cats) el
          WHERE jsonb_typeof(el) IS DISTINCT FROM 'object'
             OR jsonb_typeof(el -> 'rawPath') IS DISTINCT FROM 'string'
             OR jsonb_typeof(el -> 'normalizedName') IS DISTINCT FROM 'string'
        ) ELSE false END
      ), false) AS ok
      FROM all_payloads
    ),
    candidates AS (
      SELECT DISTINCT el ->> 'rawPath' AS raw_path, el ->> 'normalizedName' AS normalized_name
      FROM this_payload,
        jsonb_array_elements(
          CASE WHEN jsonb_typeof(cats) = 'array' THEN cats ELSE '[]'::jsonb END
        ) el
      WHERE jsonb_typeof(el) = 'object'
    ),
    other_refs AS (
      SELECT DISTINCT el ->> 'rawPath' AS raw_path, el ->> 'normalizedName' AS normalized_name
      FROM other_payloads,
        jsonb_array_elements(
          CASE WHEN jsonb_typeof(cats) = 'array' THEN cats ELSE '[]'::jsonb END
        ) el
      WHERE jsonb_typeof(el) = 'object'
    )
    DELETE FROM source_categories s
    USING candidates c
    WHERE (SELECT ok FROM readable) IS TRUE
      AND s.raw_path = c.raw_path
      AND s.normalized_name = c.normalized_name
      AND NOT EXISTS (SELECT 1 FROM cashflow_entries e WHERE e.source_category_id = s.id)
      AND NOT EXISTS (SELECT 1 FROM category_mappings m WHERE m.source_category_id = s.id)
      AND NOT EXISTS (
        SELECT 1 FROM other_refs o
        WHERE o.raw_path = s.raw_path AND o.normalized_name = s.normalized_name
      )
    RETURNING s.id
  `);
  return result.rows.length;
}

router.post(
  "/imports/cashflow/confirm",
  requireAdmin,
  async (req, res): Promise<void> => {
    const parsed = ConfirmCashflowImportBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Corpo inválido" });
      return;
    }
    const { importId } = parsed.data;

    const result = await db.transaction(async (tx) => {
      // Lock the preview first so a concurrent resume cannot replace its
      // payload while confirmation is deciding which period rows to lock.
      const [imp] = await tx
        .select()
        .from(importsTable)
        .where(eq(importsTable.id, importId))
        .for("update");
      if (!imp) return { outcome: "not_found" as const };
      if (imp.status === "cancelled") return { outcome: "cancelled" as const };
      if (imp.status !== "pending_confirmation") return { outcome: "finalized" as const };

      const payload = imp.rawPayload as { parsed: ParsedCashflow } | null;
      if (!payload?.parsed) return { outcome: "corrupt" as const };
      const parsedData = payload.parsed;
      const range = determineAuthoritativeRange(parsedData);
      const authoritativePeriods = Array.from({ length: range.endMonth }, (_, index) => ({
        year: range.year,
        month: index + 1,
      }));

      // Materialize absent period rows, then lock only this import's exact
      // interval. This serializes validation/publication without a global
      // periods-table lock or predicate race.
      const materializedPeriods = await tx
        .insert(periodsTable)
        .values(authoritativePeriods.map((period) => ({ ...period, state: "draft" as const })))
        .onConflictDoNothing()
        .returning({ year: periodsTable.year, month: periodsTable.month });
      await tx
        .select({ year: periodsTable.year, month: periodsTable.month })
        .from(periodsTable)
        .where(
          or(
            ...authoritativePeriods.map((period) =>
              and(
                eq(periodsTable.year, period.year),
                eq(periodsTable.month, period.month),
              ),
            ),
          ),
        )
        .orderBy(periodsTable.year, periodsTable.month)
        .for("update");

      // The data-table order matches validation/publication. SHARE ROW
      // EXCLUSIVE prevents mapping or cashflow changes between re-analysis
      // and replacement while still leaving unrelated import rows alone.
      await tx.execute(sql`
        lock table cashflow_entries, category_mappings, source_categories
          in share row exclusive mode
      `);

      const classification = await classifyParsedCashflow(parsedData, tx, {
        mutateSourceCategories: false,
      });
      const analysis = await computeCashflowImportAnalysis(parsedData, classification, tx);
      const discardMaterializedPeriods = async () => {
        if (materializedPeriods.length === 0) return;
        await tx.delete(periodsTable).where(
          or(
            ...materializedPeriods.map((period) =>
              and(
                eq(periodsTable.year, period.year),
                eq(periodsTable.month, period.month),
                eq(periodsTable.state, "draft"),
              ),
            ),
          ),
        );
      };

      // Fail closed before any financial write if a payload category lost its
      // source row (e.g. removed by a concurrent cancel of another preview).
      if (classification.missingSourceCategories.length) {
        await discardMaterializedPeriods();
        return { outcome: "missing_source" as const };
      }
      if (analysis.confirmationBlocked) {
        await discardMaterializedPeriods();
        return {
          outcome: "blocked" as const,
          error: analysis.blockingMessage!,
          blockedPeriods: analysis.blockedPeriods,
          periodImpacts: analysis.periodImpacts,
        };
      }
      // New categories already covered by mappings do not block.
      const uncoveredNew = classification.newCategories.filter((c) => !c.fullyCovered);
      if (classification.unmappedCategories.length || uncoveredNew.length) {
        await discardMaterializedPeriods();
        return {
          outcome: "unmapped" as const,
          unmapped: [
            ...classification.unmappedCategories,
            ...uncoveredNew.map(({ sourceCategoryId, rawName, rawPath, sampleAmount }) => ({
              sourceCategoryId,
              rawName,
              rawPath,
              sampleAmount,
            })),
          ],
        };
      }

      const replacementKeys = new Set(
        analysis.replacementPeriods.map((period) => `${period.year}-${period.month}`),
      );
      const sourceIdByKey = new Map<string, number>();
      for (const [key, source] of classification.knownByKey) {
        sourceIdByKey.set(key, source.id);
      }
      const inserts: {
        importId: number;
        sourceCategoryId: number;
        year: number;
        month: number;
        amount: string;
        isCurrent: boolean;
      }[] = [];
      for (const category of parsedData.categories) {
        const sourceCategoryId = sourceIdByKey.get(
          `${category.rawPath}|${category.normalizedName}`,
        );
        if (!sourceCategoryId) {
          throw new Error("Categoria sem correspondência durante a confirmação.");
        }
        for (const amount of category.amounts) {
          if (!replacementKeys.has(`${amount.year}-${amount.month}`)) continue;
          inserts.push({
            importId: imp.id,
            sourceCategoryId,
            year: amount.year,
            month: amount.month,
            amount: amount.amount,
            isCurrent: true,
          });
        }
      }

      let rowsSuperseded = 0;
      if (analysis.replacementPeriods.length) {
        const retired = await tx
          .update(cashflowEntriesTable)
          .set({ isCurrent: false })
          .where(
            and(
              eq(cashflowEntriesTable.isCurrent, true),
              or(
                ...analysis.replacementPeriods.map((period) =>
                  and(
                    eq(cashflowEntriesTable.year, period.year),
                    eq(cashflowEntriesTable.month, period.month),
                  ),
                ),
              ),
            ),
          )
          .returning({ id: cashflowEntriesTable.id });
        rowsSuperseded = retired.length;
      }

      if (inserts.length) await tx.insert(cashflowEntriesTable).values(inserts);

      const sourceIds = [...new Set(inserts.map((row) => row.sourceCategoryId))];
      if (sourceIds.length) {
        await tx
          .update(sourceCategoriesTable)
          .set({ lastSeenAt: new Date() })
          .where(inArray(sourceCategoriesTable.id, sourceIds));
      }

      const changedValidated = analysis.periodImpacts.filter(
        (impact) =>
          impact.willReplace &&
          impact.hasMaterialChange &&
          impact.state === "validated",
      );
      for (const impact of changedValidated) {
        const [demoted] = await tx
          .update(periodsTable)
          .set({ state: "draft", validatedBy: null, validatedAt: null })
          .where(
            and(
              eq(periodsTable.year, impact.year),
              eq(periodsTable.month, impact.month),
              eq(periodsTable.state, "validated"),
            ),
          )
          .returning({ year: periodsTable.year });
        if (!demoted) continue;
        const reason = "Importação de fluxo de caixa alterou valores financeiros";
        await tx.insert(periodEventsTable).values({
          year: impact.year,
          month: impact.month,
          fromState: "validated",
          toState: "draft",
          byUser: req.currentUser!.id,
          reason,
        });
        await tx.insert(auditLogTable).values({
          userId: req.currentUser!.id,
          action: "demote_after_cashflow_import",
          entity: "period",
          entityId: `${impact.year}-${String(impact.month).padStart(2, "0")}`,
          payload: {
            fromState: "validated",
            toState: "draft",
            importId: imp.id,
            reason,
            deltas: impact.deltas,
          },
        });
      }

      await tx
        .update(importsTable)
        .set({
          status: "success",
          rowCount: inserts.length,
          coveredPeriods: analysis.replacementPeriods,
        })
        .where(
          and(
            eq(importsTable.id, imp.id),
            eq(importsTable.status, "pending_confirmation"),
          ),
        );
      return {
        outcome: "success" as const,
        importId: imp.id,
        rowsInserted: inserts.length,
        rowsSuperseded,
        periodsAffected: analysis.replacementPeriods,
      };
    });

    if (result.outcome === "not_found") {
      res.status(404).json({ error: "Importação não encontrada" });
      return;
    }
    if (result.outcome === "cancelled") {
      res.status(409).json({
        error: "Esta prévia foi cancelada e não pode mais ser confirmada. Faça um novo upload.",
      });
      return;
    }
    if (result.outcome === "finalized") {
      res
        .status(400)
        .json({ error: "Esta importação já foi finalizada e não pode ser confirmada novamente." });
      return;
    }
    if (result.outcome === "missing_source") {
      res.status(409).json({
        error: MISSING_SOURCE_MESSAGE,
        blockedPeriods: [],
        periodImpacts: [],
      });
      return;
    }
    if (result.outcome === "corrupt") {
      res.status(400).json({ error: "Payload da importação corrompido — re-envie o arquivo." });
      return;
    }
    if (result.outcome === "blocked") {
      res.status(409).json({
        error: result.error,
        blockedPeriods: result.blockedPeriods,
        periodImpacts: result.periodImpacts,
      });
      return;
    }
    if (result.outcome === "unmapped") {
      res.status(422).json({
        error: "Existem categorias sem mapeamento. Mapeie-as antes de confirmar.",
        unmapped: result.unmapped,
      });
      return;
    }

    res.json(
      ConfirmCashflowImportResponse.parse({
        importId: result.importId,
        rowsInserted: result.rowsInserted,
        rowsSuperseded: result.rowsSuperseded,
        periodsAffected: result.periodsAffected,
      }),
    );
  },
);

export default router;
