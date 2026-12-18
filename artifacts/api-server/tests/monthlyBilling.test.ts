import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { and, eq, inArray, like } from "drizzle-orm";
import {
  auditLogTable,
  cashAccountsTable,
  cashBalancesTable,
  cashflowEntriesTable,
  categoryMappingsTable,
  db,
  importsTable,
  investmentPositionsTable,
  investmentProductsTable,
  managerialCategoriesTable,
  monthlyCommentariesTable,
  monthlyBillingsTable,
  periodEventsTable,
  periodsTable,
  reconciliationsTable,
  sourceCategoriesTable,
} from "@workspace/db";
import app from "../src/app";
import {
  deriveMonthlyBillingTotal,
  moneyToCents,
  normalizeMoney,
} from "../src/domain/monthlyBilling";
import { computeCashflowReport } from "../src/lib/cashflowReport";
import { isActiveOn } from "../src/lib/audit";
import { computeTechnicalClosingChecks } from "../src/lib/technicalClosingChecks";

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "";
const VIEWER_PASSWORD = process.env.VIEWER_PASSWORD ?? "";
const TEST_YEAR = 2090;
const TEST_MONTH = 9;
const ENTITY_ID = `${TEST_YEAR}-${String(TEST_MONTH).padStart(2, "0")}`;
const ADMIN_URL = `/api/faturamento/${TEST_YEAR}/${TEST_MONTH}`;
const VIEWER_URL = `/api/dashboard/${TEST_YEAR}/${TEST_MONTH}/faturamento`;
const FIXTURE_PREFIX = "BILLING-TEST";
const FIXTURE_SOURCE_PATH = "__BILLING_TEST__ > Faturamento Isolation";
const BILLING_GATE_WORDING = /billing|faturamento/i;

let adminCookie = "";
let viewerCookie = "";
let adminUserId = 0;

function nestedKeys(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(nestedKeys);
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, nestedValue]) => [
    key,
    ...nestedKeys(nestedValue),
  ]);
}

function checkMessages(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(checkMessages);
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, nestedValue]) =>
    key === "message" && typeof nestedValue === "string"
      ? [nestedValue]
      : checkMessages(nestedValue),
  );
}

async function login(email: string, password: string): Promise<string> {
  const response = await request(app)
    .post("/api/auth/login")
    .set("Content-Type", "application/json")
    .send({ email, password });
  expect(response.status).toBe(200);
  const setCookie = response.headers["set-cookie"];
  const cookies: string[] = Array.isArray(setCookie)
    ? setCookie
    : [setCookie as unknown as string];
  const sid = cookies.find((cookie) => cookie.startsWith("demo.sid="));
  if (!sid) throw new Error("no session cookie");
  return sid.split(";")[0]!;
}

