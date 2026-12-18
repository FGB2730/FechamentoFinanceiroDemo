import { Router, type IRouter } from "express";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  db,
  investmentBanksTable,
  investmentProductsTable,
  investmentPositionsTable,
  investmentEventsTable,
  investmentProductKindEnum,
  investmentEventKindEnum,
  usersTable,
} from "@workspace/db";
import { requireAdmin } from "../middlewares/auth";
import { audit, isActiveOn } from "../lib/audit";
import {
  computeEffectivePrincipal,
  sumEventsInMonth,
  computeMonthYield,
  computeMonthReturn,
  computePortfolioMonthReturn,
  computeYtdReturn,
  aggregateSeriesMonth,
  isInvestmentBaseMonth,
  monthRange,
  toCents,
  fromCents,
  type InvestmentEventLike,
  type MonthReturnInput,
  type PortfolioSeriesEntry,
  type SeriesProductMonth,
} from "../domain/investments";
import { computeInvestmentCrossCheck } from "../domain/investmentCrossCheck";
import { loadInvestmentCashflowForMonth } from "../lib/investmentCashflow";
import { buildInvestmentSummary } from "../lib/investmentSummary";

const router: IRouter = Router();

const monthInt = z.number().int().min(1).max(12);
const yearInt = z.number().int().min(2000).max(2100);
const moneyStr = z
  .union([z.string().regex(/^-?\d+(\.\d{1,2})?$/), z.number().finite()])
  .transform((v) => (typeof v === "number" ? v.toFixed(2) : v));

function parseYearMonth(raw: { year?: string; month?: string }) {
  const year = Number(raw.year);
  const month = Number(raw.month);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  return { year, month };
}

function prevMonth(year: number, month: number): { year: number; month: number } {
  return month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
}

// ---------- BANKS ----------

const UpsertBank = z.object({
  name: z.string().trim().min(1).max(120),
  displayOrder: z.number().int().min(0).max(9999).optional(),
  active: z.boolean().optional(),
});
const PatchBank = UpsertBank.partial();

router.get("/investments/banks", requireAdmin, async (_req, res): Promise<void> => {
  const rows = await db
    .select()
    .from(investmentBanksTable)
    .orderBy(asc(investmentBanksTable.displayOrder), asc(investmentBanksTable.name));
  res.json(rows);
});

router.post("/investments/banks", requireAdmin, async (req, res): Promise<void> => {
  const parsed = UpsertBank.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Dados inválidos", details: parsed.error.flatten() });
    return;
  }
  const [row] = await db.insert(investmentBanksTable).values(parsed.data).returning();
  await audit({
    userId: req.currentUser?.id,
    action: "create",
    entity: "investment_bank",
    entityId: row!.id,
    payload: parsed.data,
  });
  res.status(201).json(row);
});

router.patch("/investments/banks/:id", requireAdmin, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "ID inválido" });
    return;
  }
  const parsed = PatchBank.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Dados inválidos", details: parsed.error.flatten() });
    return;
  }
  const [existing] = await db
    .select()
    .from(investmentBanksTable)
    .where(eq(investmentBanksTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Banco não encontrado" });
    return;
  }
  const [row] = await db
    .update(investmentBanksTable)
    .set(parsed.data)
    .where(eq(investmentBanksTable.id, id))
    .returning();
  await audit({
    userId: req.currentUser?.id,
    action: "update",
    entity: "investment_bank",
    entityId: id,
    payload: { before: existing, after: parsed.data },
  });
  res.json(row);
});

// ---------- PRODUCTS ----------

const UpsertProduct = z.object({
  bankId: z.number().int().positive(),
  name: z.string().trim().min(1).max(120),
  kind: z.enum(investmentProductKindEnum),
  noteNumber: z.string().max(80).nullable().optional(),
  startDate: z.string().nullable().optional(),
  dueDate: z.string().nullable().optional(),
  principalAmount: moneyStr.nullable().optional(),
  activeFromYear: yearInt,
  activeFromMonth: monthInt,
  activeToYear: yearInt.nullable().optional(),
  activeToMonth: monthInt.nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
});
const PatchProduct = UpsertProduct.partial();

