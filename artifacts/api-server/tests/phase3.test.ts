import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import app from "../src/app";
import {
  db,
  cashAccountsTable,
  cashBalancesTable,
  investmentBanksTable,
  investmentProductsTable,
  investmentPositionsTable,
  reconciliationsTable,
  periodsTable,
  periodEventsTable,
  auditLogTable,
  importsTable,
  monthlyBillingsTable,
} from "@workspace/db";
import { sql } from "drizzle-orm";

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

// Use a far-future test period that real data will never touch.
const TEST_YEAR = 2099;
const TEST_MONTH = 7;

async function cleanupTestPeriod() {
  await db.delete(monthlyBillingsTable).where(sql`${monthlyBillingsTable.year} = ${TEST_YEAR} AND ${monthlyBillingsTable.month} = ${TEST_MONTH}`);
  await db
    .delete(auditLogTable)
    .where(
      sql`${auditLogTable.entity} = 'period' AND ${auditLogTable.entityId} = ${`${TEST_YEAR}-${String(TEST_MONTH).padStart(2, "0")}`}`,
    );
  await db
    .delete(cashBalancesTable)
    .where(sql`${cashBalancesTable.year} = ${TEST_YEAR} AND ${cashBalancesTable.month} = ${TEST_MONTH}`);
  await db
    .delete(investmentPositionsTable)
    .where(sql`${investmentPositionsTable.year} = ${TEST_YEAR} AND ${investmentPositionsTable.month} = ${TEST_MONTH}`);
  await db
    .delete(reconciliationsTable)
    .where(sql`${reconciliationsTable.year} = ${TEST_YEAR} AND ${reconciliationsTable.month} = ${TEST_MONTH}`);
  await db
    .delete(periodEventsTable)
    .where(sql`${periodEventsTable.year} = ${TEST_YEAR} AND ${periodEventsTable.month} = ${TEST_MONTH}`);
  await db
    .delete(periodsTable)
    .where(sql`${periodsTable.year} = ${TEST_YEAR} AND ${periodsTable.month} = ${TEST_MONTH}`);
  await db
    .delete(investmentProductsTable)
    .where(sql`${investmentProductsTable.name} LIKE 'PHASE3-TEST%'`);
  await db
    .delete(investmentBanksTable)
    .where(sql`${investmentBanksTable.name} LIKE 'PHASE3-TEST%'`);
  await db
    .delete(cashAccountsTable)
    .where(sql`${cashAccountsTable.name} LIKE 'PHASE3-TEST%'`);
  await db
    .delete(importsTable)
    .where(sql`${importsTable.originalFilename} LIKE 'PHASE3-TEST%'`);
}

/**
 * Insert a fake "success" cashflow import covering TEST_YEAR/TEST_MONTH with a
 * known saldoFinalCaixa, so reconciliation/validate flows have a confirmed
 * source of truth without going through the real CSV pipeline.
 */
/**
 * Insert balance=0.00 for every pre-existing active included cash account in
 * the test period, so reconciliation tests only see the contribution of the
 * PHASE3-TEST accounts they create.
 */
async function zeroPreexistingActiveAccounts(adminCookie: string): Promise<void> {
  const list = await request(app)
    .get(`/api/cash-accounts?activeOn=${TEST_YEAR}-${String(TEST_MONTH).padStart(2, "0")}`)
    .set("Cookie", adminCookie);
  const balances = (list.body as Array<{ id: number; name: string; includedInCashflowTotal: boolean }>)
    .filter((a) => a.includedInCashflowTotal && !a.name.startsWith("PHASE3-TEST"))
    .map((a) => ({ cashAccountId: a.id, balance: "0.00" }));
  if (balances.length > 0) {
    const res = await request(app)
      .put(`/api/cash-balances/${TEST_YEAR}/${TEST_MONTH}`)
      .set("Cookie", adminCookie)
      .set("Content-Type", "application/json")
      .send({ balances });
    expect(res.status).toBe(200);
  }
}

async function zeroPreexistingActiveInvestments(adminCookie: string): Promise<void> {
  const list = await request(app)
    .get(`/api/investments/products?activeOn=${TEST_YEAR}-${String(TEST_MONTH).padStart(2, "0")}`)
    .set("Cookie", adminCookie);
  const positions = (list.body as Array<{ id: number; name: string }>)
    .filter((p) => !p.name.startsWith("PHASE3-TEST"))
    .map((p) => ({
      investmentProductId: p.id,
      grossValue: "0.00",
      irProvision: "0.00",
    }));
  if (positions.length > 0) {
    const res = await request(app)
      .put(`/api/investments/positions/${TEST_YEAR}/${TEST_MONTH}`)
      .set("Cookie", adminCookie)
      .set("Content-Type", "application/json")
      .send({ positions });
    expect(res.status).toBe(200);
  }
}

