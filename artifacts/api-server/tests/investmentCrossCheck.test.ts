import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../src/app";
import {
  computeInvestmentCrossCheck,
  IR_CAP,
} from "../src/domain/investmentCrossCheck";
import {
  db,
  investmentBanksTable,
  investmentProductsTable,
  investmentEventsTable,
  investmentPositionsTable,
  cashflowEntriesTable,
  sourceCategoriesTable,
  categoryMappingsTable,
  managerialCategoriesTable,
  cashAccountsTable,
  cashBalancesTable,
  reconciliationsTable,
  periodsTable,
  periodEventsTable,
  importsTable,
} from "@workspace/db";
import { sql, eq } from "drizzle-orm";

// ============================================================
// UNIT — pure domain function
// ============================================================

describe("computeInvestmentCrossCheck — aporte (no IR, exact match)", () => {
  it("ok when CSV and manual match within one cent", () => {
    const r = computeInvestmentCrossCheck({
      manualAporte: "10000.00",
      manualResgate: "0.00",
      csvAporte: "10000.00",
      csvResgate: "0.00",
    });
    expect(r.aporte.status).toBe("ok");
    expect(r.aporte.difference).toBe("0.00");
  });

  it("ok at exactly one cent of tolerance", () => {
    const r = computeInvestmentCrossCheck({
      manualAporte: "10000.00",
      manualResgate: "0.00",
      csvAporte: "10000.01",
      csvResgate: "0.00",
    });
    expect(r.aporte.status).toBe("ok");
  });

  it("fail when the difference exceeds one cent", () => {
    const r = computeInvestmentCrossCheck({
      manualAporte: "10000.00",
      manualResgate: "0.00",
      csvAporte: "10000.50",
      csvResgate: "0.00",
    });
    expect(r.aporte.status).toBe("fail");
    expect(r.aporte.difference).toBe("0.50");
    expect(r.aporte.note).toBeTruthy();
  });

  it("magnitudes are used regardless of CSV sign", () => {
    const r = computeInvestmentCrossCheck({
      manualAporte: "10000.00",
      manualResgate: "0.00",
      csvAporte: "-10000.00",
      csvResgate: "0.00",
    });
    expect(r.aporte.status).toBe("ok");
    expect(r.aporte.csvAmount).toBe("10000.00");
  });
});

describe("computeInvestmentCrossCheck — resgate (IR-aware)", () => {
  it("ok when both sides are zero", () => {
    const r = computeInvestmentCrossCheck({
      manualAporte: "0.00",
      manualResgate: "0.00",
      csvAporte: "0.00",
      csvResgate: "0.00",
    });
    expect(r.resgate.status).toBe("ok");
    expect(r.resgate.impliedIr).toBeUndefined();
  });

  it("fail when exactly one side is zero", () => {
    const r = computeInvestmentCrossCheck({
      manualAporte: "0.00",
      manualResgate: "5000.00",
      csvAporte: "0.00",
      csvResgate: "0.00",
    });
    expect(r.resgate.status).toBe("fail");
  });

  it("ok with a plausible implied IR below the cap", () => {
    // bruto 10000, líquido 9500 -> IR 500 (5%), below 22,5%
    const r = computeInvestmentCrossCheck({
      manualAporte: "0.00",
      manualResgate: "10000.00",
      csvAporte: "0.00",
      csvResgate: "9500.00",
    });
    expect(r.resgate.status).toBe("ok");
    expect(r.resgate.impliedIr).toBe("500.00");
    expect(r.resgate.impliedIrPct).toBeCloseTo(0.05, 6);
  });

  it("warn when implied IR exceeds the cap", () => {
    // bruto 10000, líquido 7000 -> IR 3000 (30%), above 22,5%
    const r = computeInvestmentCrossCheck({
      manualAporte: "0.00",
      manualResgate: "10000.00",
      csvAporte: "0.00",
      csvResgate: "7000.00",
    });
    expect(r.resgate.status).toBe("warn");
    expect(r.resgate.impliedIrPct).toBeCloseTo(0.3, 6);
  });

  it("fail when líquido exceeds bruto (negative implied IR)", () => {
    const r = computeInvestmentCrossCheck({
      manualAporte: "0.00",
      manualResgate: "9000.00",
      csvAporte: "0.00",
      csvResgate: "10000.00",
    });
    expect(r.resgate.status).toBe("fail");
    expect(r.resgate.impliedIr).toBe("-1000.00");
  });

  it("exposes the IR cap used", () => {
    const r = computeInvestmentCrossCheck({
      manualAporte: "0.00",
      manualResgate: "0.00",
      csvAporte: "0.00",
      csvResgate: "0.00",
    });
    expect(r.irCap).toBe(IR_CAP);
  });
});

