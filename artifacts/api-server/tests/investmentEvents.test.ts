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
  investmentEventsTable,
  auditLogTable,
  reconciliationsTable,
  periodsTable,
  periodEventsTable,
  importsTable,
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

// Acceptance period lives in a far-future year, months 1–4, that real data and
// the phase3 suite (which uses month 7) will never touch.
const TEST_YEAR = 2098;
const PREFIX = "EVT-TEST";

async function cleanup(): Promise<void> {
  // Events cascade when their product is deleted, but clear explicitly first so
  // reruns are deterministic regardless of FK order.
  await db.execute(sql`
    DELETE FROM ${investmentEventsTable}
    WHERE ${investmentEventsTable.investmentProductId} IN (
      SELECT ${investmentProductsTable.id} FROM ${investmentProductsTable}
      WHERE ${investmentProductsTable.name} LIKE ${PREFIX + "%"}
    )`);
  await db
    .delete(investmentPositionsTable)
    .where(sql`${investmentPositionsTable.year} = ${TEST_YEAR} AND ${investmentPositionsTable.month} BETWEEN 1 AND 4`);
  await db
    .delete(cashBalancesTable)
    .where(sql`${cashBalancesTable.year} = ${TEST_YEAR} AND ${cashBalancesTable.month} BETWEEN 1 AND 4`);
  await db
    .delete(reconciliationsTable)
    .where(sql`${reconciliationsTable.year} = ${TEST_YEAR} AND ${reconciliationsTable.month} BETWEEN 1 AND 4`);
  await db
    .delete(periodEventsTable)
    .where(sql`${periodEventsTable.year} = ${TEST_YEAR} AND ${periodEventsTable.month} BETWEEN 1 AND 4`);
  await db
    .delete(periodsTable)
    .where(sql`${periodsTable.year} = ${TEST_YEAR} AND ${periodsTable.month} BETWEEN 1 AND 4`);
  await db.delete(investmentProductsTable).where(sql`${investmentProductsTable.name} LIKE ${PREFIX + "%"}`);
  await db.delete(investmentBanksTable).where(sql`${investmentBanksTable.name} LIKE ${PREFIX + "%"}`);
  await db.delete(cashAccountsTable).where(sql`${cashAccountsTable.name} LIKE ${PREFIX + "%"}`);
  await db.delete(importsTable).where(sql`${importsTable.originalFilename} LIKE ${PREFIX + "%"}`);
}

interface PositionRow {
  investmentProductId: number;
  principalAmount: string | null;
  monthYield: string | null;
  netValue: string | null;
}

async function getRow(cookie: string, month: number, productId: number): Promise<PositionRow | undefined> {
  const res = await request(app)
    .get(`/api/investments/positions/${TEST_YEAR}/${month}`)
    .set("Cookie", cookie);
  expect(res.status).toBe(200);
  return (res.body.rows as PositionRow[]).find((r) => r.investmentProductId === productId);
}