async function seedFakeCashflowImport(saldoFinalCaixa: string): Promise<number> {
  await db.insert(monthlyBillingsTable).values({ year: TEST_YEAR, month: TEST_MONTH, servicos: "0.00", produtos: "0.00" }).onConflictDoNothing();
  const [row] = await db
    .insert(importsTable)
    .values({
      kind: "cashflow_csv",
      originalFilename: `PHASE3-TEST-fake-${TEST_YEAR}-${TEST_MONTH}.csv`,
      fileHash: `phase3-test-${TEST_YEAR}-${TEST_MONTH}-${saldoFinalCaixa}-${Date.now()}`,
      bytes: 1,
      rowCount: 1,
      status: "success",
      coveredPeriods: [{ year: TEST_YEAR, month: TEST_MONTH }],
      rawPayload: {
        parsed: {
          monthlyTotals: [
            {
              year: TEST_YEAR,
              month: TEST_MONTH,
              saldoInicialCaixa: saldoFinalCaixa,
              saldoFinalCaixa,
            },
          ],
        },
      },
    })
    .returning({ id: importsTable.id });
  return row!.id;
}

describe("Phase 3 — RBAC for new endpoints", () => {
  let viewerCookie = "";

  beforeAll(async () => {
    if (!ADMIN_PASSWORD || !VIEWER_PASSWORD) throw new Error("ADMIN/VIEWER passwords missing");
    viewerCookie = await login("demo-socio@atlas-exemplo.com.br", VIEWER_PASSWORD);
  });

  // Endpoints that require admin (writes + closing/validate)
  const ADMIN_ONLY: Array<{ m: "post" | "put" | "patch"; path: string; body?: unknown }> = [
    { m: "post", path: "/api/cash-accounts", body: { name: "x", kind: "bank", activeFromYear: 2099, activeFromMonth: 7 } },
    { m: "patch", path: "/api/cash-accounts/999999", body: { name: "x" } },
    { m: "put", path: "/api/cash-balances/2099/7", body: { balances: [] } },
    { m: "post", path: "/api/investments/banks", body: { name: "x" } },
    { m: "patch", path: "/api/investments/banks/999999", body: { name: "x" } },
    { m: "post", path: "/api/investments/products", body: { bankId: 1, name: "x", kind: "cdb", activeFromYear: 2099, activeFromMonth: 7 } },
    { m: "patch", path: "/api/investments/products/999999", body: {} },
    { m: "put", path: "/api/investments/positions/2099/7", body: { positions: [] } },
    { m: "post", path: "/api/closing/2099/7/validate" },
  ];

  for (const ep of ADMIN_ONLY) {
    it(`viewer ${ep.m.toUpperCase()} ${ep.path} -> 403`, async () => {
      const r = request(app)[ep.m](ep.path).set("Cookie", viewerCookie);
      const res = await (ep.body !== undefined ? r.send(ep.body as object) : r);
      expect(res.status).toBe(403);
    });
    it(`unauth ${ep.m.toUpperCase()} ${ep.path} -> 401`, async () => {
      const r = request(app)[ep.m](ep.path);
      const res = await (ep.body !== undefined ? r.send(ep.body as object) : r);
      expect(res.status).toBe(401);
    });
  }

  // All Phase 3 operational reads are admin-only — viewers must never be
  // able to see draft/unpublished operational data through the API even if
  // the corresponding frontend page is hidden.
  const ADMIN_READ = [
    "/api/cash-accounts",
    "/api/cash-balances/2099/7",
    "/api/investments/banks",
    "/api/investments/products",
    "/api/investments/positions/2099/7",
    "/api/reconciliations/2099/7",
    "/api/closing/2099/7", // draft/reopened/unpublished closing data
  ];
  for (const p of ADMIN_READ) {
    it(`viewer GET ${p} -> 403`, async () => {
      const res = await request(app).get(p).set("Cookie", viewerCookie);
      expect(res.status).toBe(403);
    });
    it(`unauth GET ${p} -> 401`, async () => {
      const res = await request(app).get(p);
      expect(res.status).toBe(401);
    });
  }

  // Endpoints that remain accessible to viewer (published surfaces).
  it("viewer GET /api/auth/me -> 200", async () => {
    const r = await request(app).get("/api/auth/me").set("Cookie", viewerCookie);
    expect(r.status).toBe(200);
    expect(r.body?.role).toBe("viewer");
  });
  it("viewer GET /api/commentaries/2026/4/published -> 200 or 404 (never 403)", async () => {
    const r = await request(app)
      .get("/api/commentaries/2026/4/published")
      .set("Cookie", viewerCookie);
    expect([200, 404]).toContain(r.status);
  });
});