describe("computeInvestmentCrossCheck — unknown lines", () => {
  it("ok with no unknown lines", () => {
    const r = computeInvestmentCrossCheck({
      manualAporte: "0.00",
      manualResgate: "0.00",
      csvAporte: "0.00",
      csvResgate: "0.00",
    });
    expect(r.unknown.status).toBe("ok");
    expect(r.unknown.labels).toEqual([]);
    expect(r.unknown.totalAmount).toBe("0.00");
  });

  it("warn and surfaces unknown lines without counting them in a direction", () => {
    const r = computeInvestmentCrossCheck({
      manualAporte: "0.00",
      manualResgate: "0.00",
      csvAporte: "0.00",
      csvResgate: "0.00",
      unknownLines: [
        { label: "Rendimento não classificado", amount: "-123.45" },
        { label: "Rendimento não classificado", amount: "10.00" },
      ],
    });
    expect(r.unknown.status).toBe("warn");
    expect(r.unknown.labels).toEqual(["Rendimento não classificado"]);
    expect(r.unknown.totalAmount).toBe("133.45");
    // Directions untouched by unknown lines.
    expect(r.aporte.csvAmount).toBe("0.00");
    expect(r.resgate.csvAmount).toBe("0.00");
  });
});

// ============================================================
// INTEGRATION — route RBAC, computation, cash isolation
// ============================================================

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "";
const VIEWER_PASSWORD = process.env.VIEWER_PASSWORD ?? "";

async function login(email: string, password: string): Promise<string> {
  const res = await request(app)
    .post("/api/auth/login")
    .send({ email, password })
    .set("Content-Type", "application/json");
  expect(res.status).toBe(200);
  const setCookie = res.headers["set-cookie"];
  const cookies: string[] = Array.isArray(setCookie) ? setCookie : [setCookie as unknown as string];
  const sid = cookies.find((c) => c.startsWith("demo.sid="));
  if (!sid) throw new Error("no session cookie");
  return sid.split(";")[0]!;
}

// Far-future period the rest of the suite never touches.
const TEST_YEAR = 2097;
const MONTH = 5;
const PREFIX = "XCHK-TEST";

