import { Router, type IRouter } from "express";
import { and, eq } from "drizzle-orm";
import { db, monthlyBillingsTable, periodsTable } from "@workspace/db";
import {
  GetDashboardMonthlyBillingParams,
  GetDashboardMonthlyBillingResponse,
  GetMonthlyBillingParams,
  GetMonthlyBillingResponse,
  SaveMonthlyBillingBody,
  SaveMonthlyBillingParams,
  SaveMonthlyBillingResponse,
} from "@workspace/api-zod";
import { deriveMonthlyBillingTotal, normalizeMoney } from "../domain/monthlyBilling";
import { audit } from "../lib/audit";
import { requireAdmin, requireAuth } from "../middlewares/auth";

const router: IRouter = Router();

function hasIntegerPeriod(params: { year: number; month: number }): boolean {
  return Number.isInteger(params.year) && Number.isInteger(params.month);
}

function withTotal<T extends { servicos: string; produtos: string }>(row: T) {
  return {
    ...row,
    total: deriveMonthlyBillingTotal(row.servicos, row.produtos),
  };
}

router.get(
  "/faturamento/:year/:month",
  requireAdmin,
  async (req, res): Promise<void> => {
    const params = GetMonthlyBillingParams.safeParse(req.params);
    if (!params.success || !hasIntegerPeriod(params.data)) {
      res.status(400).json({ error: "Período inválido" });
      return;
    }
    const { year, month } = params.data;

    const [row] = await db
      .select()
      .from(monthlyBillingsTable)
      .where(
        and(
          eq(monthlyBillingsTable.year, year),
          eq(monthlyBillingsTable.month, month),
        ),
      );

    if (!row) {
      res.status(404).json({ error: "Faturamento não preenchido para este período." });
      return;
    }

    res.json(GetMonthlyBillingResponse.parse(withTotal(row)));
  },
);

router.put(
  "/faturamento/:year/:month",
  requireAdmin,
  async (req, res): Promise<void> => {
    const params = SaveMonthlyBillingParams.safeParse(req.params);
    if (!params.success || !hasIntegerPeriod(params.data)) {
      res.status(400).json({ error: "Período inválido" });
      return;
    }
    const body = SaveMonthlyBillingBody.strict().safeParse(req.body);
    if (!body.success) {
      const emptyField = ["servicos", "produtos"].some((key) =>
        typeof req.body?.[key] === "string" && req.body[key].trim() === "",
      );
      res.status(400).json({ error: emptyField
        ? "Informe Serviços e Produtos (use 0,00 quando não houver)."
        : "Corpo da requisição inválido" });
      return;
    }

    const { year, month } = params.data;
    const servicos = normalizeMoney(body.data.servicos);
    const produtos = normalizeMoney(body.data.produtos);
    const updatedBy = req.currentUser!.id;

    const [row] = await db
      .insert(monthlyBillingsTable)
      .values({ year, month, servicos, produtos, updatedBy })
      .onConflictDoUpdate({
        target: [monthlyBillingsTable.year, monthlyBillingsTable.month],
        set: {
          servicos,
          produtos,
          updatedBy,
          updatedAt: new Date(),
        },
      })
      .returning();

    await audit({
      userId: updatedBy,
      action: "upsert",
      entity: "monthly_billing",
      entityId: `${year}-${String(month).padStart(2, "0")}`,
      payload: { servicos, produtos },
    });

    res.json(SaveMonthlyBillingResponse.parse(withTotal(row!)));
  },
);

router.get(
  "/dashboard/:year/:month/faturamento",
  requireAuth,
  async (req, res): Promise<void> => {
    const params = GetDashboardMonthlyBillingParams.safeParse(req.params);
    if (!params.success || !hasIntegerPeriod(params.data)) {
      res.status(400).json({ error: "Período inválido" });
      return;
    }
    const { year, month } = params.data;

    const [period] = await db
      .select({ state: periodsTable.state })
      .from(periodsTable)
      .where(and(eq(periodsTable.year, year), eq(periodsTable.month, month)));

    if (!period || period.state !== "published") {
      res.status(404).json({ error: "Faturamento ainda não publicado para este período." });
      return;
    }

    const [row] = await db
      .select({
        year: monthlyBillingsTable.year,
        month: monthlyBillingsTable.month,
        servicos: monthlyBillingsTable.servicos,
        produtos: monthlyBillingsTable.produtos,
      })
      .from(monthlyBillingsTable)
      .where(
        and(
          eq(monthlyBillingsTable.year, year),
          eq(monthlyBillingsTable.month, month),
        ),
      );

    if (!row) {
      res.status(404).json({ error: "Faturamento não preenchido para este período." });
      return;
    }

    res.json(GetDashboardMonthlyBillingResponse.parse(withTotal(row)));
  },
);

export default router;