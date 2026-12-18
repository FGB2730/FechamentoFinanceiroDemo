import { createHash } from "node:crypto";
import { Router, type IRouter } from "express";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  db,
  importsTable,
  periodsTable,
  receivableEntriesTable,
  manualReceivableAdjustmentsTable,
  usersTable,
} from "@workspace/db";
import {
  GetDashboardReceivablesParams,
  GetDashboardReceivablesResponse,
} from "@workspace/api-zod";
import { requireAdmin, requireAuth } from "../middlewares/auth";
import { upload } from "../lib/upload";
import {
  parseContaAzulReceivables,
  type ParsedReceivableRow,
} from "../lib/parsers/contaAzulReceivables";
import { sumDecimalStrings } from "../lib/parsers";
import { summarizeAging, AGING_BUCKETS, type AgingBucket } from "../lib/receivablesAging";
import { isoDateUTC } from "../lib/parsers/brDate";
import { audit } from "../lib/audit";
import {
  loadReceivablesHistory,
  ReceivablesSnapshotInconsistentError,
} from "../lib/receivablesHistory";
import { receivablesPeriodKey } from "../domain/receivablesCompetence";

/** Returns YYYY-MM-DD for a given Date in the America/Sao_Paulo civil timezone. */
function isoDateSaoPaulo(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

const router: IRouter = Router();

// ---------- helpers ----------

const moneyStr = z
  .union([z.string().regex(/^-?\d+(\.\d{1,2})?$/), z.number().finite()])
  .transform((v) => (typeof v === "number" ? v.toFixed(2) : v));

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Data deve estar no formato YYYY-MM-DD");

function buildPreviewSummary(rows: ParsedReceivableRow[], referenceIso: string) {
  const aging = summarizeAging(
    rows.map((r) => ({ dueDate: r.dueDate, openAmount: r.openAmount })),
    referenceIso,
  );

  // Count + total by status (parsed)
  const byStatus: Record<string, { count: number; total: string; totals: string[] }> = {};
  const byPaymentMethod: Record<string, { count: number; total: string; totals: string[] }> = {};
  const byBankAccount: Record<string, { count: number; total: string; totals: string[] }> = {};
  const byClient: Record<string, { count: number; total: string; totals: string[] }> = {};

  for (const r of rows) {
    addBucket(byStatus, r.status, r.openAmount);
    addBucket(byPaymentMethod, r.paymentMethod?.trim() || "__nao_informado__", r.openAmount);
    addBucket(byBankAccount, r.bankAccount ?? "—", r.openAmount);
    addBucket(byClient, r.clientName, r.openAmount);
  }

  const topClients = Object.entries(byClient)
    .map(([client, v]) => ({
      client,
      count: v.count,
      totalOpen: sumDecimalStrings(v.totals),
    }))
    .sort((a, b) => Number(b.totalOpen) - Number(a.totalOpen))
    .slice(0, 10);

  return {
    totalRows: rows.length,
    clientCount: Object.keys(byClient).length,
    totalOpenAmount: aging.totalOpen,
    aging: AGING_BUCKETS.map((b) => ({
      bucket: b,
      count: aging.byBucket[b].count,
      total: aging.byBucket[b].total,
    })),
    byStatus: Object.entries(byStatus).map(([key, v]) => ({
      key,
      count: v.count,
      total: sumDecimalStrings(v.totals),
    })),
    byPaymentMethod: Object.entries(byPaymentMethod).map(([key, v]) => ({
      key,
      count: v.count,
      total: sumDecimalStrings(v.totals),
    })),
    byBankAccount: Object.entries(byBankAccount).map(([key, v]) => ({
      key,
      count: v.count,
      total: sumDecimalStrings(v.totals),
    })),
    topClients,
  };
}

function addBucket(
  acc: Record<string, { count: number; total: string; totals: string[] }>,
  key: string,
  amount: string,
) {
  const k = key || "—";
  const existing = acc[k] ?? { count: 0, total: "0.00", totals: [] };
  existing.count += 1;
  existing.totals.push(amount);
  acc[k] = existing;
}

function emptyDashboardReceivables() {
  const summary = buildPreviewSummary([], "2000-01-01");
  return {
    referenceDate: null,
    summary: {
      totalRows: summary.totalRows,
      clientCount: summary.clientCount,
      totalOpenAmount: summary.totalOpenAmount,
      aging: summary.aging,
      topClients: summary.topClients,
    },
    rows: [],
  };
}

// ---------- PUBLISHED, VIEWER-SAFE SNAPSHOT ----------

router.get(
  "/dashboard/:year/:month/receivables",
  requireAuth,
  async (req, res): Promise<void> => {
    const parsed = GetDashboardReceivablesParams.safeParse(req.params);
    if (
      !parsed.success ||
      !Number.isInteger(parsed.data.year) ||
      !Number.isInteger(parsed.data.month)
    ) {
      res.status(400).json({ error: "Período inválido" });
      return;
    }
    if (req.query.referenceDate !== undefined) {
      res.status(400).json({
        error: "A data de referência é definida pela fotografia publicada do período.",
      });
      return;
    }
    const { year, month } = parsed.data;

    const [period] = await db
      .select({ state: periodsTable.state })
      .from(periodsTable)
      .where(and(eq(periodsTable.year, year), eq(periodsTable.month, month)));

    // The publication gate intentionally runs before every receivables read.
    if (!period || period.state !== "published") {
      res
        .status(404)
        .json({ error: "Contas a Receber ainda não publicadas para este período." });
      return;
    }

    let history;
    try {
      history = await loadReceivablesHistory([{ year, month }], {
        year,
        month,
      });
    } catch (error) {
      if (error instanceof ReceivablesSnapshotInconsistentError) {
        res.status(409).json({ error: error.message });
        return;
      }
      throw error;
    }
    const snapshot = history.snapshotsByPeriod.get(
      receivablesPeriodKey({ year, month }),
    );
    if (!snapshot) {
      const response = emptyDashboardReceivables();
      GetDashboardReceivablesResponse.parse(response);
      res.json(response);
      return;
    }
    const importedRows = snapshot.importedRows;
    const adjustmentRows = snapshot.adjustmentRows;

    const rows = [
      ...importedRows.map((row, index) => ({
        id: `receivable-${index + 1}`,
        clientName: row.clientName,
        referenceCode: row.referenceCode,
        dueDate: row.dueDate,
        originalAmount: row.originalAmount,
        openAmount: row.openAmount,
        paymentMethod: row.paymentMethod,
        status: row.status,
        invoiceNumber: row.invoiceNumber,
      })),
      ...adjustmentRows.map((row, index) => ({
        id: `receivable-${importedRows.length + index + 1}`,
        clientName: row.clientName,
        referenceCode: null,
        dueDate: row.dueDate,
        originalAmount: row.amount,
        openAmount: row.amount,
        paymentMethod: null,
        status: "em_aberto",
        invoiceNumber: null,
      })),
    ];

    const summary = buildPreviewSummary(
      rows.map((row) => ({
        clientName: row.clientName,
        clientCnpj: null,
        referenceCode: row.referenceCode,
        competenceDate: null,
        dueDate: row.dueDate,
        predictedDate: null,
        description: null,
        status: row.status as "atrasado" | "em_aberto" | "pago",
        rawStatus: null,
        originalAmount: row.originalAmount,
        openAmount: row.openAmount,
        paymentMethod: row.paymentMethod,
        bankAccount: null,
        invoiceNumber: row.invoiceNumber,
        category: null,
      })),
      snapshot.point.referenceDate,
    );

    const response = {
      referenceDate: snapshot.point.referenceDate,
      summary: {
        totalRows: summary.totalRows,
        clientCount: summary.clientCount,
        totalOpenAmount: summary.totalOpenAmount,
        aging: summary.aging,
        topClients: summary.topClients,
      },
      rows,
    };
    GetDashboardReceivablesResponse.parse(response);
    res.json(response);
  },
);

// ---------- LIST IMPORTS ----------

router.get("/receivables/imports", requireAdmin, async (_req, res): Promise<void> => {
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
      referenceDate: importsTable.referenceDate,
    })
    .from(importsTable)
    .leftJoin(usersTable, eq(usersTable.id, importsTable.importedBy))
    .where(eq(importsTable.kind, "receivables_xlsx"))
    .orderBy(desc(importsTable.importedAt))
    .limit(50);
  res.json(rows);
});

