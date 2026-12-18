import { describe, it, expect, beforeAll, afterAll } from "vitest";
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
  importsTable,
  reconciliationsTable,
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

// Isolated far-future period no other suite touches (events=2098, phase3=2099/7).
const TEST_YEAR = 2097;
const PREFIX = "SUM-TEST";

async function cleanup(): Promise<void> {
  await db.execute(sql`
    DELETE FROM ${investmentEventsTable}
    WHERE ${investmentEventsTable.investmentProductId} IN (
      SELECT ${investmentProductsTable.id} FROM ${investmentProductsTable}
      WHERE ${investmentProductsTable.name} LIKE ${PREFIX + "%"}
    )`);
  await db.execute(sql`
    DELETE FROM ${investmentPositionsTable}
    WHERE ${investmentPositionsTable.investmentProductId} IN (
      SELECT ${investmentProductsTable.id} FROM ${investmentProductsTable}
      WHERE ${investmentProductsTable.name} LIKE ${PREFIX + "%"}
    )`);
  await db
    .delete(cashBalancesTable)
    .where(sql`${cashBalancesTable.year} = ${TEST_YEAR}`);
  await db
    .delete(reconciliationsTable)
    .where(sql`${reconciliationsTable.year} = ${TEST_YEAR}`);
  await db.delete(investmentProductsTable).where(sql`${investmentProductsTable.name} LIKE ${PREFIX + "%"}`);
  await db.delete(investmentBanksTable).where(sql`${investmentBanksTable.name} LIKE ${PREFIX + "%"}`);
  await db.delete(cashAccountsTable).where(sql`${cashAccountsTable.name} LIKE ${PREFIX + "%"}`);
  await db.delete(importsTable).where(sql`${importsTable.originalFilename} LIKE ${PREFIX + "%"}`);
}

let adminCookie = "";
let viewerCookie = "";
let bankAId = 0;
let bankBId = 0;
let prodAId = 0; // opening principal 50.000 in Jan
let prodBId = 0; // opening principal 30.000 in Jan (different bank)
let prodPendingId = 0; // active but never gets a position