router.get("/investments/products", requireAdmin, async (req, res): Promise<void> => {
  const activeOn = req.query.activeOn as string | undefined;
  const bankIdRaw = req.query.bankId as string | undefined;
  const bankId = bankIdRaw ? Number(bankIdRaw) : undefined;

  const where = bankId ? eq(investmentProductsTable.bankId, bankId) : undefined;
  const rows = await db
    .select({
      id: investmentProductsTable.id,
      bankId: investmentProductsTable.bankId,
      bankName: investmentBanksTable.name,
      name: investmentProductsTable.name,
      kind: investmentProductsTable.kind,
      noteNumber: investmentProductsTable.noteNumber,
      startDate: investmentProductsTable.startDate,
      dueDate: investmentProductsTable.dueDate,
      principalAmount: investmentProductsTable.principalAmount,
      activeFromYear: investmentProductsTable.activeFromYear,
      activeFromMonth: investmentProductsTable.activeFromMonth,
      activeToYear: investmentProductsTable.activeToYear,
      activeToMonth: investmentProductsTable.activeToMonth,
      notes: investmentProductsTable.notes,
    })
    .from(investmentProductsTable)
    .innerJoin(investmentBanksTable, eq(investmentBanksTable.id, investmentProductsTable.bankId))
    .where(where)
    .orderBy(asc(investmentBanksTable.name), asc(investmentProductsTable.name));

  let out = rows;
  if (typeof activeOn === "string") {
    const m = /^(\d{4})-(\d{2})$/.exec(activeOn);
    if (!m) {
      res.status(400).json({ error: "activeOn deve estar no formato YYYY-MM" });
      return;
    }
    const y = Number(m[1]);
    const mo = Number(m[2]);
    out = rows.filter((r) => isActiveOn(r, y, mo));
  }
  res.json(out);
});

router.post("/investments/products", requireAdmin, async (req, res): Promise<void> => {
  const parsed = UpsertProduct.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Dados inválidos", details: parsed.error.flatten() });
    return;
  }
  // Verify bank exists
  const [bank] = await db
    .select({ id: investmentBanksTable.id })
    .from(investmentBanksTable)
    .where(eq(investmentBanksTable.id, parsed.data.bankId));
  if (!bank) {
    res.status(400).json({ error: "Banco de investimento não encontrado" });
    return;
  }
  const [row] = await db.insert(investmentProductsTable).values(parsed.data).returning();
  await audit({
    userId: req.currentUser?.id,
    action: "create",
    entity: "investment_product",
    entityId: row!.id,
    payload: parsed.data,
  });
  // If an opening principal was provided, seed it as an opening "aporte" event
  // at the product's activeFrom competência so the effective principal reflects
  // it from the first month (mirrors the historical backfill).
  const openingPrincipal = parsed.data.principalAmount;
  if (openingPrincipal != null && Math.round(Number(openingPrincipal) * 100) > 0) {
    const [ev] = await db
      .insert(investmentEventsTable)
      .values({
        investmentProductId: row!.id,
        year: row!.activeFromYear,
        month: row!.activeFromMonth,
        kind: "aporte",
        amount: openingPrincipal,
        notes: "Aporte de abertura",
        enteredBy: req.currentUser?.id ?? null,
      })
      .returning({ id: investmentEventsTable.id });
    await audit({
      userId: req.currentUser?.id,
      action: "create",
      entity: "investment_event",
      entityId: ev!.id,
      payload: {
        investmentProductId: row!.id,
        year: row!.activeFromYear,
        month: row!.activeFromMonth,
        kind: "aporte",
        amount: openingPrincipal,
        notes: "Aporte de abertura",
      },
    });
  }
  res.status(201).json(row);
});

router.patch("/investments/products/:id", requireAdmin, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "ID inválido" });
    return;
  }
  const parsed = PatchProduct.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Dados inválidos", details: parsed.error.flatten() });
    return;
  }
  const [existing] = await db
    .select()
    .from(investmentProductsTable)
    .where(eq(investmentProductsTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Produto não encontrado" });
    return;
  }
  const [row] = await db
    .update(investmentProductsTable)
    .set(parsed.data)
    .where(eq(investmentProductsTable.id, id))
    .returning();
  await audit({
    userId: req.currentUser?.id,
    action: "update",
    entity: "investment_product",
    entityId: id,
    payload: { before: existing, after: parsed.data },
  });
  res.json(row);
});