// ---------- PREVIEW ----------

router.post(
  "/receivables/imports/preview",
  requireAdmin,
  upload.single("file"),
  async (req, res): Promise<void> => {
    if (!req.file) {
      res.status(400).json({ error: "Arquivo não enviado" });
      return;
    }
    const file = req.file;
    const fileHash = createHash("sha256").update(file.buffer).digest("hex");

    let parsed: ReturnType<typeof parseContaAzulReceivables>;
    try {
      parsed = parseContaAzulReceivables({
        buffer: file.buffer,
        filename: file.originalname,
      });
    } catch (err) {
      req.log?.warn({ err }, "receivables preview: parse failed");
      res.status(400).json({
        error: (err as Error).message || "Falha ao interpretar a planilha",
      });
      return;
    }

    // Idempotency: surface previously confirmed import with same hash.
    const previousSuccess = await db
      .select({ id: importsTable.id })
      .from(importsTable)
      .where(
        and(
          eq(importsTable.fileHash, fileHash),
          eq(importsTable.status, "success"),
          eq(importsTable.kind, "receivables_xlsx"),
        ),
      )
      .orderBy(desc(importsTable.importedAt))
      .limit(1);
    const existingImportId = previousSuccess[0]?.id ?? null;

    // Re-use a pending preview for the same hash.
    const reusable = await db
      .select()
      .from(importsTable)
      .where(
        and(
          eq(importsTable.fileHash, fileHash),
          eq(importsTable.status, "pending_confirmation"),
          eq(importsTable.kind, "receivables_xlsx"),
        ),
      )
      .orderBy(desc(importsTable.importedAt))
      .limit(1);

    const referenceIso = parseRefDate(req.body?.referenceDate) ?? isoDateUTC(new Date());
    const summary = buildPreviewSummary(parsed.rows, referenceIso);

    const payload = {
      parsed: { rows: parsed.rows, warnings: parsed.warnings, detectedColumns: parsed.detectedColumns },
    };

    let importId: number;
    if (reusable[0]) {
      importId = reusable[0].id;
      await db
        .update(importsTable)
        .set({
          rawPayload: payload,
          rowCount: parsed.rows.length,
          importedBy: req.currentUser!.id,
          importedAt: new Date(),
          originalFilename: file.originalname,
          bytes: file.size,
          referenceDate: referenceIso,
        })
        .where(eq(importsTable.id, importId));
    } else {
      const inserted = await db
        .insert(importsTable)
        .values({
          kind: "receivables_xlsx",
          originalFilename: file.originalname,
          fileHash,
          bytes: file.size,
          rowCount: parsed.rows.length,
          importedBy: req.currentUser!.id,
          status: "pending_confirmation",
          coveredPeriods: [],
          referenceDate: referenceIso,
          rawPayload: payload,
        })
        .returning({ id: importsTable.id });
      importId = inserted[0]!.id;
    }

    res.json({
      importId,
      originalFilename: file.originalname,
      fileHash,
      bytes: file.size,
      parsedRowCount: parsed.rows.length,
      alreadyImported: existingImportId !== null,
      existingImportId,
      referenceDate: referenceIso,
      detectedColumns: parsed.detectedColumns,
      warnings: parsed.warnings,
      summary,
    });
  },
);