beforeAll(async () => {
  if (!ADMIN_PASSWORD || !VIEWER_PASSWORD) throw new Error("ADMIN/VIEWER passwords missing");
  adminCookie = await login("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
  viewerCookie = await login("demo-socio@atlas-exemplo.com.br", VIEWER_PASSWORD);
  await cleanup();

  const mkBank = async (name: string) => {
    const r = await request(app).post("/api/investments/banks").set("Cookie", adminCookie).send({ name });
    expect(r.status).toBe(201);
    return r.body.id as number;
  };
  bankAId = await mkBank(`${PREFIX} Bank A`);
  bankBId = await mkBank(`${PREFIX} Bank B`);

  const mkProd = async (bankId: number, name: string, principal: string | null) => {
    const r = await request(app)
      .post("/api/investments/products")
      .set("Cookie", adminCookie)
      .send({
        bankId,
        name,
        kind: "cdb",
        principalAmount: principal,
        activeFromYear: TEST_YEAR,
        activeFromMonth: 1,
        // Bounded window so these fixtures never leak into other suites'
        // periods (e.g. phase3's 2099/7) when files run concurrently.
        activeToYear: TEST_YEAR,
        activeToMonth: 12,
      });
    expect(r.status).toBe(201);
    return r.body.id as number;
  };
  prodAId = await mkProd(bankAId, `${PREFIX} Prod A`, "50000.00");
  prodBId = await mkProd(bankBId, `${PREFIX} Prod B`, "30000.00");
  prodPendingId = await mkProd(bankBId, `${PREFIX} Prod Pending`, null);

  // Positions:
  //   Jan: A gross 50000 / IR 0;      B gross 30000 / IR 0
  //   Feb: A gross 50500 / IR 100;    B gross 30150 / IR 50
  //     A: yield 500, return 500/50000 = 1%; B: yield 150, return 150/30000 = 0.5%
  //     Portfolio Feb: 650 / 80000 = 0.008125
  //   Mar: A gets an aporte of 10000; A gross 60600 / IR 100 (yield 100)
  //        B: no position (skipped that month)
  //     Portfolio Mar: 100 / (50500 + 10000) = 0.001652892...
  const putPositions = async (month: number, positions: unknown[]) => {
    const r = await request(app)
      .put(`/api/investments/positions/${TEST_YEAR}/${month}`)
      .set("Cookie", adminCookie)
      .send({ positions });
    expect(r.status).toBe(200);
  };
  await putPositions(1, [
    { investmentProductId: prodAId, grossValue: "50000.00", irProvision: "0.00" },
    { investmentProductId: prodBId, grossValue: "30000.00", irProvision: "0.00" },
  ]);
  await putPositions(2, [
    { investmentProductId: prodAId, grossValue: "50500.00", irProvision: "100.00" },
    { investmentProductId: prodBId, grossValue: "30150.00", irProvision: "50.00" },
  ]);
  const ev = await request(app)
    .post("/api/investments/events")
    .set("Cookie", adminCookie)
    .send({ investmentProductId: prodAId, year: TEST_YEAR, month: 3, kind: "aporte", amount: "10000.00" });
  expect(ev.status).toBe(201);
  await putPositions(3, [{ investmentProductId: prodAId, grossValue: "60600.00", irProvision: "100.00" }]);
});

afterAll(async () => {
  await cleanup();
});

describe("GET /investments/summary — RBAC", () => {
  it("viewer → 403", async () => {
    const r = await request(app).get(`/api/investments/summary/${TEST_YEAR}/2`).set("Cookie", viewerCookie);
    expect(r.status).toBe(403);
  });
  it("unauthenticated → 401", async () => {
    const r = await request(app).get(`/api/investments/summary/${TEST_YEAR}/2`);
    expect(r.status).toBe(401);
  });
  it("invalid period → 400", async () => {
    const r = await request(app).get(`/api/investments/summary/${TEST_YEAR}/13`).set("Cookie", adminCookie);
    expect(r.status).toBe(400);
  });
});

interface SummaryProduct {
  productId: number;
  effectivePrincipal: string;
  grossValue: string | null;
  irProvision: string | null;
  netValue: string | null;
  monthYield: string | null;
  monthReturn: number | null;
  accumulatedYield: string | null;
}

async function getSummary(month: number) {
  const r = await request(app).get(`/api/investments/summary/${TEST_YEAR}/${month}`).set("Cookie", adminCookie);
  expect(r.status).toBe(200);
  return r.body as {
    grossTotal: string; irTotal: string; netTotal: string;
    effectivePrincipalTotal: string; monthYieldTotal: string;
    aportesTotal: string; resgatesTotal: string;
    monthReturn: number | null; ytdReturn: number | null;
    byBank: Array<{ bankId: number; bankName: string; netValue: string }>;
    byProduct: SummaryProduct[];
  };
}

const row = (s: { byProduct: SummaryProduct[] }, id: number) =>
  s.byProduct.find((p) => p.productId === id)!;

describe("GET /investments/summary — shape and math", () => {
  it("first month with data: monthReturn is null (no previous month), not 0", async () => {
    const s = await getSummary(1);
    expect(s.monthReturn).toBeNull();
    expect(s.ytdReturn).toBeNull();
    expect(row(s, prodAId).monthReturn).toBeNull();
    // Opening aportes count as movements of January.
    expect(s.aportesTotal).toBe("80000.00");
  });

  it("normal month: totals, per-product returns, and aggregated portfolio return", async () => {
    const s = await getSummary(2);
    expect(s.grossTotal).toBe("80650.00");
    expect(s.irTotal).toBe("150.00");
    expect(s.netTotal).toBe("80500.00");
    // The dev DB also holds long-lived products with an open-ended active
    // window (activeTo = null); they count as active in this far-future fixture
    // year and add their own principal to the global total. Effective principal
    // is the one total that counts active products even without a position, so
    // scope the assertion to the fixture's own products. The global figure is
    // still covered by the byProduct-vs-total consistency check further down.
    const fixturePrincipal = [prodAId, prodBId, prodPendingId].reduce(
      (acc, id) => acc + Number(row(s, id).effectivePrincipal),
      0,
    );
    expect(fixturePrincipal).toBeCloseTo(80000, 2);
    expect(s.monthYieldTotal).toBe("650.00");
    expect(s.aportesTotal).toBe("0.00");
    expect(s.resgatesTotal).toBe("0.00");

    const a = row(s, prodAId);
    expect(a.monthYield).toBe("500.00");
    expect(a.monthReturn).toBeCloseTo(0.01, 10);
    expect(a.netValue).toBe("50400.00");
    expect(a.accumulatedYield).toBe("500.00"); // 50500 − 50000

    // Portfolio: 650 / 80000 — aggregated, NOT (1% + 0.5%) / 2.
    expect(s.monthReturn).toBeCloseTo(650 / 80000, 10);
    // YTD = Feb only (Jan is null and is skipped).
    expect(s.ytdReturn).toBeCloseTo(650 / 80000, 10);
  });

  it("month with an aporte: denominator includes it; pending products returned with nulls", async () => {
    const s = await getSummary(3);
    const a = row(s, prodAId);
    // yield = 60600 − 50500 − 10000 = 100; denom = 50500 + 10000
    expect(a.monthYield).toBe("100.00");
    expect(a.monthReturn).toBeCloseTo(100 / 60500, 10);
    expect(a.effectivePrincipal).toBe("60000.00");
    expect(a.accumulatedYield).toBe("600.00");

    // B has no March position → present, all monetary values null.
    const b = row(s, prodBId);
    expect(b).toBeDefined();
    expect(b.grossValue).toBeNull();
    expect(b.netValue).toBeNull();
    expect(b.monthYield).toBeNull();
    expect(b.monthReturn).toBeNull();
    expect(b.accumulatedYield).toBeNull();
    expect(b.effectivePrincipal).toBe("30000.00");

    // Never-filled product also present as pending.
    expect(row(s, prodPendingId).grossValue).toBeNull();

    expect(s.aportesTotal).toBe("10000.00");
    // Portfolio March return only from A.
    expect(s.monthReturn).toBeCloseTo(100 / 60500, 10);
    // YTD compounds Feb and Mar (Jan null skipped): (1+rF)(1+rM)−1 ≠ rF+rM.
    const rF = 650 / 80000;
    const rM = 100 / 60500;
    expect(s.ytdReturn).toBeCloseTo((1 + rF) * (1 + rM) - 1, 10);
    expect(s.ytdReturn).not.toBeCloseTo(rF + rM, 12);
  });

  it("totals equal the sum of per-product rows", async () => {
    const s = await getSummary(2);
    const sum = (f: (p: SummaryProduct) => string | null) =>
      s.byProduct.reduce((acc, p) => acc + Math.round(Number(f(p) ?? "0") * 100), 0);
    expect(sum((p) => p.grossValue)).toBe(Math.round(Number(s.grossTotal) * 100));
    expect(sum((p) => p.irProvision)).toBe(Math.round(Number(s.irTotal) * 100));
    expect(sum((p) => p.netValue)).toBe(Math.round(Number(s.netTotal) * 100));
    expect(sum((p) => p.effectivePrincipal)).toBe(Math.round(Number(s.effectivePrincipalTotal) * 100));
    // netValue = gross − IR per product
    for (const p of s.byProduct) {
      if (p.grossValue == null) continue;
      expect(Number(p.netValue)).toBeCloseTo(Number(p.grossValue) - Number(p.irProvision), 6);
      expect(Number(p.accumulatedYield)).toBeCloseTo(Number(p.grossValue) - Number(p.effectivePrincipal), 6);
    }
    // byBank sums to netTotal
    const bankSum = s.byBank.reduce((acc, b) => acc + Math.round(Number(b.netValue) * 100), 0);
    expect(bankSum).toBe(Math.round(Number(s.netTotal) * 100));
    // Pre-existing (real) products may also be active in the test year; only
    // assert that our fixture banks are present with the expected nets.
    const bankIds = s.byBank.map((b) => b.bankId);
    expect(bankIds).toContain(bankAId);
    expect(bankIds).toContain(bankBId);
    expect(s.byBank.find((b) => b.bankId === bankAId)!.netValue).toBe("50400.00");
    expect(s.byBank.find((b) => b.bankId === bankBId)!.netValue).toBe("30100.00");
  });

  it("month with no data at all returns a valid empty-state payload", async () => {
    const s = await getSummary(12);
    // No positions exist for the test year's December → totals at zero,
    // monthReturn null, and every product (ours and any pre-existing active
    // ones) is listed as pending with null monetary values.
    expect(s.grossTotal).toBe("0.00");
    expect(s.netTotal).toBe("0.00");
    expect(s.monthYieldTotal).toBe("0.00");
    expect(s.monthReturn).toBeNull();
    const mine = [prodAId, prodBId, prodPendingId];
    expect(s.byProduct.filter((p) => mine.includes(p.productId)).length).toBe(3);
    for (const p of s.byProduct) expect(p.grossValue).toBeNull();
  });
});

describe("YTD includes products no longer active in the requested month", () => {
  it("a product active Jan–Mar still contributes its returns to June's ytdReturn", async () => {
    // Isolated bank/product ended in March; positions Jan/Feb give it a
    // well-defined February return. Requesting June must still compound it.
    const bank = await request(app)
      .post("/api/investments/banks")
      .set("Cookie", adminCookie)
      .send({ name: `${PREFIX} Ended Bank` });
    const prod = await request(app)
      .post("/api/investments/products")
      .set("Cookie", adminCookie)
      .send({
        bankId: bank.body.id,
        name: `${PREFIX} Ended Prod`,
        kind: "cdb",
        principalAmount: "20000.00",
        activeFromYear: TEST_YEAR,
        activeFromMonth: 1,
        activeToYear: TEST_YEAR,
        activeToMonth: 3,
      });
    expect(prod.status).toBe(201);
    // February position: gross 20200 over Jan gross 20000 → yield 200, return 1%.
    for (const [month, gross] of [[1, "20000.00"], [2, "20200.00"]] as const) {
      const r = await request(app)
        .put(`/api/investments/positions/${TEST_YEAR}/${month}`)
        .set("Cookie", adminCookie)
        .send({ positions: [{ investmentProductId: prod.body.id, grossValue: gross, irProvision: "0.00" }] });
      expect(r.status).toBe(200);
    }

    const s4 = await getSummary(4); // after the product's window, before other fixtures' months
    // It is not active in April → not in byProduct…
    expect(s4.byProduct.some((p) => p.productId === prod.body.id)).toBe(false);
    // …but February's portfolio return (which now includes its 200/20000)
    // must still feed the compounded YTD.
    const rFeb = (650 + 200) / (80000 + 20000);
    const rMar = 100 / 60500;
    expect(s4.ytdReturn).toBeCloseTo((1 + rFeb) * (1 + rMar) - 1, 10);
  });
});

describe("Isolation invariant — summary/positions never touch reconciliation", () => {
  it("reconciliation difference is unchanged whether or not investment positions exist", async () => {
    const M = 6; // untouched month within the isolated year
    // Fake confirmed cashflow import with a known closing balance.
    await db.insert(importsTable).values({
      kind: "cashflow_csv",
      originalFilename: `${PREFIX}-fake-${TEST_YEAR}-${M}.csv`,
      fileHash: `${PREFIX}-${TEST_YEAR}-${M}-${Date.now()}`,
      bytes: 1,
      rowCount: 1,
      status: "success",
      coveredPeriods: [{ year: TEST_YEAR, month: M }],
      rawPayload: { parsed: { monthlyTotals: [{ year: TEST_YEAR, month: M, saldoFinalCaixa: "2500.00" }] } },
    });
    // Zero out every pre-existing included cash account for the period, then
    // add our own account matching the closing balance.
    const list = await request(app)
      .get(`/api/cash-accounts?activeOn=${TEST_YEAR}-${String(M).padStart(2, "0")}`)
      .set("Cookie", adminCookie);
    const zeroBalances = (list.body as Array<{ id: number; includedInCashflowTotal: boolean }>)
      .filter((a) => a.includedInCashflowTotal)
      .map((a) => ({ cashAccountId: a.id, balance: "0.00" }));
    const acc = await request(app)
      .post("/api/cash-accounts")
      .set("Cookie", adminCookie)
      .send({
        name: `${PREFIX} RecAcc`,
        kind: "bank",
        includedInCashflowTotal: true,
        activeFromYear: TEST_YEAR,
        activeFromMonth: M,
        activeToYear: TEST_YEAR,
        activeToMonth: M,
      });
    expect(acc.status).toBe(201);
    const put = await request(app)
      .put(`/api/cash-balances/${TEST_YEAR}/${M}`)
      .set("Cookie", adminCookie)
      .send({ balances: [...zeroBalances, { cashAccountId: acc.body.id, balance: "2500.00" }] });
    expect(put.status).toBe(200);

    const before = await request(app)
      .get(`/api/reconciliations/${TEST_YEAR}/${M}`)
      .set("Cookie", adminCookie);
    expect(before.status).toBe(200);

    // Now record investment positions + an event for the same period…
    const evr = await request(app)
      .post("/api/investments/events")
      .set("Cookie", adminCookie)
      .send({ investmentProductId: prodBId, year: TEST_YEAR, month: M, kind: "aporte", amount: "7777.00" });
    expect(evr.status).toBe(201);
    const posr = await request(app)
      .put(`/api/investments/positions/${TEST_YEAR}/${M}`)
      .set("Cookie", adminCookie)
      .send({ positions: [{ investmentProductId: prodBId, grossValue: "99999.00", irProvision: "999.00" }] });
    expect(posr.status).toBe(200);
    // …and read the summary (informational only).
    await getSummary(M);

    const after = await request(app)
      .get(`/api/reconciliations/${TEST_YEAR}/${M}`)
      .set("Cookie", adminCookie);
    expect(after.status).toBe(200);
    expect(after.body.difference).toBe(before.body.difference);
    expect(after.body.manualCashTotal).toBe(before.body.manualCashTotal);
    expect(after.body.status).toBe(before.body.status);
  });
});