async function cleanup(): Promise<void> {
  await db.execute(sql`
    DELETE FROM ${investmentEventsTable}
    WHERE ${investmentEventsTable.investmentProductId} IN (
      SELECT ${investmentProductsTable.id} FROM ${investmentProductsTable}
      WHERE ${investmentProductsTable.name} LIKE ${PREFIX + "%"}
    )`);
  await db
    .delete(investmentPositionsTable)
    .where(sql`${investmentPositionsTable.year} = ${TEST_YEAR} AND ${investmentPositionsTable.month} = ${MONTH}`);
  await db.delete(investmentProductsTable).where(sql`${investmentProductsTable.name} LIKE ${PREFIX + "%"}`);
  await db.delete(investmentBanksTable).where(sql`${investmentBanksTable.name} LIKE ${PREFIX + "%"}`);
  // Cashflow-side fixtures.
  await db.execute(sql`
    DELETE FROM ${cashflowEntriesTable}
    WHERE ${cashflowEntriesTable.sourceCategoryId} IN (
      SELECT ${sourceCategoriesTable.id} FROM ${sourceCategoriesTable}
      WHERE ${sourceCategoriesTable.rawName} LIKE ${PREFIX + "%"}
    )`);
  await db.execute(sql`
    DELETE FROM ${categoryMappingsTable}
    WHERE ${categoryMappingsTable.sourceCategoryId} IN (
      SELECT ${sourceCategoriesTable.id} FROM ${sourceCategoriesTable}
      WHERE ${sourceCategoriesTable.rawName} LIKE ${PREFIX + "%"}
    )`);
  await db.delete(sourceCategoriesTable).where(sql`${sourceCategoriesTable.rawName} LIKE ${PREFIX + "%"}`);
  // Cash reconciliation fixtures.
  await db
    .delete(cashBalancesTable)
    .where(sql`${cashBalancesTable.year} = ${TEST_YEAR} AND ${cashBalancesTable.month} = ${MONTH}`);
  await db
    .delete(reconciliationsTable)
    .where(sql`${reconciliationsTable.year} = ${TEST_YEAR} AND ${reconciliationsTable.month} = ${MONTH}`);
  await db
    .delete(periodEventsTable)
    .where(sql`${periodEventsTable.year} = ${TEST_YEAR} AND ${periodEventsTable.month} = ${MONTH}`);
  await db
    .delete(periodsTable)
    .where(sql`${periodsTable.year} = ${TEST_YEAR} AND ${periodsTable.month} = ${MONTH}`);
  await db.delete(cashAccountsTable).where(sql`${cashAccountsTable.name} LIKE ${PREFIX + "%"}`);
  await db.delete(importsTable).where(sql`${importsTable.originalFilename} LIKE ${PREFIX + "%"}`);
}

async function catIdByCode(code: string): Promise<number> {
  const rows = await db
    .select({ id: managerialCategoriesTable.id })
    .from(managerialCategoriesTable)
    .where(eq(managerialCategoriesTable.code, code));
  if (!rows[0]) throw new Error(`managerial category ${code} not seeded`);
  return rows[0].id;
}

/** Seed a CSV leaf line mapped to a managerial category, valid for the period. */
async function seedCsvLine(rawName: string, managerialCode: string, amount: string): Promise<void> {
  const importRow = await db
    .insert(importsTable)
    .values({
      kind: "cashflow_csv",
      originalFilename: `${PREFIX}-${rawName}.csv`,
      fileHash: `${PREFIX}-${rawName}-${amount}-${Date.now()}-${Math.random()}`,
      bytes: 1,
      rowCount: 1,
      status: "success",
      coveredPeriods: [{ year: TEST_YEAR, month: MONTH }],
      rawPayload: {},
    })
    .returning({ id: importsTable.id });
  const importId = importRow[0]!.id;

  const src = await db
    .insert(sourceCategoriesTable)
    .values({
      rawName,
      rawPath: `${PREFIX}/${rawName}`,
      normalizedName: rawName.toLowerCase(),
    })
    .returning({ id: sourceCategoriesTable.id });
  const srcId = src[0]!.id;

  await db.insert(categoryMappingsTable).values({
    sourceCategoryId: srcId,
    managerialCategoryId: await catIdByCode(managerialCode),
    validFromYear: TEST_YEAR - 5,
    validFromMonth: 1,
  });

  await db.insert(cashflowEntriesTable).values({
    importId,
    sourceCategoryId: srcId,
    year: TEST_YEAR,
    month: MONTH,
    amount,
    isCurrent: true,
  });
}

describe("Investment cross-check — RBAC", () => {
  let viewerCookie = "";
  beforeAll(async () => {
    if (!ADMIN_PASSWORD || !VIEWER_PASSWORD) throw new Error("ADMIN/VIEWER passwords missing");
    viewerCookie = await login("demo-socio@atlas-exemplo.com.br", VIEWER_PASSWORD);
  });

  it("viewer -> 403", async () => {
    const res = await request(app)
      .get(`/api/investments/cross-check/${TEST_YEAR}/${MONTH}`)
      .set("Cookie", viewerCookie);
    expect(res.status).toBe(403);
  });

  it("unauthenticated -> 401", async () => {
    const res = await request(app).get(`/api/investments/cross-check/${TEST_YEAR}/${MONTH}`);
    expect(res.status).toBe(401);
  });
});