// ---------- RESUME PREVIEW ----------

router.get(
  "/receivables/imports/:id/preview",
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
    if (!imp || imp.kind !== "receivables_xlsx") {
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
    const payload = imp.rawPayload as
      | { parsed: { rows: ParsedReceivableRow[]; warnings: string[]; detectedColumns: Record<string, string> } }
      | null;
    if (!payload?.parsed) {
      res.status(400).json({ error: "Payload da importação corrompido — faça um novo upload." });
      return;
    }
    const referenceIso =
      parseRefDate(typeof req.query.referenceDate === "string" ? req.query.referenceDate : undefined) ??
      imp.referenceDate ??
      isoDateUTC(new Date());
    const summary = buildPreviewSummary(payload.parsed.rows, referenceIso);
    res.json({
      importId: imp.id,
      originalFilename: imp.originalFilename,
      fileHash: imp.fileHash,
      bytes: imp.bytes,
      parsedRowCount: payload.parsed.rows.length,
      alreadyImported: false,
      existingImportId: null,
      referenceDate: referenceIso,
      detectedColumns: payload.parsed.detectedColumns,
      warnings: payload.parsed.warnings,
      summary,
    });
  },
);

// ---------- CANCEL ----------

router.post(
  "/receivables/imports/:id/cancel",
  requireAdmin,
  async (req, res): Promise<void> => {
    const importId = Number(req.params.id);
    if (!Number.isInteger(importId) || importId <= 0) {
      res.status(400).json({ error: "ID de importação inválido" });
      return;
    }
    const [imp] = await db
      .select({ id: importsTable.id, status: importsTable.status, kind: importsTable.kind })
      .from(importsTable)
      .where(eq(importsTable.id, importId));
    if (!imp || imp.kind !== "receivables_xlsx") {
      res.status(404).json({ error: "Importação não encontrada" });
      return;
    }
    if (imp.status !== "pending_confirmation") {
      res.status(409).json({
        error:
          "Apenas importações em 'Aguardando confirmação' podem ser canceladas. Esta está em '" +
          imp.status +
          "'.",
      });
      return;
    }
    await db
      .update(importsTable)
      .set({ status: "cancelled" })
      .where(eq(importsTable.id, imp.id));
    res.json({ importId: imp.id, status: "cancelled" });
  },
);

