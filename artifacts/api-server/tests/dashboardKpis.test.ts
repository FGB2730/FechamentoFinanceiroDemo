import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { and, eq, inArray, like } from "drizzle-orm";
import {
  cashAccountsTable,
  cashBalancesTable,
  cashflowEntriesTable,
  categoryMappingsTable,
  db,
  importsTable,
  investmentBanksTable,
  investmentPositionsTable,
  investmentProductsTable,
  managerialCategoriesTable,
  manualReceivableAdjustmentsTable,
  monthlyBillingsTable,
  periodsTable,
  receivableEntriesTable,
  sourceCategoriesTable,
} from "@workspace/db";
import app from "../src/app";
import { isActiveOn } from "../src/lib/audit";
import { computeCashflowReport } from "../src/lib/cashflowReport";
import { computeReconciliation } from "../src/lib/closingChecks";
import { buildInvestmentSummary } from "../src/lib/investmentSummary";

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "";
const VIEWER_PASSWORD = process.env.VIEWER_PASSWORD ?? "";
const SELECTED_YEAR = 2088;
const PRIOR_YEAR = 2087;
const SELECTED_MONTH = 4;
const MOM_MONTH = 3;
const PENDING_BILLING_MONTH = 6;
const PREFIX = "DASH-KPI-TEST";
const TEST_YEARS = [PRIOR_YEAR, SELECTED_YEAR];
const KPI_URL = `/api/dashboard/${SELECTED_YEAR}/${SELECTED_MONTH}/kpis`;

let adminCookie = "";
let viewerCookie = "";
let adminUserId = 0;
let fixtureAccountId = 0;
let fixtureProductId = 0;

type PeriodFixture = {
  year: number;
  month: number;
  cashBalance: string;
  investmentGross: string;
  investmentIr: string;
  billing?: { servicos: string; produtos: string };
  entries: Record<string, string>;
};

const yoyFixture: PeriodFixture = {
  year: PRIOR_YEAR,
  month: SELECTED_MONTH,
  cashBalance: "800.00",
  investmentGross: "205.00",
  investmentIr: "5.00",
  billing: { servicos: "700.00", produtos: "300.00" },
  entries: {
    RECEITA: "600.00",
    CPV: "-100.00",
    DESP_ADM: "-100.00",
    RECEITA_FIN: "10.00",
    DESP_FIN: "-4.00",
    DESP_OUT: "-6.00",
    DISTRIB: "-10.00",
    CAPEX: "-10.00",
    MOV_INV: "-10.00",
    TRANSF: "10.00",
    EMP_FIN: "10.00",
    IMP_GAN: "-10.00",
  },
};

const momFixture: PeriodFixture = {
  year: SELECTED_YEAR,
  month: MOM_MONTH,
  cashBalance: "800.00",
  investmentGross: "315.00",
  investmentIr: "15.00",
  billing: { servicos: "800.00", produtos: "400.00" },
  entries: {
    RECEITA: "800.00",
    CPV: "-100.00",
    DESP_ADM: "-100.00",
    RECEITA_FIN: "20.00",
    DESP_FIN: "-5.00",
    DESP_OUT: "-5.00",
    DISTRIB: "-10.00",
    CAPEX: "-10.00",
    MOV_INV: "-10.00",
    TRANSF: "10.00",
    EMP_FIN: "10.00",
    IMP_GAN: "-10.00",
  },
};