// ---------- POSITIONS ----------

const UpsertPositionsBody = z.object({
  positions: z
    .array(
      z
        .object({
          investmentProductId: z.number().int().positive(),
          grossValue: moneyStr,
          irProvision: moneyStr,
          notes: z.string().max(500).nullable().optional(),
        })
        .strict(),
    )
    .max(200),
});

/** Subtracts two 2-decimal money strings, returning a 2-decimal string. */
function subtractMoney(a: string, b: string): string {
  return (Number(a) - Number(b)).toFixed(2);
}

router.get(
  "/investments/positions/:year/:month",
  requireAdmin,
  async (req, res): Promise<void> => {
    const ym = parseYearMonth(req.params);
    if (!ym) {
      res.status(400).json({ error: "Período inválido" });
      return;
    }
    // List active products joined with their (optional) position for the period.
    const products = await db
      .select({
        id: investmentProductsTable.id,
        bankId: investmentProductsTable.bankId,
        bankName: investmentBanksTable.name,
        name: investmentProductsTable.name,
        kind: investmentProductsTable.kind,
        principalAmount: investmentProductsTable.principalAmount,
        activeFromYear: investmentProductsTable.activeFromYear,
        activeFromMonth: investmentProductsTable.activeFromMonth,
        activeToYear: investmentProductsTable.activeToYear,
        activeToMonth: investmentProductsTable.activeToMonth,
      })
      .from(investmentProductsTable)
      .innerJoin(investmentBanksTable, eq(investmentBanksTable.id, investmentProductsTable.bankId))
      .orderBy(asc(investmentBanksTable.name), asc(investmentProductsTable.name));
    const active = products.filter((p) => isActiveOn(p, ym.year, ym.month));

    const positions = await db
      .select({
        investmentProductId: investmentPositionsTable.investmentProductId,
        grossValue: investmentPositionsTable.grossValue,
        irProvision: investmentPositionsTable.irProvision,
        netValue: investmentPositionsTable.netValue,
        monthYield: investmentPositionsTable.monthYield,
        enteredAt: investmentPositionsTable.enteredAt,
        enteredByName: usersTable.name,
      })
      .from(investmentPositionsTable)
      .leftJoin(usersTable, eq(usersTable.id, investmentPositionsTable.enteredBy))
      .where(
        and(
          eq(investmentPositionsTable.year, ym.year),
          eq(investmentPositionsTable.month, ym.month),
        ),
      );
    const byId = new Map(positions.map((p) => [p.investmentProductId, p]));

    const activeIds = active.map((p) => p.id);
    // Events for active products → effective principal + per-month aporte/resgate.
    const eventRows = activeIds.length
      ? await db
          .select({
            investmentProductId: investmentEventsTable.investmentProductId,
            year: investmentEventsTable.year,
            month: investmentEventsTable.month,
            kind: investmentEventsTable.kind,
            amount: investmentEventsTable.amount,
          })
          .from(investmentEventsTable)
          .where(inArray(investmentEventsTable.investmentProductId, activeIds))
      : [];
    const eventsByProduct = new Map<number, InvestmentEventLike[]>();
    for (const e of eventRows) {
      const list = eventsByProduct.get(e.investmentProductId) ?? [];
      list.push({ year: e.year, month: e.month, kind: e.kind, amount: e.amount });
      eventsByProduct.set(e.investmentProductId, list);
    }

    // Previous-month gross for each product → yield baseline (0 when absent).
    const prevYm = prevMonth(ym.year, ym.month);
    const prevPositions = await db
      .select({
        investmentProductId: investmentPositionsTable.investmentProductId,
        grossValue: investmentPositionsTable.grossValue,
      })
      .from(investmentPositionsTable)
      .where(
        and(
          eq(investmentPositionsTable.year, prevYm.year),
          eq(investmentPositionsTable.month, prevYm.month),
        ),
      );
    const prevGrossById = new Map(prevPositions.map((p) => [p.investmentProductId, p.grossValue]));

    const out = active.map((p) => {
      const pos = byId.get(p.id);
      const evs = eventsByProduct.get(p.id) ?? [];
      // Principal column shows the event-derived effective principal (read-only).
      const principalEfetivo = computeEffectivePrincipal(evs, ym.year, ym.month);
      let monthYield: string | null = null;
      if (pos?.grossValue != null && !isInvestmentBaseMonth(ym.year, ym.month)) {
        monthYield = computeMonthYield({
          grossCurrent: pos.grossValue,
          grossPrevious: prevGrossById.get(p.id) ?? null,
          aportes: sumEventsInMonth(evs, ym.year, ym.month, "aporte"),
          resgates: sumEventsInMonth(evs, ym.year, ym.month, "resgate"),
        });
      }
      return {
        investmentProductId: p.id,
        productName: p.name,
        bankId: p.bankId,
        bankName: p.bankName,
        kind: p.kind,
        principalAmount: principalEfetivo,
        grossValue: pos?.grossValue ?? null,
        irProvision: pos?.irProvision ?? null,
        netValue: pos?.netValue ?? null,
        monthYield,
        enteredAt: pos?.enteredAt ?? null,
        enteredByName: pos?.enteredByName ?? null,
      };
    });
    res.json({ year: ym.year, month: ym.month, isBaseMonth: isInvestmentBaseMonth(ym.year, ym.month), rows: out });
  },
);