async function cleanup(): Promise<void> {
  await db
    .delete(auditLogTable)
    .where(
      and(
        eq(auditLogTable.entity, "monthly_billing"),
        eq(auditLogTable.entityId, ENTITY_ID),
      ),
    );
  await db
    .delete(auditLogTable)
    .where(
      and(
        eq(auditLogTable.entity, "period"),
        eq(auditLogTable.entityId, ENTITY_ID),
      ),
    );
  await db
    .delete(auditLogTable)
    .where(
      and(
        eq(auditLogTable.entity, "reconciliation"),
        eq(auditLogTable.entityId, ENTITY_ID),
      ),
    );
  await db
    .delete(reconciliationsTable)
    .where(
      and(
        eq(reconciliationsTable.year, TEST_YEAR),
        eq(reconciliationsTable.month, TEST_MONTH),
      ),
    );
  await db
    .delete(monthlyBillingsTable)
    .where(
      and(
        eq(monthlyBillingsTable.year, TEST_YEAR),
        eq(monthlyBillingsTable.month, TEST_MONTH),
      ),
    );
  await db
    .delete(cashBalancesTable)
    .where(
      and(
        eq(cashBalancesTable.year, TEST_YEAR),
        eq(cashBalancesTable.month, TEST_MONTH),
      ),
    );
  await db
    .delete(investmentPositionsTable)
    .where(
      and(
        eq(investmentPositionsTable.year, TEST_YEAR),
        eq(investmentPositionsTable.month, TEST_MONTH),
      ),
    );
  await db
    .delete(cashAccountsTable)
    .where(like(cashAccountsTable.name, `${FIXTURE_PREFIX}%`));
  await db
    .delete(importsTable)
    .where(like(importsTable.originalFilename, `${FIXTURE_PREFIX}%`));
  // The mapping FK is RESTRICT: remove fixture mappings before the source.
  await db
    .delete(categoryMappingsTable)
    .where(
      inArray(
        categoryMappingsTable.sourceCategoryId,
        db
          .select({ id: sourceCategoriesTable.id })
          .from(sourceCategoriesTable)
          .where(eq(sourceCategoriesTable.rawPath, FIXTURE_SOURCE_PATH)),
      ),
    );
  await db
    .delete(sourceCategoriesTable)
    .where(eq(sourceCategoriesTable.rawPath, FIXTURE_SOURCE_PATH));
  await db
    .delete(periodEventsTable)
    .where(
      and(
        eq(periodEventsTable.year, TEST_YEAR),
        eq(periodEventsTable.month, TEST_MONTH),
      ),
    );
  await db
    .delete(monthlyCommentariesTable)
    .where(
      and(
        eq(monthlyCommentariesTable.year, TEST_YEAR),
        eq(monthlyCommentariesTable.month, TEST_MONTH),
      ),
    );
  await db
    .delete(periodsTable)
    .where(
      and(
        eq(periodsTable.year, TEST_YEAR),
        eq(periodsTable.month, TEST_MONTH),
      ),
    );
}

async function save(servicos: string, produtos: string) {
  return request(app)
    .put(ADMIN_URL)
    .set("Cookie", adminCookie)
    .send({ servicos, produtos });
}

async function zeroPreexistingActiveCashAccounts(): Promise<void> {
  const accounts = await db.select().from(cashAccountsTable);
  const activeIncluded = accounts.filter(
    (account) =>
      account.includedInCashflowTotal &&
      isActiveOn(account, TEST_YEAR, TEST_MONTH) &&
      !account.name.startsWith(FIXTURE_PREFIX),
  );
  for (const account of activeIncluded) {
    await db
      .insert(cashBalancesTable)
      .values({
        cashAccountId: account.id,
        year: TEST_YEAR,
        month: TEST_MONTH,
        balance: "0.00",
        enteredBy: adminUserId,
      })
      .onConflictDoUpdate({
        target: [
          cashBalancesTable.cashAccountId,
          cashBalancesTable.year,
          cashBalancesTable.month,
        ],
        set: { balance: "0.00", enteredBy: adminUserId },
      });
  }
}

async function zeroPreexistingActiveInvestmentProducts(): Promise<void> {
  const products = await db.select().from(investmentProductsTable);
  const activeProducts = products.filter((product) =>
    isActiveOn(product, TEST_YEAR, TEST_MONTH),
  );
  for (const product of activeProducts) {
    await db
      .insert(investmentPositionsTable)
      .values({
        investmentProductId: product.id,
        year: TEST_YEAR,
        month: TEST_MONTH,
        grossValue: "0.00",
        irProvision: "0.00",
        netValue: "0.00",
        monthYield: "0.00",
        enteredBy: adminUserId,
      })
      .onConflictDoUpdate({
        target: [
          investmentPositionsTable.investmentProductId,
          investmentPositionsTable.year,
          investmentPositionsTable.month,
        ],
        set: {
          grossValue: "0.00",
          irProvision: "0.00",
          netValue: "0.00",
          monthYield: "0.00",
          enteredBy: adminUserId,
        },
      });
  }
}