// ---------- CONFIRM ----------

const ConfirmBody = z.object({
  importId: z.number().int().positive(),
  referenceDate: isoDate.optional(),
});

router.post(
  "/receivables/imports/confirm",
  requireAdmin,
  async (req, res): Promise<void> => {
    const parsed = ConfirmBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Corpo inválido", details: parsed.error.flatten() });
      return;
    }
    const [imp] = await db
      .select()
      .from(importsTable)
      .where(eq(importsTable.id, parsed.data.importId));
    if (!imp || imp.kind !== "receivables_xlsx") {
      res.status(404).json({ error: "Importação não encontrada" });
      return;
    }
    if (imp.status === "cancelled") {
      res
        .status(409)
        .json({ error: "Esta prévia foi cancelada e não pode mais ser confirmada." });
      return;
    }
    if (imp.status !== "pending_confirmation") {
      res
        .status(400)
        .json({ error: "Esta importação já foi finalizada e não pode ser confirmada novamente." });
      return;
    }
    const payload = imp.rawPayload as
      | { parsed: { rows: ParsedReceivableRow[] } }
      | null;
    if (!payload?.parsed?.rows) {
      res.status(400).json({ error: "Payload corrompido — re-envie o arquivo." });
      return;
    }
    const rows = payload.parsed.rows;
    const referenceIso = parsed.data.referenceDate ?? imp.referenceDate ?? isoDateUTC(new Date());

    let rowsInserted = 0;
    let rowsSuperseded = 0;
    await db.transaction(async (tx) => {
      const sup = await tx
        .update(receivableEntriesTable)
        .set({ isCurrent: false })
        .where(eq(receivableEntriesTable.isCurrent, true))
        .returning({ id: receivableEntriesTable.id });
      rowsSuperseded = sup.length;

      if (rows.length) {
        // Insert in batches to avoid exceeding parameter limits.
        const BATCH = 200;
        for (let i = 0; i < rows.length; i += BATCH) {
          const slice = rows.slice(i, i + BATCH);
          await tx.insert(receivableEntriesTable).values(
            slice.map((r) => ({
              importId: imp.id,
              clientName: r.clientName,
              clientCnpj: r.clientCnpj,
              referenceCode: r.referenceCode,
              competenceDate: r.competenceDate,
              dueDate: r.dueDate,
              predictedDate: r.predictedDate,
              description: r.description,
              originalAmount: r.originalAmount,
              openAmount: r.openAmount,
              paymentMethod: r.paymentMethod,
              bankAccount: r.bankAccount,
              status: r.status,
              rawStatus: r.rawStatus,
              invoiceNumber: r.invoiceNumber,
              category: r.category,
              isCurrent: true,
            })),
          );
          rowsInserted += slice.length;
        }
      }

      await tx
        .update(importsTable)
        .set({ status: "success", rowCount: rowsInserted, referenceDate: referenceIso })
        .where(eq(importsTable.id, imp.id));
    });

    await audit({
      userId: req.currentUser?.id,
      action: "confirm",
      entity: "receivables_import",
      entityId: imp.id,
      payload: { rowsInserted, rowsSuperseded, referenceDate: referenceIso },
    });

    res.json({
      importId: imp.id,
      rowsInserted,
      rowsSuperseded,
      referenceDate: referenceIso,
    });
  },
);