// ---------- SUMMARY (read-only executive view; informational only) ----------

router.get(
  "/investments/summary/:year/:month",
  requireAdmin,
  async (req, res): Promise<void> => {
    const ym = parseYearMonth(req.params);
    if (!ym) {
      res.status(400).json({ error: "Período inválido" });
      return;
    }
    // Delegates to the shared aggregator so the admin view and the viewer-facing
    // published-only dashboard endpoint can never report different numbers.
    res.json(await buildInvestmentSummary(ym.year, ym.month));
  },
);

// ---------- CROSS-CHECK (informational; never a closing gate) ----------

router.get(
  "/investments/cross-check/:year/:month",
  requireAdmin,
  async (req, res): Promise<void> => {
    const ym = parseYearMonth(req.params);
    if (!ym) {
      res.status(400).json({ error: "Período inválido" });
      return;
    }
    // Manual side: Σ aportes and Σ resgates dated to this competência (all
    // products — events can only exist for products active on that month).
    const events = await db
      .select({
        year: investmentEventsTable.year,
        month: investmentEventsTable.month,
        kind: investmentEventsTable.kind,
        amount: investmentEventsTable.amount,
      })
      .from(investmentEventsTable)
      .where(
        and(
          eq(investmentEventsTable.year, ym.year),
          eq(investmentEventsTable.month, ym.month),
        ),
      );
    const manualEvents = events as InvestmentEventLike[];
    const manualAporte = sumEventsInMonth(manualEvents, ym.year, ym.month, "aporte");
    const manualResgate = sumEventsInMonth(manualEvents, ym.year, ym.month, "resgate");

    // CSV side: investment cash observed in the parsed cashflow matrix.
    const csv = await loadInvestmentCashflowForMonth(ym.year, ym.month);

    const result = computeInvestmentCrossCheck({
      manualAporte,
      manualResgate,
      csvAporte: csv.csvAporte,
      csvResgate: csv.csvResgate,
      unknownLines: csv.unknownLines,
    });

    res.json({
      year: ym.year,
      month: ym.month,
      hasCashflow: csv.hasCashflow,
      ...result,
    });
  },
);