const selectedFixture: PeriodFixture = {
  year: SELECTED_YEAR,
  month: SELECTED_MONTH,
  cashBalance: "1200.00",
  investmentGross: "420.00",
  investmentIr: "20.00",
  billing: { servicos: "1000.00", produtos: "500.00" },
  entries: {
    RECEITA: "1000.00",
    CPV: "-200.00",
    DESP_ADM: "-100.00",
    IMP_ISS: "-41.00",
    PESS_FUNC_SAL: "-53.00",
    SOCIOS: "-31.00",
    RECEITA_FIN: "30.00",
    DESP_FIN: "-5.00",
    DESP_OUT: "-7.00",
    DISTRIB: "-11.00",
    CAPEX: "-13.00",
    MOV_INV: "-17.00",
    TRANSF: "19.00",
    EMP_FIN: "23.00",
    IMP_GAN: "-29.00",
  },
};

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
    .delete(cashBalancesTable)
    .where(inArray(cashBalancesTable.year, TEST_YEARS));
  await db
    .delete(investmentPositionsTable)
    .where(inArray(investmentPositionsTable.year, TEST_YEARS));
  await db
    .delete(monthlyBillingsTable)
    .where(inArray(monthlyBillingsTable.year, TEST_YEARS));
  await db
    .delete(manualReceivableAdjustmentsTable)
    .where(like(manualReceivableAdjustmentsTable.description, `${PREFIX}%`));
  await db.delete(periodsTable).where(inArray(periodsTable.year, TEST_YEARS));
  await db
    .delete(importsTable)
    .where(like(importsTable.originalFilename, `${PREFIX}%`));
  // The mapping FK is RESTRICT: remove fixture mappings before the sources.
  await db
    .delete(categoryMappingsTable)
    .where(
      inArray(
        categoryMappingsTable.sourceCategoryId,
        db
          .select({ id: sourceCategoriesTable.id })
          .from(sourceCategoriesTable)
          .where(like(sourceCategoriesTable.rawPath, `${PREFIX}%`)),
      ),
    );
  await db
    .delete(sourceCategoriesTable)
    .where(like(sourceCategoriesTable.rawPath, `${PREFIX}%`));
  await db
    .delete(cashAccountsTable)
    .where(like(cashAccountsTable.name, `${PREFIX}%`));
  await db
    .delete(investmentProductsTable)
    .where(like(investmentProductsTable.name, `${PREFIX}%`));
  await db
    .delete(investmentBanksTable)
    .where(like(investmentBanksTable.name, `${PREFIX}%`));
}

async function seedCashBalances(
  year: number,
  month: number,
  fixtureBalance: string,
) {
  const accounts = await db.select().from(cashAccountsTable);
  for (const account of accounts.filter(
    (candidate) =>
      candidate.includedInCashflowTotal &&
      isActiveOn(candidate, year, month),
  )) {
    await db
      .insert(cashBalancesTable)
      .values({
        cashAccountId: account.id,
        year,
        month,
        balance:
          account.id === fixtureAccountId ? fixtureBalance : "0.00",
        enteredBy: adminUserId,
      })
      .onConflictDoUpdate({
        target: [
          cashBalancesTable.cashAccountId,
          cashBalancesTable.year,
          cashBalancesTable.month,
        ],
        set: {
          balance:
            account.id === fixtureAccountId ? fixtureBalance : "0.00",
          enteredBy: adminUserId,
        },
      });
  }
}

async function seedInvestmentPositions(fixture: PeriodFixture) {
  const products = await db.select().from(investmentProductsTable);
  for (const product of products.filter((candidate) =>
    isActiveOn(candidate, fixture.year, fixture.month),
  )) {
    const isFixture = product.id === fixtureProductId;
    const grossValue = isFixture ? fixture.investmentGross : "0.00";
    const irProvision = isFixture ? fixture.investmentIr : "0.00";
    const netValue = isFixture
      ? (
          Number(fixture.investmentGross) -
          Number(fixture.investmentIr)
        ).toFixed(2)
      : "0.00";
    await db
      .insert(investmentPositionsTable)
      .values({
        investmentProductId: product.id,
        year: fixture.year,
        month: fixture.month,
        grossValue,
        irProvision,
        netValue,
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
          grossValue,
          irProvision,
          netValue,
          monthYield: "0.00",
          enteredBy: adminUserId,
        },
      });
  }
}