describe("Investment cross-check — computation over seeded fixtures", () => {
  let adminCookie = "";

  beforeAll(async () => {
    adminCookie = await login("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
    await cleanup();

    // Manual side: an aporte and a resgate for the period.
    const bank = await request(app)
      .post("/api/investments/banks")
      .set("Cookie", adminCookie)
      .send({ name: `${PREFIX} Bank` });
    const product = await request(app)
      .post("/api/investments/products")
      .set("Cookie", adminCookie)
      .send({ bankId: bank.body.id, name: `${PREFIX} Prod`, kind: "cdb", activeFromYear: TEST_YEAR, activeFromMonth: MONTH });
    for (const e of [
      { kind: "aporte", amount: "10000.00" },
      { kind: "resgate", amount: "5000.00" },
    ]) {
      const r = await request(app)
        .post("/api/investments/events")
        .set("Cookie", adminCookie)
        .send({ investmentProductId: product.body.id, year: TEST_YEAR, month: MONTH, ...e });
      expect(r.status).toBe(201);
    }

    // CSV side: aporte matches (negative cash out), resgate líquido below bruto
    // (implied IR), plus an unrecognized investment-movement line.
    await seedCsvLine(`${PREFIX} Aplicação`, "MOV_INV_APL", "-10000.00");
    await seedCsvLine(`${PREFIX} Resgate`, "MOV_INV_RES", "4750.00");
    await seedCsvLine(`${PREFIX} Movimento estranho`, "MOV_INV", "321.00");
  });

  afterAll(async () => {
    await cleanup();
  });

  it("returns a well-formed, correct cross-check", async () => {
    const res = await request(app)
      .get(`/api/investments/cross-check/${TEST_YEAR}/${MONTH}`)
      .set("Cookie", adminCookie);
    expect(res.status).toBe(200);
    expect(res.body.hasCashflow).toBe(true);

    // Aporte matches exactly.
    expect(res.body.aporte.status).toBe("ok");
    expect(res.body.aporte.csvAmount).toBe("10000.00");
    expect(res.body.aporte.manualAmount).toBe("10000.00");

    // Resgate: bruto 5000, líquido 4750 -> IR 250 (5%), ok.
    expect(res.body.resgate.status).toBe("ok");
    expect(res.body.resgate.csvAmount).toBe("4750.00");
    expect(res.body.resgate.manualAmount).toBe("5000.00");
    expect(res.body.resgate.impliedIr).toBe("250.00");

    // Unknown investment line surfaced, not counted in any direction.
    expect(res.body.unknown.status).toBe("warn");
    expect(res.body.unknown.totalAmount).toBe("321.00");
  });

  it("reports no CSV for a period with no import", async () => {
    const res = await request(app)
      .get(`/api/investments/cross-check/${TEST_YEAR}/1`)
      .set("Cookie", adminCookie);
    expect(res.status).toBe(200);
    expect(res.body.hasCashflow).toBe(false);
  });

  it("a receivables-only import does not count as cashflow", async () => {
    await db.insert(importsTable).values({
      kind: "receivables_xlsx",
      originalFilename: `${PREFIX}-receivables-${TEST_YEAR}-2.xlsx`,
      fileHash: `${PREFIX}-receivables-${TEST_YEAR}-2-${Date.now()}`,
      bytes: 1,
      rowCount: 1,
      status: "success",
      coveredPeriods: [{ year: TEST_YEAR, month: 2 }],
      rawPayload: {},
    });
    const res = await request(app)
      .get(`/api/investments/cross-check/${TEST_YEAR}/2`)
      .set("Cookie", adminCookie);
    expect(res.status).toBe(200);
    expect(res.body.hasCashflow).toBe(false);
  });
});

describe("Investment cross-check — cash reconciliation isolation", () => {
  let adminCookie = "";

  beforeAll(async () => {
    adminCookie = await login("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
    await cleanup();
  });

  afterAll(async () => {
    await cleanup();
  });

  it("querying the cross-check never alters the reconciliation difference", async () => {
    // Zero any pre-existing included accounts so the period is deterministic.
    const list = await request(app)
      .get(`/api/cash-accounts?activeOn=${TEST_YEAR}-${String(MONTH).padStart(2, "0")}`)
      .set("Cookie", adminCookie);
    const zeros = (list.body as Array<{ id: number; name: string; includedInCashflowTotal: boolean }>)
      .filter((a) => a.includedInCashflowTotal && !a.name.startsWith(PREFIX))
      .map((a) => ({ cashAccountId: a.id, balance: "0.00" }));
    if (zeros.length) {
      await request(app)
        .put(`/api/cash-balances/${TEST_YEAR}/${MONTH}`)
        .set("Cookie", adminCookie)
        .send({ balances: zeros });
    }

    // Seed investment CSV lines + manual events FIRST. (These imports carry no
    // saldoFinalCaixa; the balanced cashflow import below is created last so it
    // stays the most-recent import the reconciliation reads from.)
    await seedCsvLine(`${PREFIX} Aplicação`, "MOV_INV_APL", "-99999.00");
    await seedCsvLine(`${PREFIX} Resgate`, "MOV_INV_RES", "88888.00");
    const bank = await request(app)
      .post("/api/investments/banks")
      .set("Cookie", adminCookie)
      .send({ name: `${PREFIX} Iso Bank` });
    const product = await request(app)
      .post("/api/investments/products")
      .set("Cookie", adminCookie)
      .send({ bankId: bank.body.id, name: `${PREFIX} Iso Prod`, kind: "cdb", activeFromYear: TEST_YEAR, activeFromMonth: MONTH });
    for (const e of [
      { kind: "aporte", amount: "99999.00" },
      { kind: "resgate", amount: "90000.00" },
    ]) {
      await request(app)
        .post("/api/investments/events")
        .set("Cookie", adminCookie)
        .send({ investmentProductId: product.body.id, year: TEST_YEAR, month: MONTH, ...e });
    }

    // Build a clean, balanced reconciliation LAST (newest import wins).
    await db.insert(importsTable).values({
      kind: "cashflow_csv",
      originalFilename: `${PREFIX}-iso-${TEST_YEAR}-${MONTH}.csv`,
      fileHash: `${PREFIX}-iso-${TEST_YEAR}-${MONTH}-${Date.now()}`,
      bytes: 1,
      rowCount: 1,
      status: "success",
      coveredPeriods: [{ year: TEST_YEAR, month: MONTH }],
      rawPayload: { parsed: { monthlyTotals: [{ year: TEST_YEAR, month: MONTH, saldoFinalCaixa: "1000.00" }] } },
    });

    const acc = await request(app)
      .post("/api/cash-accounts")
      .set("Cookie", adminCookie)
      .send({ name: `${PREFIX} Iso Acc`, kind: "bank", includedInCashflowTotal: true, activeFromYear: TEST_YEAR, activeFromMonth: MONTH });
    await request(app)
      .put(`/api/cash-balances/${TEST_YEAR}/${MONTH}`)
      .set("Cookie", adminCookie)
      .send({ balances: [{ cashAccountId: acc.body.id, balance: "1000.00" }] });

    const before = await request(app)
      .get(`/api/reconciliations/${TEST_YEAR}/${MONTH}`)
      .set("Cookie", adminCookie);

    const xchk = await request(app)
      .get(`/api/investments/cross-check/${TEST_YEAR}/${MONTH}`)
      .set("Cookie", adminCookie);
    expect(xchk.status).toBe(200);

    const after = await request(app)
      .get(`/api/reconciliations/${TEST_YEAR}/${MONTH}`)
      .set("Cookie", adminCookie);

    // The cross-check GET is the only thing between the two snapshots.
    expect(after.body.difference).toBe(before.body.difference);
    expect(after.body.manualCashTotal).toBe(before.body.manualCashTotal);
    expect(after.body.status).toBe(before.body.status);
  });
});