beforeAll(async () => {
  if (!ADMIN_PASSWORD || !VIEWER_PASSWORD) {
    throw new Error("ADMIN_PASSWORD and VIEWER_PASSWORD must be set");
  }
  adminCookie = await login("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
  viewerCookie = await login("demo-socio@atlas-exemplo.com.br", VIEWER_PASSWORD);
  const me = await request(app).get("/api/auth/me").set("Cookie", adminCookie);
  adminUserId = me.body.id as number;
  await cleanup();
});

afterAll(async () => {
  await cleanup();
});

describe("monthly billing domain money math", () => {
  it("normalizes and sums decimal values using integer cents", () => {
    expect(moneyToCents("0.01")).toBe(1n);
    expect(normalizeMoney("1234567890123.4")).toBe("1234567890123.40");
    expect(deriveMonthlyBillingTotal("0.10", "0.20")).toBe("0.30");
    expect(
      deriveMonthlyBillingTotal("9999999999999.99", "0.01"),
    ).toBe("10000000000000.00");
  });

  it("rejects invalid precision and negative values", () => {
    expect(() => moneyToCents("-0.01")).toThrow("Valor monetário inválido");
    expect(() => moneyToCents("1.001")).toThrow("Valor monetário inválido");
  });
});

describe("monthly billing admin API", () => {
  it.each([["", "0.00"], ["0.00", ""], [" ", "0.00"], ["", ""]])(
    "rejects empty fields (%j, %j) with the explicit-zero hint",
    async (servicos, produtos) => {
      const response = await save(servicos!, produtos!);
      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: "Informe Serviços e Produtos (use 0,00 quando não houver)." });
    },
  );
  it("enforces admin RBAC for read and write", async () => {
    const viewerRead = await request(app).get(ADMIN_URL).set("Cookie", viewerCookie);
    const viewerWrite = await request(app)
      .put(ADMIN_URL)
      .set("Cookie", viewerCookie)
      .send({ servicos: "1.00", produtos: "2.00" });
    const anonymousRead = await request(app).get(ADMIN_URL);
    const anonymousWrite = await request(app)
      .put(ADMIN_URL)
      .send({ servicos: "1.00", produtos: "2.00" });

    expect(viewerRead.status).toBe(403);
    expect(viewerWrite.status).toBe(403);
    expect(anonymousRead.status).toBe(401);
    expect(anonymousWrite.status).toBe(401);
  });

  it("rejects invalid periods, negatives, excess precision and extra fields", async () => {
    const fractional = await request(app)
      .put(`/api/faturamento/${TEST_YEAR}/9.5`)
      .set("Cookie", adminCookie)
      .send({ servicos: "1.00", produtos: "2.00" });
    const negative = await save("-1.00", "2.00");
    const excessPrecision = await save("1.001", "2.00");
    const extra = await request(app)
      .put(ADMIN_URL)
      .set("Cookie", adminCookie)
      .send({ servicos: "1.00", produtos: "2.00", total: "3.00" });

    expect(fractional.status).toBe(400);
    expect(fractional.body).toEqual({ error: "Período inválido" });
    expect(negative.status).toBe(400);
    expect(excessPrecision.status).toBe(400);
    expect(extra.status).toBe(400);
  });

  it("upserts the same competência without duplicates and derives total", async () => {
    await cleanup();
    const created = await save("100.1", "20.25");
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({
      year: TEST_YEAR,
      month: TEST_MONTH,
      servicos: "100.10",
      produtos: "20.25",
      total: "120.35",
      updatedBy: adminUserId,
    });

    const updated = await save("7.00", "8.99");
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({
      servicos: "7.00",
      produtos: "8.99",
      total: "15.99",
      updatedBy: adminUserId,
    });

    const rows = await db
      .select()
      .from(monthlyBillingsTable)
      .where(
        and(
          eq(monthlyBillingsTable.year, TEST_YEAR),
          eq(monthlyBillingsTable.month, TEST_MONTH),
        ),
      );
    expect(rows).toHaveLength(1);

    const read = await request(app).get(ADMIN_URL).set("Cookie", adminCookie);
    expect(read.status).toBe(200);
    expect(read.body.total).toBe("15.99");

    const audits = await db
      .select()
      .from(auditLogTable)
      .where(
        and(
          eq(auditLogTable.entity, "monthly_billing"),
          eq(auditLogTable.entityId, ENTITY_ID),
        ),
      );
    expect(audits).toHaveLength(2);
    expect(audits.every((row) => row.action === "upsert")).toBe(true);
  });
});