async function seedCashflow(fixture: PeriodFixture) {
  const cashGeneration = Object.values(fixture.entries).reduce(
    (total, amount) => total + Number(amount),
    0,
  );
  const openingCashBalance = (
    Number(fixture.cashBalance) - cashGeneration
  ).toFixed(2);
  const [cashflowImport] = await db
    .insert(importsTable)
    .values({
      kind: "cashflow_csv",
      originalFilename: `${PREFIX}-${fixture.year}-${fixture.month}.csv`,
      fileHash: `${PREFIX}-${fixture.year}-${fixture.month}`,
      bytes: 1,
      rowCount: Object.keys(fixture.entries).length,
      status: "success",
      coveredPeriods: [{ year: fixture.year, month: fixture.month }],
      rawPayload: {
        parsed: {
          monthlyTotals: [
            {
              year: fixture.year,
              month: fixture.month,
              saldoFinalCaixa: fixture.cashBalance,
              saldoInicialCaixa: openingCashBalance,
            },
          ],
        },
      },
    })
    .returning({ id: importsTable.id });

  const codes = Object.keys(fixture.entries);
  const categories = await db
    .select({
      id: managerialCategoriesTable.id,
      code: managerialCategoriesTable.code,
    })
    .from(managerialCategoriesTable)
    .where(inArray(managerialCategoriesTable.code, codes));
  expect(categories).toHaveLength(codes.length);

  for (const category of categories) {
    const [source] = await db
      .insert(sourceCategoriesTable)
      .values({
        rawName: `${PREFIX} ${category.code}`,
        rawPath: `${PREFIX}-${fixture.year}-${fixture.month}-${category.code}`,
        normalizedName: `${PREFIX.toLowerCase()}-${category.code.toLowerCase()}`,
      })
      .returning({ id: sourceCategoriesTable.id });
    await db.insert(categoryMappingsTable).values({
      sourceCategoryId: source!.id,
      managerialCategoryId: category.id,
      validFromYear: PRIOR_YEAR,
      validFromMonth: 1,
      mappedBy: adminUserId,
    });
    await db.insert(cashflowEntriesTable).values({
      importId: cashflowImport!.id,
      sourceCategoryId: source!.id,
      year: fixture.year,
      month: fixture.month,
      amount: fixture.entries[category.code]!,
      isCurrent: true,
    });
  }
}

async function seedPeriodFixture(fixture: PeriodFixture) {
  await seedCashBalances(
    fixture.year,
    fixture.month,
    fixture.cashBalance,
  );
  await seedInvestmentPositions(fixture);
  await seedCashflow(fixture);
  if (fixture.billing) {
    await db.insert(monthlyBillingsTable).values({
      year: fixture.year,
      month: fixture.month,
      servicos: fixture.billing.servicos,
      produtos: fixture.billing.produtos,
      updatedBy: adminUserId,
    });
  }
}