describe("Investment events — RBAC", () => {
  let viewerCookie = "";
  beforeAll(async () => {
    if (!ADMIN_PASSWORD || !VIEWER_PASSWORD) throw new Error("ADMIN/VIEWER passwords missing");
    viewerCookie = await login("demo-socio@atlas-exemplo.com.br", VIEWER_PASSWORD);
  });

  const ops: Array<{ m: "get" | "post" | "patch" | "delete"; path: string; body?: unknown }> = [
    { m: "get", path: "/api/investments/events" },
    { m: "post", path: "/api/investments/events", body: { investmentProductId: 1, year: 2098, month: 1, kind: "aporte", amount: "1.00" } },
    { m: "patch", path: "/api/investments/events/999999", body: { amount: "2.00" } },
    { m: "delete", path: "/api/investments/events/999999" },
  ];
  for (const ep of ops) {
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
});

describe("Investment events — CRUD, audit, validation", () => {
  let adminCookie = "";
  let bankId = 0;
  let productId = 0;

  beforeAll(async () => {
    adminCookie = await login("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
    await cleanup();
    const bank = await request(app)
      .post("/api/investments/banks")
      .set("Cookie", adminCookie)
      .send({ name: `${PREFIX} CRUD Bank` });
    bankId = bank.body.id;
    const product = await request(app)
      .post("/api/investments/products")
      .set("Cookie", adminCookie)
      .send({ bankId, name: `${PREFIX} CRUD Prod`, kind: "cdb", activeFromYear: TEST_YEAR, activeFromMonth: 1 });
    expect(product.status).toBe(201);
    productId = product.body.id;
  });

  it("creates an event (201), writes an audit row, and rejects extra fields (strict)", async () => {
    const create = await request(app)
      .post("/api/investments/events")
      .set("Cookie", adminCookie)
      .send({ investmentProductId: productId, year: TEST_YEAR, month: 2, kind: "aporte", amount: "1000.00", notes: "teste" });
    expect(create.status).toBe(201);
    expect(create.body.amount).toBe("1000.00");
    expect(create.body.kind).toBe("aporte");
    const eventId = create.body.id as number;

    const audits = await db
      .select()
      .from(auditLogTable)
      .where(sql`${auditLogTable.entity} = 'investment_event' AND ${auditLogTable.entityId} = ${String(eventId)}`);
    expect(audits.some((a) => a.action === "create")).toBe(true);

    const extra = await request(app)
      .post("/api/investments/events")
      .set("Cookie", adminCookie)
      .send({ investmentProductId: productId, year: TEST_YEAR, month: 2, kind: "aporte", amount: "1.00", bogus: true });
    expect(extra.status).toBe(400);
  });

  it("rejects non-positive amounts", async () => {
    for (const amount of ["0.00", "-5.00"]) {
      const res = await request(app)
        .post("/api/investments/events")
        .set("Cookie", adminCookie)
        .send({ investmentProductId: productId, year: TEST_YEAR, month: 2, kind: "aporte", amount });
      expect(res.status).toBe(400);
    }
  });

  it("rejects events outside the product's active window", async () => {
    // Product active from TEST_YEAR/1 — a month before that is invalid.
    const res = await request(app)
      .post("/api/investments/events")
      .set("Cookie", adminCookie)
      .send({ investmentProductId: productId, year: TEST_YEAR - 1, month: 12, kind: "aporte", amount: "1.00" });
    expect(res.status).toBe(400);
  });

  it("patches and deletes an event (204)", async () => {
    const create = await request(app)
      .post("/api/investments/events")
      .set("Cookie", adminCookie)
      .send({ investmentProductId: productId, year: TEST_YEAR, month: 3, kind: "aporte", amount: "50.00" });
    const id = create.body.id as number;

    const patch = await request(app)
      .patch(`/api/investments/events/${id}`)
      .set("Cookie", adminCookie)
      .send({ amount: "75.00", kind: "resgate" });
    expect(patch.status).toBe(200);
    expect(patch.body.amount).toBe("75.00");
    expect(patch.body.kind).toBe("resgate");

    const patchExtra = await request(app)
      .patch(`/api/investments/events/${id}`)
      .set("Cookie", adminCookie)
      .send({ bogus: 1 });
    expect(patchExtra.status).toBe(400);

    const del = await request(app).delete(`/api/investments/events/${id}`).set("Cookie", adminCookie);
    expect(del.status).toBe(204);

    const missing = await request(app).delete(`/api/investments/events/${id}`).set("Cookie", adminCookie);
    expect(missing.status).toBe(404);
  });

  it("auto-creates an opening aporte when a product is created with a principal", async () => {
    const product = await request(app)
      .post("/api/investments/products")
      .set("Cookie", adminCookie)
      .send({ bankId, name: `${PREFIX} Opening Prod`, kind: "cdb", principalAmount: "40000.00", activeFromYear: TEST_YEAR, activeFromMonth: 1 });
    expect(product.status).toBe(201);
    const events = await request(app)
      .get(`/api/investments/events?productId=${product.body.id}`)
      .set("Cookie", adminCookie);
    expect(events.status).toBe(200);
    expect(events.body).toHaveLength(1);
    expect(events.body[0].kind).toBe("aporte");
    expect(events.body[0].amount).toBe("40000.00");
    expect(events.body[0].month).toBe(1);
  });
});

describe("Investment events — acceptance yields & effective principal", () => {
  let adminCookie = "";
  let productId = 0;

  beforeAll(async () => {
    adminCookie = await login("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
    await cleanup();

    const bank = await request(app)
      .post("/api/investments/banks")
      .set("Cookie", adminCookie)
      .send({ name: `${PREFIX} Acc Bank` });
    // No opening principal — we drive everything through explicit events.
    const product = await request(app)
      .post("/api/investments/products")
      .set("Cookie", adminCookie)
      .send({ bankId: bank.body.id, name: `${PREFIX} Acc Prod`, kind: "cdb", activeFromYear: TEST_YEAR, activeFromMonth: 1 });
    productId = product.body.id;

    const events = [
      { month: 1, kind: "aporte", amount: "65000.00" },
      { month: 3, kind: "aporte", amount: "10000.00" },
      { month: 4, kind: "resgate", amount: "5000.00" },
    ];
    for (const e of events) {
      const res = await request(app)
        .post("/api/investments/events")
        .set("Cookie", adminCookie)
        .send({ investmentProductId: productId, year: TEST_YEAR, ...e });
      expect(res.status).toBe(201);
    }

    const gross: Record<number, string> = { 1: "65000.00", 2: "65300.00", 3: "75400.00", 4: "70550.00" };
    for (const month of [1, 2, 3, 4]) {
      const res = await request(app)
        .put(`/api/investments/positions/${TEST_YEAR}/${month}`)
        .set("Cookie", adminCookie)
        .send({ positions: [{ investmentProductId: productId, grossValue: gross[month], irProvision: "0.00" }] });
      expect(res.status).toBe(200);
    }
  });

  const expected: Record<number, { principal: string; yield: string }> = {
    1: { principal: "65000.00", yield: "0.00" },
    2: { principal: "65000.00", yield: "300.00" },
    3: { principal: "75000.00", yield: "100.00" },
    4: { principal: "70000.00", yield: "150.00" },
  };
  for (const month of [1, 2, 3, 4]) {
    it(`month ${month}: principal=${expected[month]!.principal}, yield=${expected[month]!.yield}`, async () => {
      const row = await getRow(adminCookie, month, productId);
      expect(row?.principalAmount).toBe(expected[month]!.principal);
      expect(row?.monthYield).toBe(expected[month]!.yield);
    });
  }
});

describe("Investment events — cash isolation", () => {
  let adminCookie = "";
  const MONTH = 1;

  beforeAll(async () => {
    adminCookie = await login("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
    await cleanup();
  });

  async function seedCashflow(saldoFinalCaixa: string): Promise<void> {
    await db.insert(importsTable).values({
      kind: "cashflow_csv",
      originalFilename: `${PREFIX}-fake-${TEST_YEAR}-${MONTH}.csv`,
      fileHash: `${PREFIX}-${TEST_YEAR}-${MONTH}-${saldoFinalCaixa}-${Date.now()}`,
      bytes: 1,
      rowCount: 1,
      status: "success",
      coveredPeriods: [{ year: TEST_YEAR, month: MONTH }],
      rawPayload: { parsed: { monthlyTotals: [{ year: TEST_YEAR, month: MONTH, saldoFinalCaixa }] } },
    });
  }

  it("registering aporte/resgate events never changes the reconciliation difference", async () => {
    // Zero any pre-existing active included accounts for this period.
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
    await seedCashflow("1000.00");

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
    expect(before.body.difference).toBe("0.00");
    expect(before.body.status).toBe("ok");

    // Register investment events (aporte + resgate) — these must not leak into cash.
    const bank = await request(app)
      .post("/api/investments/banks")
      .set("Cookie", adminCookie)
      .send({ name: `${PREFIX} Iso Bank` });
    const product = await request(app)
      .post("/api/investments/products")
      .set("Cookie", adminCookie)
      .send({ bankId: bank.body.id, name: `${PREFIX} Iso Prod`, kind: "cdb", activeFromYear: TEST_YEAR, activeFromMonth: MONTH });
    for (const e of [
      { kind: "aporte", amount: "500000.00" },
      { kind: "resgate", amount: "123456.78" },
    ]) {
      const r = await request(app)
        .post("/api/investments/events")
        .set("Cookie", adminCookie)
        .send({ investmentProductId: product.body.id, year: TEST_YEAR, month: MONTH, ...e });
      expect(r.status).toBe(201);
    }

    const after = await request(app)
      .get(`/api/reconciliations/${TEST_YEAR}/${MONTH}`)
      .set("Cookie", adminCookie);
    expect(after.body.difference).toBe(before.body.difference);
    expect(after.body.manualCashTotal).toBe(before.body.manualCashTotal);
    expect(after.body.status).toBe(before.body.status);
  });
});