describe("published-only viewer billing API", () => {
  it("requires auth and remains dark until the period is published", async () => {
    await cleanup();
    await save("10.00", "5.00");

    const anonymous = await request(app).get(VIEWER_URL);
    const unknownPeriod = await request(app)
      .get(VIEWER_URL)
      .set("Cookie", viewerCookie);
    expect(anonymous.status).toBe(401);
    expect(unknownPeriod.status).toBe(404);

    await db.insert(periodsTable).values({
      year: TEST_YEAR,
      month: TEST_MONTH,
      state: "validated",
    });
    const validated = await request(app)
      .get(VIEWER_URL)
      .set("Cookie", viewerCookie);
    expect(validated.status).toBe(404);
  });

  it("returns only the public whitelist for a published period", async () => {
    await cleanup();
    await save("1000.01", "500.02");
    await db.insert(periodsTable).values({
      year: TEST_YEAR,
      month: TEST_MONTH,
      state: "published",
      publishedBy: adminUserId,
      publishedAt: new Date("2090-10-01T12:00:00Z"),
    });

    const response = await request(app)
      .get(VIEWER_URL)
      .set("Cookie", viewerCookie);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      year: TEST_YEAR,
      month: TEST_MONTH,
      servicos: "1000.01",
      produtos: "500.02",
      total: "1500.03",
    });
    expect(Object.keys(response.body).sort()).toEqual(
      ["month", "produtos", "servicos", "total", "year"].sort(),
    );
  });
});