describe("Phase 3 — cash accounts + balances flow", () => {
  let adminCookie = "";

  beforeAll(async () => {
    adminCookie = await login("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
    await cleanupTestPeriod();
  });

  it("creates an account, lists it, fills balance, and reads it back", async () => {
    const create = await request(app)
      .post("/api/cash-accounts")
      .set("Cookie", adminCookie)
      .set("Content-Type", "application/json")
      .send({
        name: "PHASE3-TEST Banco Alpha",
        kind: "bank",
        includedInCashflowTotal: true,
        activeFromYear: TEST_YEAR,
        activeFromMonth: TEST_MONTH,
      });
    expect(create.status).toBe(201);
    const accountId = create.body.id as number;
    expect(typeof accountId).toBe("number");

    // Active filter excludes accounts whose period hasn't started yet.
    const wrongMonth = await request(app)
      .get(`/api/cash-accounts?activeOn=${TEST_YEAR}-01`)
      .set("Cookie", adminCookie);
    expect(wrongMonth.status).toBe(200);
    expect((wrongMonth.body as Array<{ id: number }>).find((a) => a.id === accountId)).toBeUndefined();

    // Cannot post balance to a month before the account is active.
    const tooEarly = await request(app)
      .put(`/api/cash-balances/${TEST_YEAR}/1`)
      .set("Cookie", adminCookie)
      .set("Content-Type", "application/json")
      .send({ balances: [{ cashAccountId: accountId, balance: "100.00" }] });
    expect(tooEarly.status).toBe(400);

    // Happy path: write balance for the active period.
    const put = await request(app)
      .put(`/api/cash-balances/${TEST_YEAR}/${TEST_MONTH}`)
      .set("Cookie", adminCookie)
      .set("Content-Type", "application/json")
      .send({ balances: [{ cashAccountId: accountId, balance: "12345.67" }] });
    expect(put.status).toBe(200);
    expect(put.body.upserted).toBe(1);

    const get = await request(app)
      .get(`/api/cash-balances/${TEST_YEAR}/${TEST_MONTH}`)
      .set("Cookie", adminCookie);
    expect(get.status).toBe(200);
    const row = (get.body.rows as Array<{ cashAccountId: number; balance: string }>).find(
      (r) => r.cashAccountId === accountId,
    );
    expect(row?.balance).toBe("12345.67");

    // Patch updates name + audit logs.
    const patch = await request(app)
      .patch(`/api/cash-accounts/${accountId}`)
      .set("Cookie", adminCookie)
      .set("Content-Type", "application/json")
      .send({ name: "PHASE3-TEST Banco Alpha v2" });
    expect(patch.status).toBe(200);
    expect(patch.body.name).toBe("PHASE3-TEST Banco Alpha v2");
  });
});

describe("Phase 3 — investments flow", () => {
  let adminCookie = "";
  let bankId = 0;
  let productId = 0;

  beforeAll(async () => {
    adminCookie = await login("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
  });

  it("creates a bank, then a product, then upserts a position", async () => {
    const bank = await request(app)
      .post("/api/investments/banks")
      .set("Cookie", adminCookie)
      .set("Content-Type", "application/json")
      .send({ name: "PHASE3-TEST Banco Inv" });
    expect(bank.status).toBe(201);
    bankId = bank.body.id;

    const product = await request(app)
      .post("/api/investments/products")
      .set("Cookie", adminCookie)
      .set("Content-Type", "application/json")
      .send({
        bankId,
        name: "PHASE3-TEST CDB Liq",
        kind: "cdb",
        principalAmount: "10000.00",
        activeFromYear: TEST_YEAR,
        activeFromMonth: TEST_MONTH,
      });
    expect(product.status).toBe(201);
    productId = product.body.id;
    expect(product.body.principalAmount).toBe("10000.00");

    const put = await request(app)
      .put(`/api/investments/positions/${TEST_YEAR}/${TEST_MONTH}`)
      .set("Cookie", adminCookie)
      .set("Content-Type", "application/json")
      .send({
        positions: [
          {
            investmentProductId: productId,
            grossValue: "10500.00",
            irProvision: "75.00",
          },
        ],
      });
    expect(put.status).toBe(200);

    const get = await request(app)
      .get(`/api/investments/positions/${TEST_YEAR}/${TEST_MONTH}`)
      .set("Cookie", adminCookie);
    expect(get.status).toBe(200);
    const row = (
      get.body.rows as Array<{
        investmentProductId: number;
        principalAmount: string | null;
        netValue: string | null;
        monthYield: string | null;
      }>
    ).find((r) => r.investmentProductId === productId);
    // Server derives net = gross − ir and yield = gross − product.principal.
    expect(row?.principalAmount).toBe("10000.00");
    expect(row?.netValue).toBe("10425.00");
    expect(row?.monthYield).toBe("500.00");
  });

  it("rejects position payloads that try to submit server-derived fields", async () => {
    const res = await request(app)
      .put(`/api/investments/positions/${TEST_YEAR}/${TEST_MONTH}`)
      .set("Cookie", adminCookie)
      .set("Content-Type", "application/json")
      .send({
        positions: [
          {
            investmentProductId: productId,
            grossValue: "10500.00",
            irProvision: "75.00",
            netValue: "10425.00",
            monthYield: "500.00",
          },
        ],
      });
    expect(res.status).toBe(400);
  });
});

describe("Phase 3 — reconciliation + validation gating", () => {
  let adminCookie = "";

  beforeAll(async () => {
    adminCookie = await login("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
  });

  it("returns no_cashflow when no confirmed import covers the period", async () => {
    const res = await request(app)
      .get(`/api/reconciliations/${TEST_YEAR}/${TEST_MONTH}`)
      .set("Cookie", adminCookie);
    expect(res.status).toBe(200);
    expect(res.body.state).toBe("no_cashflow");
    expect(res.body.cashflowClosingBalance).toBeNull();
    expect(res.body.difference).toBeNull();
  });

  it("includedInCashflowTotal=false excludes the account from manualCashTotal/diff", async () => {
    await cleanupTestPeriod();
    await zeroPreexistingActiveAccounts(adminCookie);
    await seedFakeCashflowImport("1000.00");

    // Included account contributes; excluded account does not.
    const inc = await request(app)
      .post("/api/cash-accounts")
      .set("Cookie", adminCookie)
      .set("Content-Type", "application/json")
      .send({
        name: "PHASE3-TEST Included",
        kind: "bank",
        includedInCashflowTotal: true,
        activeFromYear: TEST_YEAR,
        activeFromMonth: TEST_MONTH,
      });
    expect(inc.status).toBe(201);
    const exc = await request(app)
      .post("/api/cash-accounts")
      .set("Cookie", adminCookie)
      .set("Content-Type", "application/json")
      .send({
        name: "PHASE3-TEST Excluded",
        kind: "bank",
        includedInCashflowTotal: false,
        activeFromYear: TEST_YEAR,
        activeFromMonth: TEST_MONTH,
      });
    expect(exc.status).toBe(201);

    await request(app)
      .put(`/api/cash-balances/${TEST_YEAR}/${TEST_MONTH}`)
      .set("Cookie", adminCookie)
      .set("Content-Type", "application/json")
      .send({
        balances: [
          { cashAccountId: inc.body.id, balance: "1000.00" },
          { cashAccountId: exc.body.id, balance: "9999.00" },
        ],
      });

    const r = await request(app)
      .get(`/api/reconciliations/${TEST_YEAR}/${TEST_MONTH}`)
      .set("Cookie", adminCookie);
    expect(r.status).toBe(200);
    expect(r.body.state).toBe("ready");
    // Only the included account contributes to the manual total.
    expect(r.body.manualCashTotal).toBe("1000.00");
    expect(r.body.difference).toBe("0.00");
    expect(r.body.status).toBe("ok");
  });

  it("investment positions do not affect the reconciliation difference (isolation)", async () => {
    await cleanupTestPeriod();
    await zeroPreexistingActiveAccounts(adminCookie);
    await zeroPreexistingActiveInvestments(adminCookie);
    await seedFakeCashflowImport("1000.00");

    const acc = await request(app)
      .post("/api/cash-accounts")
      .set("Cookie", adminCookie)
      .set("Content-Type", "application/json")
      .send({
        name: "PHASE3-TEST IsolationAcc",
        kind: "bank",
        includedInCashflowTotal: true,
        activeFromYear: TEST_YEAR,
        activeFromMonth: TEST_MONTH,
      });
    expect(acc.status).toBe(201);
    await request(app)
      .put(`/api/cash-balances/${TEST_YEAR}/${TEST_MONTH}`)
      .set("Cookie", adminCookie)
      .set("Content-Type", "application/json")
      .send({ balances: [{ cashAccountId: acc.body.id, balance: "1000.00" }] });

    const before = await request(app)
      .get(`/api/reconciliations/${TEST_YEAR}/${TEST_MONTH}`)
      .set("Cookie", adminCookie);
    expect(before.status).toBe(200);
    expect(before.body.difference).toBe("0.00");

    // Record a sizeable investment position for an active product.
    const bank = await request(app)
      .post("/api/investments/banks")
      .set("Cookie", adminCookie)
      .set("Content-Type", "application/json")
      .send({ name: "PHASE3-TEST Isolation Bank" });
    const product = await request(app)
      .post("/api/investments/products")
      .set("Cookie", adminCookie)
      .set("Content-Type", "application/json")
      .send({
        bankId: bank.body.id,
        name: "PHASE3-TEST Isolation Prod",
        kind: "cdb",
        principalAmount: "500000.00",
        activeFromYear: TEST_YEAR,
        activeFromMonth: TEST_MONTH,
      });
    const put = await request(app)
      .put(`/api/investments/positions/${TEST_YEAR}/${TEST_MONTH}`)
      .set("Cookie", adminCookie)
      .set("Content-Type", "application/json")
      .send({
        positions: [
          { investmentProductId: product.body.id, grossValue: "525000.00", irProvision: "1000.00" },
        ],
      });
    expect(put.status).toBe(200);

    // The reconciliation difference/status is unchanged by investment activity.
    const after = await request(app)
      .get(`/api/reconciliations/${TEST_YEAR}/${TEST_MONTH}`)
      .set("Cookie", adminCookie);
    expect(after.status).toBe(200);
    expect(after.body.difference).toBe(before.body.difference);
    expect(after.body.manualCashTotal).toBe(before.body.manualCashTotal);
    expect(after.body.status).toBe(before.body.status);
  });

  it("threshold boundaries: 0.01 -> ok, 99.99 -> warn, 100.01 -> fail", async () => {
    const cases: Array<{ balance: string; expected: "ok" | "warn" | "fail" }> = [
      { balance: "1000.01", expected: "ok" }, // |diff| = 0.01 == tolerance
      { balance: "1099.99", expected: "warn" }, // |diff| = 99.99 < 100
      { balance: "1100.01", expected: "fail" }, // |diff| = 100.01 > 100
    ];
    for (const { balance, expected } of cases) {
      await cleanupTestPeriod();
      await zeroPreexistingActiveAccounts(adminCookie);
      await seedFakeCashflowImport("1000.00");
      const acc = await request(app)
        .post("/api/cash-accounts")
        .set("Cookie", adminCookie)
        .set("Content-Type", "application/json")
        .send({
          name: "PHASE3-TEST Boundary",
          kind: "bank",
          includedInCashflowTotal: true,
          activeFromYear: TEST_YEAR,
          activeFromMonth: TEST_MONTH,
        });
      await request(app)
        .put(`/api/cash-balances/${TEST_YEAR}/${TEST_MONTH}`)
        .set("Cookie", adminCookie)
        .set("Content-Type", "application/json")
        .send({ balances: [{ cashAccountId: acc.body.id, balance }] });
      const r = await request(app)
        .get(`/api/reconciliations/${TEST_YEAR}/${TEST_MONTH}`)
        .set("Cookie", adminCookie);
      expect(r.body.state).toBe("ready");
      expect(r.body.status, `balance=${balance} should be ${expected}`).toBe(expected);
    }
  });

  it("validate success path: all checks pass -> 200, period upserted to validated", async () => {
    await cleanupTestPeriod();
    await zeroPreexistingActiveAccounts(adminCookie);
    await zeroPreexistingActiveInvestments(adminCookie);
    await seedFakeCashflowImport("500.00");
    const acc = await request(app)
      .post("/api/cash-accounts")
      .set("Cookie", adminCookie)
      .set("Content-Type", "application/json")
      .send({
        name: "PHASE3-TEST ValidateOk",
        kind: "bank",
        includedInCashflowTotal: true,
        activeFromYear: TEST_YEAR,
        activeFromMonth: TEST_MONTH,
      });
    await request(app)
      .put(`/api/cash-balances/${TEST_YEAR}/${TEST_MONTH}`)
      .set("Cookie", adminCookie)
      .set("Content-Type", "application/json")
      .send({ balances: [{ cashAccountId: acc.body.id, balance: "500.00" }] });

    const ok = await request(app)
      .post(`/api/closing/${TEST_YEAR}/${TEST_MONTH}/validate`)
      .set("Cookie", adminCookie);
    expect(ok.status).toBe(200);
    expect(ok.body.state).toBe("validated");
    Object.values(ok.body.checks).forEach((c) => {
      expect((c as { pass: boolean }).pass).toBe(true);
    });

    const status = await request(app)
      .get(`/api/closing/${TEST_YEAR}/${TEST_MONTH}`)
      .set("Cookie", adminCookie);
    expect(status.body.state).toBe("validated");

    const events = await db
      .select()
      .from(periodEventsTable)
      .where(sql`${periodEventsTable.year} = ${TEST_YEAR} AND ${periodEventsTable.month} = ${TEST_MONTH}`);
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events.at(-1)?.toState).toBe("validated");
  });

  it("validates reopened but rejects published without duplicate event or audit", async () => {
    await cleanupTestPeriod();
    await zeroPreexistingActiveAccounts(adminCookie);
    await zeroPreexistingActiveInvestments(adminCookie);
    await seedFakeCashflowImport("500.00");
    const acc = await request(app)
      .post("/api/cash-accounts")
      .set("Cookie", adminCookie)
      .send({
        name: "PHASE3-TEST Revalidate",
        kind: "bank",
        includedInCashflowTotal: true,
        activeFromYear: TEST_YEAR,
        activeFromMonth: TEST_MONTH,
      });
    await request(app)
      .put(`/api/cash-balances/${TEST_YEAR}/${TEST_MONTH}`)
      .set("Cookie", adminCookie)
      .send({ balances: [{ cashAccountId: acc.body.id, balance: "500.00" }] });
    await db.insert(periodsTable).values({
      year: TEST_YEAR,
      month: TEST_MONTH,
      state: "reopened",
    });

    const reopened = await request(app)
      .post(`/api/closing/${TEST_YEAR}/${TEST_MONTH}/validate`)
      .set("Cookie", adminCookie);
    expect(reopened.status).toBe(200);
    await db
      .update(periodsTable)
      .set({ state: "published" })
      .where(sql`${periodsTable.year} = ${TEST_YEAR} AND ${periodsTable.month} = ${TEST_MONTH}`);
    const published = await request(app)
      .post(`/api/closing/${TEST_YEAR}/${TEST_MONTH}/validate`)
      .set("Cookie", adminCookie);
    expect(published.status).toBe(409);
    expect(published.body.state).toBe("published");

    const events = await db
      .select()
      .from(periodEventsTable)
      .where(sql`${periodEventsTable.year} = ${TEST_YEAR} AND ${periodEventsTable.month} = ${TEST_MONTH}`);
    const audits = await db
      .select()
      .from(auditLogTable)
      .where(
        sql`${auditLogTable.entity} = 'period' AND ${auditLogTable.entityId} = ${`${TEST_YEAR}-${String(TEST_MONTH).padStart(2, "0")}`} AND ${auditLogTable.action} = 'validate'`,
      );
    expect(events).toHaveLength(1);
    expect(events[0]?.fromState).toBe("reopened");
    expect(audits).toHaveLength(1);
  });

  it("validate refuses with 422 + checks matrix when no cashflow import", async () => {
    await cleanupTestPeriod();
    const res = await request(app)
      .post(`/api/closing/${TEST_YEAR}/${TEST_MONTH}/validate`)
      .set("Cookie", adminCookie);
    expect(res.status).toBe(422);
    expect(res.body.checks).toBeDefined();
    expect(res.body.checks.cashflow.pass).toBe(false);
    expect(res.body.checks.reconciliation.pass).toBe(false);
    // Period must remain draft.
    const status = await request(app)
      .get(`/api/closing/${TEST_YEAR}/${TEST_MONTH}`)
      .set("Cookie", adminCookie);
    expect(status.body.state).toBe("draft");
  });
});