router.put(
  "/investments/positions/:year/:month",
  requireAdmin,
  async (req, res): Promise<void> => {
    const ym = parseYearMonth(req.params);
    if (!ym) {
      res.status(400).json({ error: "Período inválido" });
      return;
    }
    const parsed = UpsertPositionsBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Dados inválidos", details: parsed.error.flatten() });
      return;
    }
    const products = await db.select().from(investmentProductsTable);
    const idMap = new Map(products.map((p) => [p.id, p]));
    for (const pos of parsed.data.positions) {
      const p = idMap.get(pos.investmentProductId);
      if (!p) {
        res.status(400).json({ error: `Produto ${pos.investmentProductId} não existe` });
        return;
      }
      if (!isActiveOn(p, ym.year, ym.month)) {
        res.status(400).json({
          error: `O produto "${p.name}" não está ativo em ${String(ym.month).padStart(2, "0")}/${ym.year}.`,
        });
        return;
      }
    }
    const userId = req.currentUser?.id ?? null;
    const upsertIds = parsed.data.positions.map((p) => p.investmentProductId);
    // Load events + previous-month gross so the persisted monthYield matches the
    // read-time derivation. GET remains the source of truth; this keeps the
    // stored value correct at the moment of writing.
    const eventRows = upsertIds.length
      ? await db
          .select({
            investmentProductId: investmentEventsTable.investmentProductId,
            year: investmentEventsTable.year,
            month: investmentEventsTable.month,
            kind: investmentEventsTable.kind,
            amount: investmentEventsTable.amount,
          })
          .from(investmentEventsTable)
          .where(inArray(investmentEventsTable.investmentProductId, upsertIds))
      : [];
    const eventsByProduct = new Map<number, InvestmentEventLike[]>();
    for (const e of eventRows) {
      const list = eventsByProduct.get(e.investmentProductId) ?? [];
      list.push({ year: e.year, month: e.month, kind: e.kind, amount: e.amount });
      eventsByProduct.set(e.investmentProductId, list);
    }
    const prevYm = prevMonth(ym.year, ym.month);
    const prevPositions = await db
      .select({
        investmentProductId: investmentPositionsTable.investmentProductId,
        grossValue: investmentPositionsTable.grossValue,
      })
      .from(investmentPositionsTable)
      .where(
        and(
          eq(investmentPositionsTable.year, prevYm.year),
          eq(investmentPositionsTable.month, prevYm.month),
        ),
      );
    const prevGrossById = new Map(prevPositions.map((p) => [p.investmentProductId, p.grossValue]));

    let upserted = 0;
    for (const pos of parsed.data.positions) {
      // Server derives net value and month yield; clients never submit them.
      const netValue = subtractMoney(pos.grossValue, pos.irProvision);
      const evs = eventsByProduct.get(pos.investmentProductId) ?? [];
      const monthYield = computeMonthYield({
        grossCurrent: pos.grossValue,
        grossPrevious: prevGrossById.get(pos.investmentProductId) ?? null,
        aportes: sumEventsInMonth(evs, ym.year, ym.month, "aporte"),
        resgates: sumEventsInMonth(evs, ym.year, ym.month, "resgate"),
      });
      await db
        .insert(investmentPositionsTable)
        .values({
          investmentProductId: pos.investmentProductId,
          year: ym.year,
          month: ym.month,
          grossValue: pos.grossValue,
          irProvision: pos.irProvision,
          netValue,
          monthYield,
          enteredBy: userId,
        })
        .onConflictDoUpdate({
          target: [
            investmentPositionsTable.investmentProductId,
            investmentPositionsTable.year,
            investmentPositionsTable.month,
          ],
          set: {
            grossValue: pos.grossValue,
            irProvision: pos.irProvision,
            netValue,
            monthYield,
            enteredBy: userId,
            enteredAt: new Date(),
          },
        });
      upserted += 1;
    }
    await audit({
      userId,
      action: "upsert",
      entity: "investment_position",
      entityId: `${ym.year}-${String(ym.month).padStart(2, "0")}`,
      payload: { count: upserted },
    });
    res.json({ year: ym.year, month: ym.month, upserted });
  },
);

// ---------- EVENTS (aporte / resgate) ----------

const amountStr = moneyStr.refine((v) => Number(v) > 0, {
  message: "O valor deve ser maior que zero",
});

const UpsertEvent = z
  .object({
    investmentProductId: z.number().int().positive(),
    year: yearInt,
    month: monthInt,
    kind: z.enum(investmentEventKindEnum),
    amount: amountStr,
    notes: z.string().max(500).nullable().optional(),
  })
  .strict();

const PatchEvent = z
  .object({
    year: yearInt,
    month: monthInt,
    kind: z.enum(investmentEventKindEnum),
    amount: amountStr,
    notes: z.string().max(500).nullable().optional(),
  })
  .partial()
  .strict();