async function seedReceivablesHistory() {
  const names = {
    zero: `${PREFIX}-receivables-zero.xlsx`,
    mom: `${PREFIX}-receivables-mom.xlsx`,
    selectedOld: `${PREFIX}-receivables-selected-old.xlsx`,
    selected: `${PREFIX}-receivables-selected.xlsx`,
    unpublished: `${PREFIX}-receivables-unpublished.xlsx`,
  };
  const imports = await db
    .insert(importsTable)
    .values([
      {
        kind: "receivables_xlsx",
        originalFilename: names.zero,
        fileHash: `${PREFIX}-receivables-zero`,
        bytes: 1,
        rowCount: 1,
        importedAt: new Date("2088-02-01T10:00:00Z"),
        status: "success",
        referenceDate: "2088-02-01",
      },
      {
        kind: "receivables_xlsx",
        originalFilename: names.mom,
        fileHash: `${PREFIX}-receivables-mom`,
        bytes: 1,
        rowCount: 1,
        importedAt: new Date("2088-04-01T10:00:00Z"),
        status: "success",
        referenceDate: "2088-04-01",
      },
      {
        kind: "receivables_xlsx",
        originalFilename: names.selectedOld,
        fileHash: `${PREFIX}-receivables-selected-old`,
        bytes: 1,
        rowCount: 1,
        importedAt: new Date("2088-05-01T10:00:00Z"),
        status: "success",
        referenceDate: "2088-05-01",
      },
      {
        kind: "receivables_xlsx",
        originalFilename: names.selected,
        fileHash: `${PREFIX}-receivables-selected`,
        bytes: 1,
        rowCount: 2,
        importedAt: new Date("2088-05-01T11:00:00Z"),
        status: "success",
        referenceDate: "2088-05-01",
      },
      {
        kind: "receivables_xlsx",
        originalFilename: names.unpublished,
        fileHash: `${PREFIX}-receivables-unpublished`,
        bytes: 1,
        rowCount: 1,
        importedAt: new Date("2088-06-01T12:00:00Z"),
        status: "success",
        referenceDate: "2088-09-01",
      },
    ])
    .returning({
      id: importsTable.id,
      originalFilename: importsTable.originalFilename,
    });
  const idFor = (name: string) => {
    const id = imports.find((row) => row.originalFilename === name)?.id;
    if (!id) throw new Error(`Missing test import ${name}`);
    return id;
  };

  await db.insert(receivableEntriesTable).values([
    {
      importId: idFor(names.zero),
      clientName: `${PREFIX} Cliente zerado`,
      dueDate: "2088-01-31",
      originalAmount: "0.00",
      openAmount: "0.00",
      status: "pago",
      isCurrent: false,
    },
    {
      importId: idFor(names.mom),
      clientName: `${PREFIX} Cliente anterior`,
      dueDate: "2088-03-31",
      originalAmount: "75.00",
      openAmount: "75.00",
      status: "atrasado",
      isCurrent: false,
    },
    {
      importId: idFor(names.selectedOld),
      clientName: `${PREFIX} Snapshot superado`,
      dueDate: "2088-04-30",
      originalAmount: "999.00",
      openAmount: "999.00",
      status: "atrasado",
      isCurrent: false,
    },
    {
      importId: idFor(names.selected),
      clientName: `${PREFIX} Cliente vencido`,
      dueDate: "2088-04-30",
      originalAmount: "100.00",
      openAmount: "100.00",
      status: "atrasado",
      isCurrent: false,
    },
    {
      importId: idFor(names.selected),
      clientName: `${PREFIX} Cliente a vencer`,
      dueDate: "2088-05-05",
      originalAmount: "250.00",
      openAmount: "250.00",
      status: "em_aberto",
      isCurrent: false,
    },
    {
      importId: idFor(names.unpublished),
      clientName: `${PREFIX} Competência não publicada`,
      dueDate: "2088-02-28",
      originalAmount: "666.00",
      openAmount: "666.00",
      status: "atrasado",
      isCurrent: true,
    },
  ]);
  await db.insert(manualReceivableAdjustmentsTable).values({
    clientName: `${PREFIX} Ajuste corrente`,
    description: `${PREFIX} ajuste fora do snapshot histórico`,
    dueDate: "2088-08-31",
    amount: "50.00",
    reason: `${PREFIX} teste de isolamento temporal`,
    active: true,
  });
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

  const [account] = await db
    .insert(cashAccountsTable)
    .values({
      name: `${PREFIX} Caixa`,
      kind: "bank",
      includedInCashflowTotal: true,
      activeFromYear: PRIOR_YEAR,
      activeFromMonth: 1,
      activeToYear: SELECTED_YEAR,
      activeToMonth: PENDING_BILLING_MONTH,
    })
    .returning({ id: cashAccountsTable.id });
  fixtureAccountId = account!.id;

  const [bank] = await db
    .insert(investmentBanksTable)
    .values({ name: `${PREFIX} Banco` })
    .returning({ id: investmentBanksTable.id });
  const [product] = await db
    .insert(investmentProductsTable)
    .values({
      bankId: bank!.id,
      name: `${PREFIX} Produto`,
      kind: "cdb",
      activeFromYear: PRIOR_YEAR,
      activeFromMonth: 1,
      activeToYear: SELECTED_YEAR,
      activeToMonth: PENDING_BILLING_MONTH,
    })
    .returning({ id: investmentProductsTable.id });
  fixtureProductId = product!.id;

  await seedPeriodFixture(yoyFixture);
  await seedPeriodFixture(momFixture);
  await seedPeriodFixture(selectedFixture);

  await seedPeriodFixture({
    ...selectedFixture,
    month: PENDING_BILLING_MONTH,
    cashBalance: "50.00",
    investmentGross: "0.00",
    investmentIr: "0.00",
    billing: undefined,
    entries: {},
  });

  await db.insert(monthlyBillingsTable).values([
    {
      year: SELECTED_YEAR,
      month: 1,
      servicos: "80.00",
      produtos: "20.00",
      updatedBy: adminUserId,
    },
    {
      year: SELECTED_YEAR,
      month: 2,
      servicos: "160.00",
      produtos: "40.00",
      updatedBy: adminUserId,
    },
  ]);

  await db.insert(periodsTable).values([
    {
      year: PRIOR_YEAR,
      month: SELECTED_MONTH,
      state: "published",
      publishedBy: adminUserId,
      publishedAt: new Date("2087-05-01T12:00:00Z"),
    },
    {
      year: SELECTED_YEAR,
      month: 1,
      state: "published",
      publishedBy: adminUserId,
      publishedAt: new Date("2088-02-01T12:00:00Z"),
    },
    { year: SELECTED_YEAR, month: 2, state: "draft" },
    {
      year: SELECTED_YEAR,
      month: MOM_MONTH,
      state: "published",
      publishedBy: adminUserId,
      publishedAt: new Date("2088-04-01T12:00:00Z"),
    },
    {
      year: SELECTED_YEAR,
      month: SELECTED_MONTH,
      state: "published",
      publishedBy: adminUserId,
      publishedAt: new Date("2088-05-01T12:00:00Z"),
    },
    {
      year: SELECTED_YEAR,
      month: PENDING_BILLING_MONTH,
      state: "published",
      publishedBy: adminUserId,
      publishedAt: new Date("2088-07-01T12:00:00Z"),
    },
  ]);
  await seedReceivablesHistory();
});