// ---------- CURRENT SNAPSHOT ----------

router.get("/receivables/current", requireAdmin, async (req, res): Promise<void> => {
  // Find the import meta FIRST so we can anchor the default reference date to
  // the snapshot's stored referenceDate rather than "today".
  const [importMeta] = await db
    .select({
      id: importsTable.id,
      originalFilename: importsTable.originalFilename,
      importedAt: importsTable.importedAt,
      referenceDate: importsTable.referenceDate,
    })
    .from(importsTable)
    .where(
      and(eq(importsTable.kind, "receivables_xlsx"), eq(importsTable.status, "success")),
    )
    .orderBy(desc(importsTable.importedAt))
    .limit(1);

  // Resolve the reference date used for aging:
  //  1. An explicit query param overrides everything (admin manual override).
  //  2. Otherwise anchor to the snapshot's stored referenceDate (the photo date).
  //  3. If referenceDate was not stored (legacy import), fall back to importedAt
  //     in São Paulo timezone and mark it as inferred.
  //  4. If there is no snapshot at all, use today UTC (no rows anyway).
  let referenceDateInferred = false;
  let referenceIso: string;
  const queryRefDate = parseRefDate(
    typeof req.query.referenceDate === "string" ? req.query.referenceDate : undefined,
  );
  if (queryRefDate) {
    referenceIso = queryRefDate;
  } else if (importMeta?.referenceDate) {
    referenceIso = importMeta.referenceDate;
  } else if (importMeta) {
    referenceIso = isoDateSaoPaulo(importMeta.importedAt);
    referenceDateInferred = true;
  } else {
    referenceIso = isoDateUTC(new Date());
  }

  const importedRows = await db
    .select({
      id: receivableEntriesTable.id,
      clientName: receivableEntriesTable.clientName,
      clientCnpj: receivableEntriesTable.clientCnpj,
      referenceCode: receivableEntriesTable.referenceCode,
      competenceDate: receivableEntriesTable.competenceDate,
      dueDate: receivableEntriesTable.dueDate,
      predictedDate: receivableEntriesTable.predictedDate,
      description: receivableEntriesTable.description,
      originalAmount: receivableEntriesTable.originalAmount,
      openAmount: receivableEntriesTable.openAmount,
      paymentMethod: receivableEntriesTable.paymentMethod,
      bankAccount: receivableEntriesTable.bankAccount,
      status: receivableEntriesTable.status,
      invoiceNumber: receivableEntriesTable.invoiceNumber,
      category: receivableEntriesTable.category,
      importId: receivableEntriesTable.importId,
    })
    .from(receivableEntriesTable)
    .where(eq(receivableEntriesTable.isCurrent, true))
    .orderBy(asc(receivableEntriesTable.dueDate));

  const adjRows = await db
    .select()
    .from(manualReceivableAdjustmentsTable)
    .where(eq(manualReceivableAdjustmentsTable.active, true))
    .orderBy(asc(manualReceivableAdjustmentsTable.dueDate));

  type Row = {
    id: string;
    source: "imported" | "manual";
    clientName: string;
    clientCnpj: string | null;
    referenceCode: string | null;
    competenceDate: string | null;
    dueDate: string | null;
    predictedDate: string | null;
    description: string | null;
    originalAmount: string;
    openAmount: string;
    paymentMethod: string | null;
    bankAccount: string | null;
    status: string;
    invoiceNumber: string | null;
    category: string | null;
  };
  const all: Row[] = [
    ...importedRows.map((r) => ({
      id: `imp-${r.id}`,
      source: "imported" as const,
      clientName: r.clientName,
      clientCnpj: r.clientCnpj,
      referenceCode: r.referenceCode,
      competenceDate: r.competenceDate,
      dueDate: r.dueDate,
      predictedDate: r.predictedDate,
      description: r.description,
      originalAmount: r.originalAmount,
      openAmount: r.openAmount,
      paymentMethod: r.paymentMethod,
      bankAccount: r.bankAccount,
      status: r.status,
      invoiceNumber: r.invoiceNumber,
      category: r.category,
    })),
    ...adjRows.map((a) => ({
      id: `adj-${a.id}`,
      source: "manual" as const,
      clientName: a.clientName,
      clientCnpj: null,
      referenceCode: null,
      competenceDate: null,
      dueDate: a.dueDate,
      predictedDate: null,
      description: a.description,
      originalAmount: a.amount,
      openAmount: a.amount,
      paymentMethod: null,
      bankAccount: null,
      status: "em_aberto",
      invoiceNumber: null,
      category: "Ajuste manual",
    })),
  ];

  const summary = buildPreviewSummary(
    all.map((r) => ({
      clientName: r.clientName,
      clientCnpj: null,
      referenceCode: null,
      competenceDate: null,
      dueDate: r.dueDate,
      predictedDate: null,
      description: null,
      status: r.status as "atrasado" | "em_aberto" | "pago",
      rawStatus: null,
      originalAmount: r.originalAmount,
      openAmount: r.openAmount,
      paymentMethod: r.paymentMethod,
      bankAccount: r.bankAccount,
      invoiceNumber: null,
      category: null,
    })),
    referenceIso,
  );

  res.json({
    referenceDate: referenceIso,
    referenceDateInferred,
    snapshot: importMeta
      ? {
          importId: importMeta.id,
          originalFilename: importMeta.originalFilename,
          importedAt: importMeta.importedAt,
          referenceDate: importMeta.referenceDate,
        }
      : null,
    summary,
    rows: all,
    manualAdjustmentCount: adjRows.length,
    importedRowCount: importedRows.length,
  });
});