describe("monthly billing financial isolation", () => {
  it("requires billing for Validate and rechecks it for Publish without changing the other gates", async () => {
    await cleanup();
    await zeroPreexistingActiveCashAccounts();
    await zeroPreexistingActiveInvestmentProducts();
    const [account] = await db
      .insert(cashAccountsTable)
      .values({
        name: `${FIXTURE_PREFIX} Gate`,
        kind: "bank",
        includedInCashflowTotal: true,
        activeFromYear: TEST_YEAR,
        activeFromMonth: TEST_MONTH,
        activeToYear: TEST_YEAR,
        activeToMonth: TEST_MONTH,
      })
      .returning({ id: cashAccountsTable.id });
    await db.insert(cashBalancesTable).values({
      cashAccountId: account!.id,
      year: TEST_YEAR,
      month: TEST_MONTH,
      balance: "500.00",
      enteredBy: adminUserId,
    });
    await db.insert(importsTable).values({
      kind: "cashflow_csv",
      originalFilename: `${FIXTURE_PREFIX}-gate-${TEST_YEAR}-${TEST_MONTH}.csv`,
      fileHash: `${FIXTURE_PREFIX}-gate-${TEST_YEAR}-${TEST_MONTH}`,
      bytes: 1,
      rowCount: 0,
      status: "success",
      coveredPeriods: [{ year: TEST_YEAR, month: TEST_MONTH }],
      rawPayload: {
        parsed: {
          monthlyTotals: [
            {
              year: TEST_YEAR,
              month: TEST_MONTH,
              saldoInicialCaixa: "500.00",
              saldoFinalCaixa: "500.00",
            },
          ],
        },
      },
    });

    const billingBefore = await db
      .select()
      .from(monthlyBillingsTable)
      .where(
        and(
          eq(monthlyBillingsTable.year, TEST_YEAR),
          eq(monthlyBillingsTable.month, TEST_MONTH),
        ),
      );
    expect(billingBefore).toHaveLength(0);

    const missing = await computeTechnicalClosingChecks(TEST_YEAR, TEST_MONTH);
    expect(missing.allOk).toBe(false);
    expect(missing.checks.billing).toEqual({
      pass: false,
      message: `Informe o faturamento (Serviços e Produtos) de 09/${TEST_YEAR} antes de validar.`,
    });
    const rejected = await request(app)
      .post(`/api/closing/${TEST_YEAR}/${TEST_MONTH}/validate`).set("Cookie", adminCookie);
    expect(rejected.status).toBe(422);
    expect(rejected.body.checks.billing).toEqual(missing.checks.billing);
    for (const [key, check] of Object.entries(missing.checks)) {
      if (key !== "billing") expect(check.pass).toBe(true);
    }
    const zero = await save("0.00", "0.00");
    expect(zero.status).toBe(200);
    const filled = await computeTechnicalClosingChecks(TEST_YEAR, TEST_MONTH);
    expect(filled.allOk).toBe(true);
    expect(filled.checks.billing).toEqual({
      pass: true, message: "Faturamento informado: R$ 0,00 (Serviços R$ 0,00 + Produtos R$ 0,00).",
    });
    const validate = await request(app)
      .post(`/api/closing/${TEST_YEAR}/${TEST_MONTH}/validate`)
      .set("Cookie", adminCookie);
    expect(validate.status).toBe(200);
    expect(validate.body.state).toBe("validated");
    expect(Object.keys(validate.body.checks).sort()).toEqual(
      [
        "balanceIdentity",
        "billing",
        "cashBalances",
        "cashflow",
        "investments",
        "mappings",
        "reconciliation",
      ].sort(),
    );
    expect(
      nestedKeys(validate.body.checks).filter((key) =>
        BILLING_GATE_WORDING.test(key),
      ),
    ).toEqual(["billing"]);
    expect(
      checkMessages(validate.body.checks).filter((message) =>
        BILLING_GATE_WORDING.test(message),
      ),
    ).toEqual([filled.checks.billing.message]);

    await db.insert(monthlyCommentariesTable).values({
      year: TEST_YEAR,
      month: TEST_MONTH,
      publishedCommentary: "Comentário técnico de teste.",
      status: "published",
      publishedBy: adminUserId,
      publishedAt: new Date("2090-10-01T12:00:00Z"),
    });
    await db.delete(monthlyBillingsTable).where(and(eq(monthlyBillingsTable.year, TEST_YEAR), eq(monthlyBillingsTable.month, TEST_MONTH)));
    const rejectedPublish = await request(app)
      .post(`/api/closing/${TEST_YEAR}/${TEST_MONTH}/publish`).set("Cookie", adminCookie);
    expect(rejectedPublish.status).toBe(422);
    expect(rejectedPublish.body.state).toBe("validated");
    expect(rejectedPublish.body.checks.billing).toEqual(missing.checks.billing);
    const nonzero = await save("1234.50", "10.25");
    expect(nonzero.status).toBe(200);
    const nonzeroChecks = await computeTechnicalClosingChecks(TEST_YEAR, TEST_MONTH);
    expect(nonzeroChecks.allOk).toBe(true);
    expect(nonzeroChecks.checks.billing).toEqual({
      pass: true, message: "Faturamento informado: R$ 1.244,75 (Serviços R$ 1.234,50 + Produtos R$ 10,25).",
    });
    const publish = await request(app)
      .post(`/api/closing/${TEST_YEAR}/${TEST_MONTH}/publish`)
      .set("Cookie", adminCookie);
    expect(publish.status).toBe(200);
    expect(publish.body.state).toBe("published");
    expect(Object.keys(publish.body.checks).sort()).toEqual(
      [
        "balanceIdentity",
        "billing",
        "cashBalances",
        "cashflow",
        "commentary",
        "investments",
        "mappings",
        "reconciliation",
      ].sort(),
    );
    expect(publish.body.checks.commentary).toEqual({
      pass: true,
      message: "Comentário analítico do mês publicado.",
    });
    expect(
      nestedKeys(publish.body.checks).filter((key) =>
        BILLING_GATE_WORDING.test(key),
      ),
    ).toEqual(["billing"]);
    expect(
      checkMessages(publish.body.checks).filter((message) =>
        BILLING_GATE_WORDING.test(message),
      ),
    ).toEqual([nonzeroChecks.checks.billing.message]);

    const billingAfter = await db
      .select()
      .from(monthlyBillingsTable)
      .where(
        and(
          eq(monthlyBillingsTable.year, TEST_YEAR),
          eq(monthlyBillingsTable.month, TEST_MONTH),
        ),
      );
    expect(billingAfter).toHaveLength(1);
  });

  it("does not alter reconciliation or the existing operating-result aggregation", async () => {
    await cleanup();
    await zeroPreexistingActiveCashAccounts();
    const [account] = await db
      .insert(cashAccountsTable)
      .values({
        name: `${FIXTURE_PREFIX} Conta`,
        kind: "bank",
        includedInCashflowTotal: true,
        activeFromYear: TEST_YEAR,
        activeFromMonth: TEST_MONTH,
        activeToYear: TEST_YEAR,
        activeToMonth: TEST_MONTH,
      })
      .returning({ id: cashAccountsTable.id });
    await db.insert(cashBalancesTable).values({
      cashAccountId: account!.id,
      year: TEST_YEAR,
      month: TEST_MONTH,
      balance: "100.00",
      enteredBy: adminUserId,
    });
    const [cashflowImport] = await db
      .insert(importsTable)
      .values({
      kind: "cashflow_csv",
      originalFilename: `${FIXTURE_PREFIX}-${TEST_YEAR}-${TEST_MONTH}.csv`,
      fileHash: `${FIXTURE_PREFIX}-${TEST_YEAR}-${TEST_MONTH}`,
      bytes: 1,
      rowCount: 0,
      status: "success",
      coveredPeriods: [{ year: TEST_YEAR, month: TEST_MONTH }],
      rawPayload: {
        parsed: {
          monthlyTotals: [
            { year: TEST_YEAR, month: TEST_MONTH, saldoFinalCaixa: "100.00" },
          ],
        },
      },
      })
      .returning({ id: importsTable.id });
    const [sourceCategory] = await db
      .insert(sourceCategoriesTable)
      .values({
        rawName: "Faturamento Isolation",
        rawPath: FIXTURE_SOURCE_PATH,
        normalizedName: "faturamento isolation",
      })
      .returning({ id: sourceCategoriesTable.id });
    const [revenueCategory] = await db
      .select({ id: managerialCategoriesTable.id })
      .from(managerialCategoriesTable)
      .where(eq(managerialCategoriesTable.code, "RECEITA"));
    expect(revenueCategory).toBeDefined();
    await db.insert(categoryMappingsTable).values({
      sourceCategoryId: sourceCategory!.id,
      managerialCategoryId: revenueCategory!.id,
      validFromYear: TEST_YEAR,
      validFromMonth: TEST_MONTH,
      mappedBy: adminUserId,
    });
    await db.insert(cashflowEntriesTable).values({
      importId: cashflowImport!.id,
      sourceCategoryId: sourceCategory!.id,
      year: TEST_YEAR,
      month: TEST_MONTH,
      amount: "42.50",
      isCurrent: true,
    });

    const reconciliationBefore = await request(app)
      .get(`/api/reconciliations/${TEST_YEAR}/${TEST_MONTH}`)
      .set("Cookie", adminCookie);
    expect(reconciliationBefore.status).toBe(200);
    expect(reconciliationBefore.body.difference).toBe("0.00");
    const cashflowBefore = await computeCashflowReport(TEST_YEAR, TEST_MONTH);
    expect(cashflowBefore.operatingSummary.resultadoOperacional).toBe(42.5);

    const billing = await save("987654321.09", "123456789.01");
    expect(billing.status).toBe(200);

    const reconciliationAfter = await request(app)
      .get(`/api/reconciliations/${TEST_YEAR}/${TEST_MONTH}`)
      .set("Cookie", adminCookie);
    const cashflowAfter = await computeCashflowReport(TEST_YEAR, TEST_MONTH);

    expect(reconciliationAfter.status).toBe(200);
    expect(reconciliationAfter.body.difference).toBe(
      reconciliationBefore.body.difference,
    );
    expect(reconciliationAfter.body.manualCashTotal).toBe(
      reconciliationBefore.body.manualCashTotal,
    );
    expect(reconciliationAfter.body.status).toBe(reconciliationBefore.body.status);
    expect(cashflowAfter.operatingSummary.resultadoOperacional).toBe(
      cashflowBefore.operatingSummary.resultadoOperacional,
    );
  });
});