afterAll(async () => {
  await cleanup();
});

describe("GET /dashboard/:year/:month/kpis", () => {
  it("requires authentication and validates integer period params", async () => {
    const anonymous = await request(app).get(KPI_URL);
    const fractional = await request(app)
      .get(`/api/dashboard/${SELECTED_YEAR}/4.5/kpis`)
      .set("Cookie", viewerCookie);
    const invalidYear = await request(app)
      .get(`/api/dashboard/1999/4/kpis`)
      .set("Cookie", viewerCookie);

    expect(anonymous.status).toBe(401);
    expect(fractional.status).toBe(400);
    expect(invalidYear.status).toBe(400);
  });

  it("keeps draft and unknown periods indistinguishable before financial reads", async () => {
    const draft = await request(app)
      .get(`/api/dashboard/${SELECTED_YEAR}/2/kpis`)
      .set("Cookie", viewerCookie);
    const unknown = await request(app)
      .get(`/api/dashboard/${SELECTED_YEAR}/5/kpis`)
      .set("Cookie", viewerCookie);

    expect(draft.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(draft.body).toEqual(unknown.body);
    expect(draft.body).not.toHaveProperty("faturamento");
  });

  it("returns the same strict public whitelist to viewer and admin", async () => {
    const [viewer, admin] = await Promise.all([
      request(app).get(KPI_URL).set("Cookie", viewerCookie),
      request(app).get(KPI_URL).set("Cookie", adminCookie),
    ]);
    expect(viewer.status).toBe(200);
    expect(admin.status).toBe(200);
    expect(viewer.body).toEqual(admin.body);
    expect(Object.keys(viewer.body).sort()).toEqual(
      [
        "year",
        "month",
        "faturamento",
        "receitaRecebida",
        "resultadoOperacional",
        "geracaoCaixa",
        "folegoCaixa",
        "saldoTotal",
        "resultadoGerencial",
        "availableFunds",
        "receivablesPosition",
        "combinedPositionTotal",
        "receivablesSeries",
        "operatingAnalysis",
        "billingBreakdown",
        "faturamentoSeries",
        "monthlySeries",
        "rollingSeries",
        "rollingMarginAverage",
      ].sort(),
    );
  });

  it("uses the approved formulas and exact MoM/YoY calendar months", async () => {
    const response = await request(app)
      .get(KPI_URL)
      .set("Cookie", viewerCookie);
    expect(response.status).toBe(200);

    expect(response.body.faturamento).toMatchObject({ value: "1500.00" });
    expect(response.body.faturamento.momPct).toBeCloseTo(0.25, 10);
    expect(response.body.faturamento.yoyPct).toBeCloseTo(0.5, 10);
    expect(response.body.faturamento.momDelta).toBeNull();
    expect(response.body.faturamento.yoyDelta).toBeNull();

    expect(response.body.receitaRecebida.value).toBe("1000.00");
    expect(response.body.receitaRecebida.momPct).toBeCloseTo(0.25, 10);
    expect(response.body.receitaRecebida.yoyPct).toBeCloseTo(
      (1000 - 600) / 600,
      10,
    );

    expect(response.body.resultadoOperacional.value).toBe("575.00");
    expect(response.body.resultadoOperacional.momPct).toBeCloseTo(
      (575 - 600) / 600,
      10,
    );
    expect(response.body.resultadoOperacional.yoyPct).toBeCloseTo(
      (575 - 400) / 400,
      10,
    );

    expect(response.body.geracaoCaixa.value).toBe("565.00");
    expect(response.body.geracaoCaixa.momPct).toBeCloseTo(
      (565 - 590) / 590,
      10,
    );
    expect(response.body.geracaoCaixa.yoyPct).toBeCloseTo(
      (565 - 380) / 380,
      10,
    );

    expect(response.body.saldoTotal.value).toBe("1600.00");
    expect(response.body.saldoTotal.momPct).toBeCloseTo(
      (1600 - 1100) / 1100,
      10,
    );
    expect(response.body.saldoTotal.yoyPct).toBeCloseTo(
      (1600 - 1000) / 1000,
      10,
    );

    expect(response.body.resultadoGerencial.value).toBe("593.00");
    expect(response.body.resultadoGerencial.momPct).toBeCloseTo(
      (593 - 610) / 610,
      10,
    );
    expect(response.body.resultadoGerencial.yoyPct).toBeCloseTo(
      (593 - 400) / 400,
      10,
    );
    expect(response.body.folegoCaixa.monthsUsed).toBe(2);
    expect(response.body.folegoCaixa.value).toBeGreaterThan(0);
  });

  it("matches the authoritative cashflow, reconciliation, and investment aggregators", async () => {
    const [response, cashflow, reconciliation, investments] =
      await Promise.all([
        request(app).get(KPI_URL).set("Cookie", viewerCookie),
        computeCashflowReport(SELECTED_YEAR, SELECTED_MONTH),
        computeReconciliation(SELECTED_YEAR, SELECTED_MONTH),
        buildInvestmentSummary(SELECTED_YEAR, SELECTED_MONTH),
      ]);

    expect(response.status).toBe(200);
    expect(Number(response.body.resultadoOperacional.value)).toBeCloseTo(
      cashflow.operatingSummary.resultadoOperacional,
      2,
    );
    expect(Number(response.body.geracaoCaixa.value)).toBeCloseTo(
      cashflow.totals.resultado,
      2,
    );
    expect(635 + Number(response.body.geracaoCaixa.value)).toBeCloseTo(
      cashflow.totals.saldoFinal!,
      2,
    );
    expect(Number(response.body.saldoTotal.value)).toBeCloseTo(
      Number(reconciliation.manualCashTotal) +
        Number(investments.netTotal),
      2,
    );
  });

  it("exposes available funds identical to the Dashboard saldo total", async () => {
    const [cashflow, dashboard] = await Promise.all([
      request(app)
        .get(`/api/cashflow/${SELECTED_YEAR}/${SELECTED_MONTH}`)
        .set("Cookie", viewerCookie),
      request(app).get(KPI_URL).set("Cookie", viewerCookie),
    ]);

    expect(cashflow.status).toBe(200);
    expect(dashboard.status).toBe(200);
    expect(cashflow.body.availableFunds).toEqual({
      cashInAccounts: 1200,
      investmentsNet: 400,
      total: 1600,
    });
    expect(cashflow.body.availableFunds.total).toBe(
      Number(dashboard.body.saldoTotal.value),
    );
    expect(dashboard.body.availableFunds).toEqual({
      cashInAccounts: "1200.00",
      investmentsNet: "400.00",
    });
    expect(cashflow.body.operatingAnalysis).toEqual(
      dashboard.body.operatingAnalysis,
    );
  });

  it("derives the published receivables series and combined position without zero fallbacks", async () => {
    const response = await request(app)
      .get(KPI_URL)
      .set("Cookie", viewerCookie);

    expect(response.status).toBe(200);
    expect(response.body.receivablesPosition).toEqual({
      year: SELECTED_YEAR,
      month: SELECTED_MONTH,
      referenceDate: "2088-05-01",
      totalOpenAmount: "350.00",
      overdueOpenAmount: "100.00",
      totalRows: 2,
      clientCount: 2,
    });
    expect(response.body.combinedPositionTotal).toBe("1950.00");
    expect(response.body.receivablesSeries).toEqual([
      {
        year: SELECTED_YEAR,
        month: 1,
        referenceDate: "2088-02-01",
        totalOpenAmount: "0.00",
        overdueOpenAmount: "0.00",
        totalRows: 1,
        clientCount: 1,
      },
      {
        year: SELECTED_YEAR,
        month: MOM_MONTH,
        referenceDate: "2088-04-01",
        totalOpenAmount: "75.00",
        overdueOpenAmount: "75.00",
        totalRows: 1,
        clientCount: 1,
      },
      response.body.receivablesPosition,
    ]);
    expect(
      response.body.receivablesSeries.some(
        (point: { month: number }) => point.month === 2,
      ),
    ).toBe(false);
    expect(
      response.body.receivablesSeries.some(
        (point: { totalOpenAmount: string }) =>
          point.totalOpenAmount === "999.00",
      ),
    ).toBe(false);
  });

  it("returns a 12-month published-only billing series with null gaps", async () => {
    const response = await request(app)
      .get(KPI_URL)
      .set("Cookie", viewerCookie);
    expect(response.status).toBe(200);
    expect(response.body.faturamentoSeries).toHaveLength(12);
    expect(response.body.faturamentoSeries[0]).toEqual({
      month: 1,
      selectedYearTotal: "100.00",
      previousYearTotal: null,
    });
    expect(response.body.faturamentoSeries[1]).toEqual({
      month: 2,
      selectedYearTotal: null,
      previousYearTotal: null,
    });
    expect(response.body.faturamentoSeries[3]).toEqual({
      month: 4,
      selectedYearTotal: "1500.00",
      previousYearTotal: "1000.00",
    });
  });

  it("returns published-only tile series with cash values and null gaps", async () => {
    const response = await request(app)
      .get(KPI_URL)
      .set("Cookie", viewerCookie);
    expect(response.status).toBe(200);
    expect(response.body.monthlySeries).toHaveLength(12);
    expect(response.body.monthlySeries[0]).toEqual({
      month: 1,
      selectedYear: {
        faturamento: "100.00",
        receitaRecebida: "0.00",
        receitaLiquida: "0.00",
        resultadoOperacional: "0.00",
        geracaoCaixa: "0.00",
        margemOperacional: null,
      },
      previousYear: null,
    });
    expect(response.body.monthlySeries[1]).toEqual({
      month: 2,
      selectedYear: null,
      previousYear: null,
    });
    expect(response.body.monthlySeries[3].selectedYear).toMatchObject({
      faturamento: "1500.00",
      receitaRecebida: "1000.00",
      receitaLiquida: "959.00",
      resultadoOperacional: "575.00",
      geracaoCaixa: "565.00",
    });
    expect(
      response.body.monthlySeries[3].selectedYear.margemOperacional,
    ).toBeCloseTo(575 / 959, 10);
    expect(response.body.monthlySeries[3].previousYear).toMatchObject({
      faturamento: "1000.00",
      receitaRecebida: "600.00",
      receitaLiquida: "600.00",
      resultadoOperacional: "400.00",
      geracaoCaixa: "380.00",
    });
    expect(response.body.monthlySeries[5].selectedYear).toEqual({
      faturamento: null,
      receitaRecebida: "0.00",
      receitaLiquida: "0.00",
      resultadoOperacional: "0.00",
      geracaoCaixa: "0.00",
      margemOperacional: null,
    });
  });

  it("returns 12 rolling calendar slots ending in the selected month", async () => {
    const response = await request(app)
      .get(KPI_URL)
      .set("Cookie", viewerCookie);

    expect(response.body.rollingSeries).toHaveLength(12);
    expect(response.body.rollingSeries[0]).toEqual({
      year: PRIOR_YEAR,
      month: 5,
      values: null,
    });
    expect(response.body.rollingSeries[9]).toEqual({
      year: SELECTED_YEAR,
      month: 2,
      values: null,
    });
    expect(response.body.rollingSeries[11]).toMatchObject({
      year: SELECTED_YEAR,
      month: SELECTED_MONTH,
      values: {
        faturamento: "1500.00",
        receitaRecebida: "1000.00",
        receitaLiquida: "959.00",
        resultadoOperacional: "575.00",
        geracaoCaixa: "565.00",
      },
    });
    expect(response.body.rollingMarginAverage).toBeCloseTo(
      (600 + 575) / (800 + 959),
      10,
    );
  });

  it("returns the exhaustive three-part operating composition in cents", async () => {
    const response = await request(app)
      .get(KPI_URL)
      .set("Cookie", viewerCookie);
    expect(response.status).toBe(200);

    expect(response.body.operatingAnalysis).toEqual({
      receitaRecebida: "1000.00",
      impostosOperacionais: "41.00",
      receitaLiquida: "959.00",
      custoTotalServico: {
        equipe: "53.00",
        deslocamento: "0.00",
        materiais: "200.00",
        instrumentos: "0.00",
        total: "253.00",
      },
      estrutura: {
        sedeAdministrativo: "100.00",
        socios: "31.00",
        outros: "0.00",
        total: "131.00",
      },
      resultadoOperacional: "575.00",
      margemOperacional: 575 / 959,
    });
    expect(
      Math.round(
        (Number(response.body.operatingAnalysis.custoTotalServico.total) +
          Number(response.body.operatingAnalysis.estrutura.total) +
          Number(response.body.operatingAnalysis.resultadoOperacional)) *
          100,
      ),
    ).toBe(
      Math.round(
        Number(response.body.operatingAnalysis.receitaLiquida) * 100,
      ),
    );
  });

  it("returns service and product faturamento with exact YoY references", async () => {
    const response = await request(app)
      .get(KPI_URL)
      .set("Cookie", viewerCookie);

    expect(response.body.billingBreakdown.servicos.value).toBe("1000.00");
    expect(response.body.billingBreakdown.servicos.yoyPct).toBeCloseTo(
      (1000 - 700) / 700,
      10,
    );
    expect(response.body.billingBreakdown.servicos.yoyDelta).toBeNull();
    expect(response.body.billingBreakdown.produtos.value).toBe("500.00");
    expect(response.body.billingBreakdown.produtos.yoyPct).toBeCloseTo(
      (500 - 300) / 300,
      10,
    );
    expect(response.body.billingBreakdown.produtos.yoyDelta).toBeNull();
  });

  it("keeps missing billing non-blocking and suppresses unavailable comparisons", async () => {
    const response = await request(app)
      .get(
        `/api/dashboard/${SELECTED_YEAR}/${PENDING_BILLING_MONTH}/kpis`,
      )
      .set("Cookie", viewerCookie);
    expect(response.status).toBe(200);
    expect(response.body.faturamento).toEqual({
      value: null,
      momPct: null,
      momDelta: null,
      yoyPct: null,
      yoyDelta: null,
    });
    expect(response.body.billingBreakdown).toEqual({
      servicos: { value: null, yoyPct: null, yoyDelta: null },
      produtos: { value: null, yoyPct: null, yoyDelta: null },
    });
    expect(response.body.monthlySeries[5].selectedYear).toMatchObject({
      faturamento: null,
      receitaRecebida: "0.00",
      receitaLiquida: "0.00",
      resultadoOperacional: "0.00",
      geracaoCaixa: "0.00",
      margemOperacional: null,
    });
    for (const key of [
      "receitaRecebida",
      "resultadoOperacional",
      "geracaoCaixa",
      "saldoTotal",
      "resultadoGerencial",
    ]) {
      expect(typeof response.body[key].value).toBe("string");
      expect(response.body[key].momPct).toBeNull();
      expect(response.body[key].momDelta).toBeNull();
      expect(response.body[key].yoyPct).toBeNull();
      expect(response.body[key].yoyDelta).toBeNull();
    }
    expect(response.body.folegoCaixa).toMatchObject({
      monthsUsed: 2,
      momPct: null,
      momDelta: null,
      yoyPct: null,
      yoyDelta: null,
    });
    expect(response.body.receivablesPosition).toBeNull();
    expect(response.body.combinedPositionTotal).toBeNull();
  });
});

describe("shared recurring operating classification", () => {
  it("keeps DESP_FIN/DESP_OUT descendants non-operating while IMP_GAN remains excluded", async () => {
    const rows = await db
      .select({
        code: managerialCategoriesTable.code,
        affectsOperatingResult:
          managerialCategoriesTable.affectsOperatingResult,
      })
      .from(managerialCategoriesTable)
      .where(
        inArray(managerialCategoriesTable.code, [
          "DESP_FIN",
          "DESP_FIN_TAR",
          "DESP_OUT",
          "DESP_OUT_UNI",
          "DESP_OUT_REM",
          "DESP_OUT_EVT",
          "DESP_OUT_OUT",
          "IMP_GAN",
        ]),
      );

    expect(rows).toHaveLength(8);
    expect(rows.every((row) => row.affectsOperatingResult === false)).toBe(
      true,
    );
  });
});