// ---------- MANUAL ADJUSTMENTS ----------

const UpsertAdj = z.object({
  clientName: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(500),
  amount: moneyStr,
  dueDate: isoDate,
  reason: z.string().trim().min(1).max(500),
  active: z.boolean().optional(),
});
const PatchAdj = UpsertAdj.partial();

router.get("/receivables/manual-adjustments", requireAdmin, async (_req, res): Promise<void> => {
  const rows = await db
    .select()
    .from(manualReceivableAdjustmentsTable)
    .orderBy(desc(manualReceivableAdjustmentsTable.createdAt));
  res.json(rows);
});

router.post(
  "/receivables/manual-adjustments",
  requireAdmin,
  async (req, res): Promise<void> => {
    const parsed = UpsertAdj.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Dados inválidos", details: parsed.error.flatten() });
      return;
    }
    const [row] = await db
      .insert(manualReceivableAdjustmentsTable)
      .values({ ...parsed.data, createdBy: req.currentUser?.id ?? null })
      .returning();
    await audit({
      userId: req.currentUser?.id,
      action: "create",
      entity: "manual_receivable_adjustment",
      entityId: row!.id,
      payload: parsed.data,
    });
    res.status(201).json(row);
  },
);

router.patch(
  "/receivables/manual-adjustments/:id",
  requireAdmin,
  async (req, res): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: "ID inválido" });
      return;
    }
    const parsed = PatchAdj.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Dados inválidos", details: parsed.error.flatten() });
      return;
    }
    const [existing] = await db
      .select()
      .from(manualReceivableAdjustmentsTable)
      .where(eq(manualReceivableAdjustmentsTable.id, id));
    if (!existing) {
      res.status(404).json({ error: "Ajuste manual não encontrado" });
      return;
    }
    const [row] = await db
      .update(manualReceivableAdjustmentsTable)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(manualReceivableAdjustmentsTable.id, id))
      .returning();
    await audit({
      userId: req.currentUser?.id,
      action: "update",
      entity: "manual_receivable_adjustment",
      entityId: id,
      payload: { before: existing, after: parsed.data },
    });
    res.json(row);
  },
);

function parseRefDate(s: string | undefined): string | null {
  if (!s) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

// Suppress unused-import warning for sql when shape changes
void sql;

export default router;