const eventSelect = {
  id: investmentEventsTable.id,
  investmentProductId: investmentEventsTable.investmentProductId,
  year: investmentEventsTable.year,
  month: investmentEventsTable.month,
  kind: investmentEventsTable.kind,
  amount: investmentEventsTable.amount,
  notes: investmentEventsTable.notes,
  enteredAt: investmentEventsTable.enteredAt,
};

router.get("/investments/events", requireAdmin, async (req, res): Promise<void> => {
  const productIdRaw = req.query.productId as string | undefined;
  let where;
  if (productIdRaw !== undefined) {
    const productId = Number(productIdRaw);
    if (!Number.isInteger(productId) || productId <= 0) {
      res.status(400).json({ error: "productId inválido" });
      return;
    }
    where = eq(investmentEventsTable.investmentProductId, productId);
  }
  const rows = await db
    .select(eventSelect)
    .from(investmentEventsTable)
    .where(where)
    .orderBy(
      asc(investmentEventsTable.investmentProductId),
      asc(investmentEventsTable.year),
      asc(investmentEventsTable.month),
      asc(investmentEventsTable.id),
    );
  res.json(rows);
});

router.post("/investments/events", requireAdmin, async (req, res): Promise<void> => {
  const parsed = UpsertEvent.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Dados inválidos", details: parsed.error.flatten() });
    return;
  }
  const [product] = await db
    .select()
    .from(investmentProductsTable)
    .where(eq(investmentProductsTable.id, parsed.data.investmentProductId));
  if (!product) {
    res.status(400).json({ error: "Produto de investimento não encontrado" });
    return;
  }
  if (!isActiveOn(product, parsed.data.year, parsed.data.month)) {
    res.status(400).json({
      error: `O produto "${product.name}" não está ativo em ${String(parsed.data.month).padStart(2, "0")}/${parsed.data.year}.`,
    });
    return;
  }
  const [row] = await db
    .insert(investmentEventsTable)
    .values({
      investmentProductId: parsed.data.investmentProductId,
      year: parsed.data.year,
      month: parsed.data.month,
      kind: parsed.data.kind,
      amount: parsed.data.amount,
      notes: parsed.data.notes ?? null,
      enteredBy: req.currentUser?.id ?? null,
    })
    .returning(eventSelect);
  await audit({
    userId: req.currentUser?.id,
    action: "create",
    entity: "investment_event",
    entityId: row!.id,
    payload: parsed.data,
  });
  res.status(201).json(row);
});

router.patch("/investments/events/:id", requireAdmin, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "ID inválido" });
    return;
  }
  const parsed = PatchEvent.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Dados inválidos", details: parsed.error.flatten() });
    return;
  }
  const [existing] = await db
    .select()
    .from(investmentEventsTable)
    .where(eq(investmentEventsTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Evento não encontrado" });
    return;
  }
  const [product] = await db
    .select()
    .from(investmentProductsTable)
    .where(eq(investmentProductsTable.id, existing.investmentProductId));
  const year = parsed.data.year ?? existing.year;
  const month = parsed.data.month ?? existing.month;
  if (product && !isActiveOn(product, year, month)) {
    res.status(400).json({
      error: `O produto "${product.name}" não está ativo em ${String(month).padStart(2, "0")}/${year}.`,
    });
    return;
  }
  const [row] = await db
    .update(investmentEventsTable)
    .set(parsed.data)
    .where(eq(investmentEventsTable.id, id))
    .returning(eventSelect);
  await audit({
    userId: req.currentUser?.id,
    action: "update",
    entity: "investment_event",
    entityId: id,
    payload: { before: existing, after: parsed.data },
  });
  res.json(row);
});

router.delete("/investments/events/:id", requireAdmin, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "ID inválido" });
    return;
  }
  const [existing] = await db
    .select()
    .from(investmentEventsTable)
    .where(eq(investmentEventsTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Evento não encontrado" });
    return;
  }
  await db.delete(investmentEventsTable).where(eq(investmentEventsTable.id, id));
  await audit({
    userId: req.currentUser?.id,
    action: "delete",
    entity: "investment_event",
    entityId: id,
    payload: existing,
  });
  res.status(204).end();
});

export default router;
