import { Router, type IRouter } from "express";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  db,
  cashAccountsTable,
  cashBalancesTable,
  usersTable,
  cashAccountKindEnum,
} from "@workspace/db";
import { requireAdmin } from "../middlewares/auth";
import { audit, isActiveOn } from "../lib/audit";

const router: IRouter = Router();

// ---------- helpers ----------

function parseYearMonth(raw: { year?: string; month?: string }) {
  const year = Number(raw.year);
  const month = Number(raw.month);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  return { year, month };
}

const monthInt = z.number().int().min(1).max(12);
const yearInt = z.number().int().min(2000).max(2100);
const moneyStr = z
  .union([z.string().regex(/^-?\d+(\.\d{1,2})?$/), z.number().finite()])
  .transform((v) => (typeof v === "number" ? v.toFixed(2) : v));

const UpsertCashAccount = z.object({
  name: z.string().trim().min(1).max(120),
  kind: z.enum(cashAccountKindEnum),
  displayOrder: z.number().int().min(0).max(9999).optional(),
  includedInCashflowTotal: z.boolean().optional(),
  activeFromYear: yearInt,
  activeFromMonth: monthInt,
  activeToYear: yearInt.nullable().optional(),
  activeToMonth: monthInt.nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
});

const PatchCashAccount = UpsertCashAccount.partial();

const UpsertBalancesBody = z.object({
  balances: z
    .array(
      z.object({
        cashAccountId: z.number().int().positive(),
        balance: moneyStr,
      }),
    )
    .max(200),
});

// ---------- GET /cash-accounts ----------

router.get("/cash-accounts", requireAdmin, async (req, res): Promise<void> => {
  const activeOn = req.query.activeOn as string | undefined;
  const rows = await db
    .select()
    .from(cashAccountsTable)
    .orderBy(asc(cashAccountsTable.displayOrder), asc(cashAccountsTable.name));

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

// ---------- POST /cash-accounts (admin) ----------

router.post("/cash-accounts", requireAdmin, async (req, res): Promise<void> => {
  const parsed = UpsertCashAccount.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Dados inválidos", details: parsed.error.flatten() });
    return;
  }
  const [row] = await db.insert(cashAccountsTable).values(parsed.data).returning();
  await audit({
    userId: req.currentUser?.id,
    action: "create",
    entity: "cash_account",
    entityId: row!.id,
    payload: parsed.data,
  });
  res.status(201).json(row);
});

// ---------- PATCH /cash-accounts/:id (admin) ----------

router.patch("/cash-accounts/:id", requireAdmin, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "ID inválido" });
    return;
  }
  const parsed = PatchCashAccount.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Dados inválidos", details: parsed.error.flatten() });
    return;
  }
  const [existing] = await db.select().from(cashAccountsTable).where(eq(cashAccountsTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Conta não encontrada" });
    return;
  }
  const [row] = await db
    .update(cashAccountsTable)
    .set(parsed.data)
    .where(eq(cashAccountsTable.id, id))
    .returning();
  await audit({
    userId: req.currentUser?.id,
    action: "update",
    entity: "cash_account",
    entityId: id,
    payload: { before: existing, after: parsed.data },
  });
  res.json(row);
});

// ---------- GET /cash-balances/:year/:month ----------

router.get("/cash-balances/:year/:month", requireAdmin, async (req, res): Promise<void> => {
  const ym = parseYearMonth(req.params);
  if (!ym) {
    res.status(400).json({ error: "Período inválido" });
    return;
  }
  // Outer-join active accounts with their balance for the period so the UI
  // can render a stable matrix (one row per active account, balance maybe null).
  const accounts = await db
    .select()
    .from(cashAccountsTable)
    .orderBy(asc(cashAccountsTable.displayOrder), asc(cashAccountsTable.name));
  const activeAccounts = accounts.filter((a) => isActiveOn(a, ym.year, ym.month));
  const balanceRows = await db
    .select({
      cashAccountId: cashBalancesTable.cashAccountId,
      balance: cashBalancesTable.balance,
      enteredAt: cashBalancesTable.enteredAt,
      enteredById: cashBalancesTable.enteredBy,
      enteredByName: usersTable.name,
    })
    .from(cashBalancesTable)
    .leftJoin(usersTable, eq(cashBalancesTable.enteredBy, usersTable.id))
    .where(and(eq(cashBalancesTable.year, ym.year), eq(cashBalancesTable.month, ym.month)));
  const byId = new Map(balanceRows.map((b) => [b.cashAccountId, b]));
  const out = activeAccounts.map((a) => {
    const b = byId.get(a.id);
    return {
      cashAccountId: a.id,
      accountName: a.name,
      kind: a.kind,
      includedInCashflowTotal: a.includedInCashflowTotal,
      displayOrder: a.displayOrder,
      balance: b?.balance ?? null,
      enteredAt: b?.enteredAt ?? null,
      enteredByName: b?.enteredByName ?? null,
    };
  });
  res.json({ year: ym.year, month: ym.month, rows: out });
});

// ---------- PUT /cash-balances/:year/:month (admin) ----------

router.put("/cash-balances/:year/:month", requireAdmin, async (req, res): Promise<void> => {
  const ym = parseYearMonth(req.params);
  if (!ym) {
    res.status(400).json({ error: "Período inválido" });
    return;
  }
  const parsed = UpsertBalancesBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Dados inválidos", details: parsed.error.flatten() });
    return;
  }
  // Validate every account is active in this month before writing anything.
  const accountIds = parsed.data.balances.map((b) => b.cashAccountId);
  const accounts = await db.select().from(cashAccountsTable);
  const idMap = new Map(accounts.map((a) => [a.id, a]));
  for (const id of accountIds) {
    const acc = idMap.get(id);
    if (!acc) {
      res.status(400).json({ error: `Conta ${id} não existe` });
      return;
    }
    if (!isActiveOn(acc, ym.year, ym.month)) {
      res.status(400).json({
        error: `A conta "${acc.name}" não está ativa em ${String(ym.month).padStart(2, "0")}/${ym.year}.`,
      });
      return;
    }
  }
  const userId = req.currentUser?.id ?? null;
  let upserted = 0;
  for (const b of parsed.data.balances) {
    await db
      .insert(cashBalancesTable)
      .values({
        cashAccountId: b.cashAccountId,
        year: ym.year,
        month: ym.month,
        balance: b.balance,
        enteredBy: userId,
      })
      .onConflictDoUpdate({
        target: [
          cashBalancesTable.cashAccountId,
          cashBalancesTable.year,
          cashBalancesTable.month,
        ],
        set: { balance: b.balance, enteredBy: userId, enteredAt: new Date() },
      });
    upserted += 1;
  }
  await audit({
    userId,
    action: "upsert",
    entity: "cash_balance",
    entityId: `${ym.year}-${String(ym.month).padStart(2, "0")}`,
    payload: { count: upserted, accountIds },
  });
  res.json({ year: ym.year, month: ym.month, upserted });
});

export default router;
