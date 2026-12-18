import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../src/app";
import {
  db,
  investmentBanksTable,
  investmentProductsTable,
  investmentPositionsTable,
  investmentEventsTable,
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

// Isolated far-future period no other suite touches
// (summary=2097, events=2098, phase3=2099/7).
const TEST_YEAR = 2096;
const PREFIX = "SER-TEST";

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
  await db.delete(investmentProductsTable).where(sql`${investmentProductsTable.name} LIKE ${PREFIX + "%"}`);
  await db.delete(investmentBanksTable).where(sql`${investmentBanksTable.name} LIKE ${PREFIX + "%"}`);
}

let adminCookie = "";
let viewerCookie = "";
let prodId = 0;

// Timeline (all on one product so the arithmetic is unambiguous):
//   Jan  — active, no position           → before the series starts
//   Feb  — opening aporte 10.000; gross 10.000 / IR 0    (FIRST data month)
//   Mar  — gross 10.200 / IR 20          → yield +200, return 200/10000
//   Apr  — resgate 3.000; gross 7.100 / IR 10 → yield −100  (NEGATIVE)
//   May  — no position                   → GAP
//   Jun  — gross 7.200 / IR 15           → back after the gap
beforeAll(async () => {
  if (!ADMIN_PASSWORD || !VIEWER_PASSWORD) throw new Error("ADMIN/VIEWER passwords missing");
  adminCookie = await login("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
  viewerCookie = await login("demo-socio@atlas-exemplo.com.br", VIEWER_PASSWORD);
  await cleanup();

  const bank = await request(app)
    .post("/api/investments/banks")
    .set("Cookie", adminCookie)
    .send({ name: `${PREFIX} Bank` });
  expect(bank.status).toBe(201);

  const prod = await request(app)
    .post("/api/investments/products")
    .set("Cookie", adminCookie)
    .send({
      bankId: bank.body.id,
      name: `${PREFIX} Prod`,
      kind: "cdb",
      principalAmount: null,
      activeFromYear: TEST_YEAR,
      activeFromMonth: 1,
      activeToYear: TEST_YEAR,
      activeToMonth: 12,
    });
  expect(prod.status).toBe(201);
  prodId = prod.body.id as number;

  const putPositions = async (month: number, positions: unknown[]) => {
    const r = await request(app)
      .put(`/api/investments/positions/${TEST_YEAR}/${month}`)
      .set("Cookie", adminCookie)
      .send({ positions });
    expect(r.status).toBe(200);
  };
  const addEvent = async (month: number, kind: string, amount: string) => {
    const r = await request(app)
      .post("/api/investments/events")
      .set("Cookie", adminCookie)
      .send({ investmentProductId: prodId, year: TEST_YEAR, month, kind, amount });
    expect(r.status).toBe(201);
  };

  await addEvent(2, "aporte", "10000.00");
  await putPositions(2, [{ investmentProductId: prodId, grossValue: "10000.00", irProvision: "0.00" }]);
  await putPositions(3, [{ investmentProductId: prodId, grossValue: "10200.00", irProvision: "20.00" }]);
  await addEvent(4, "resgate", "3000.00");
  await putPositions(4, [{ investmentProductId: prodId, grossValue: "7100.00", irProvision: "10.00" }]);
  // May intentionally left without a position → gap.
  await putPositions(6, [{ investmentProductId: prodId, grossValue: "7200.00", irProvision: "15.00" }]);
});

afterAll(async () => {
  await cleanup();
});

interface SeriesEntry {
  year: number;
  month: number;
  grossTotal: string | null;
  netTotal: string | null;
  effectivePrincipalTotal: string | null;
  monthYieldTotal: string | null;
  monthReturn: number | null;
}

async function getSummary(month: number) {
  const r = await request(app)
    .get(`/api/investments/summary/${TEST_YEAR}/${month}`)
    .set("Cookie", adminCookie);
  expect(r.status).toBe(200);
  return r.body as {
    netTotal: string;
    effectivePrincipalTotal: string;
    monthYieldTotal: string;
    series: SeriesEntry[];
  };
}

// The suite DB is shared and already holds unrelated products/positions, so a
// series entry must be located by year AND month — never by month alone.
const at = (s: { series: SeriesEntry[] }, month: number) =>
  s.series.find((e) => e.year === TEST_YEAR && e.month === month)!;

/** Earliest recorded competência across the whole DB — where the series must start. */
async function earliestPositionKey(): Promise<number | null> {
  const r = await db.execute<{ k: number | null }>(
    sql`SELECT MIN(${investmentPositionsTable.year} * 100 + ${investmentPositionsTable.month}) AS k
        FROM ${investmentPositionsTable}`,
  );
  const raw = (r.rows?.[0] as { k: number | string | null } | undefined)?.k;
  return raw == null ? null : Number(raw);
}

describe("GET /investments/summary — series RBAC", () => {
  it("viewer → 403 (series stays admin-only)", async () => {
    const r = await request(app)
      .get(`/api/investments/summary/${TEST_YEAR}/6`)
      .set("Cookie", viewerCookie);
    expect(r.status).toBe(403);
  });

  it("unauthenticated → 401", async () => {
    const r = await request(app).get(`/api/investments/summary/${TEST_YEAR}/6`);
    expect(r.status).toBe(401);
  });
});

describe("GET /investments/summary — series range", () => {
  it("starts at the first competência with a recorded position", async () => {
    const s = await getSummary(6);
    const first = await earliestPositionKey();
    expect(first).not.toBeNull();
    expect(s.series[0]!.year * 100 + s.series[0]!.month).toBe(first);
  });

  it("ends exactly at the requested month", async () => {
    const s = await getSummary(4);
    const last = s.series[s.series.length - 1]!;
    expect({ year: last.year, month: last.month }).toEqual({ year: TEST_YEAR, month: 4 });
  });

  it("is chronological and contiguous — no competência is skipped", async () => {
    const s = await getSummary(6);
    const keys = s.series.map((e) => e.year * 100 + e.month);
    expect([...keys].sort((a, b) => a - b)).toEqual(keys);
    // Every step advances exactly one calendar month.
    for (let i = 1; i < s.series.length; i++) {
      const prev = s.series[i - 1]!;
      const cur = s.series[i]!;
      const expected = prev.month === 12
        ? { year: prev.year + 1, month: 1 }
        : { year: prev.year, month: prev.month + 1 };
      expect({ year: cur.year, month: cur.month }).toEqual(expected);
    }
  });

  it("a period before any recorded position returns an empty series without error", async () => {
    // 2020 predates every position in the DB (earliest is 2025).
    const r = await request(app).get(`/api/investments/summary/2020/1`).set("Cookie", adminCookie);
    expect(r.status).toBe(200);
    expect(r.body.series).toEqual([]);
  });
});

describe("GET /investments/summary — series values", () => {
  // Gross/net/yield/return only count products holding a position in the month,
  // so the fixture owns them outright. Effective principal, by design, also
  // counts active products WITHOUT a position — including unrelated ones living
  // in the shared DB — so it is asserted as a delta over a pre-fixture baseline.
  // Lazily memoised rather than a nested beforeAll: this suite shares its DB,
  // so all lifecycle hooks stay at module level.
  let baselinePrincipal: number | null = null;
  async function principalOfFixture(e: SeriesEntry): Promise<number> {
    // TEST_YEAR/1 predates the fixture's first event, so it contributes 0 there.
    baselinePrincipal ??= Number((await getSummary(1)).effectivePrincipalTotal);
    return Number(e.effectivePrincipalTotal) - baselinePrincipal;
  }

  it("first data month: yield 0 against the opening aporte, monthReturn null (never 0)", async () => {
    const e = at(await getSummary(6), 2);
    expect(e.grossTotal).toBe("10000.00");
    expect(e.netTotal).toBe("10000.00");
    expect(await principalOfFixture(e)).toBeCloseTo(10000, 2);
    expect(e.monthYieldTotal).toBe("0.00"); // 10000 − 0 − 10000
    expect(e.monthReturn).toBeNull();
  });

  it("normal month: net is gross minus IR and the return is derived, not stored", async () => {
    const e = at(await getSummary(6), 3);
    expect(e.grossTotal).toBe("10200.00");
    expect(e.netTotal).toBe("10180.00");
    expect(await principalOfFixture(e)).toBeCloseTo(10000, 2);
    expect(e.monthYieldTotal).toBe("200.00");
    expect(e.monthReturn).toBeCloseTo(200 / 10000, 10);
  });

  it("resgate month: negative monthYieldTotal passes through unclamped", async () => {
    const e = at(await getSummary(6), 4);
    // 7100 − 10200 − 0 + 3000 = −100
    expect(e.monthYieldTotal).toBe("-100.00");
    expect(Number(e.monthYieldTotal)).toBeLessThan(0);
    expect(e.monthReturn).toBeCloseTo(-100 / 10200, 10);
    // The resgate also reduces effective principal: 10000 − 3000.
    expect(await principalOfFixture(e)).toBeCloseTo(7000, 2);
  });

  it("month without a recorded position is a gap: every monetary field null", async () => {
    const e = at(await getSummary(6), 5);
    expect(e.grossTotal).toBeNull();
    expect(e.netTotal).toBeNull();
    expect(e.effectivePrincipalTotal).toBeNull();
    expect(e.monthYieldTotal).toBeNull();
    expect(e.monthReturn).toBeNull();
  });

  it("the gap is not interpolated or carried forward from its neighbours", async () => {
    const s = await getSummary(6);
    const gap = at(s, 5);
    const before = at(s, 4);
    const after = at(s, 6);
    expect(before.netTotal).not.toBeNull();
    expect(after.netTotal).not.toBeNull();
    expect(gap.netTotal).toBeNull();
  });
});

describe("GET /investments/summary — series reconciles with the top-level totals", () => {
  it("last series entry equals the top-level totals for the requested month", async () => {
    const s = await getSummary(6);
    const last = s.series[s.series.length - 1]!;
    expect(last.month).toBe(6);
    expect(last.netTotal).toBe(s.netTotal);
    expect(last.effectivePrincipalTotal).toBe(s.effectivePrincipalTotal);
    expect(last.monthYieldTotal).toBe(s.monthYieldTotal);
  });

  it("holds for a month whose totals are negative as well", async () => {
    const s = await getSummary(4);
    const last = s.series[s.series.length - 1]!;
    expect(last.month).toBe(4);
    expect(last.netTotal).toBe(s.netTotal);
    expect(last.monthYieldTotal).toBe(s.monthYieldTotal);
    expect(Number(s.monthYieldTotal)).toBeLessThan(0);
  });

  it("when the requested month is itself a gap, the series reports null while the top-level totals stay 0.00", async () => {
    // Deliberate, documented divergence: the top-level fields keep their
    // established meaning (sum of nothing = "0.00"), while the series says
    // "nothing was recorded" so the chart breaks the line instead of plunging
    // to zero. Pinned here so neither side drifts.
    const s = await getSummary(5);
    expect(s.netTotal).toBe("0.00");
    expect(s.monthYieldTotal).toBe("0.00");

    const last = s.series[s.series.length - 1]!;
    expect({ year: last.year, month: last.month }).toEqual({ year: TEST_YEAR, month: 5 });
    expect(last.netTotal).toBeNull();
    expect(last.grossTotal).toBeNull();
    expect(last.effectivePrincipalTotal).toBeNull();
    expect(last.monthYieldTotal).toBeNull();
    expect(last.monthReturn).toBeNull();
  });

  it("changing the requested month only moves the series end point", async () => {
    const short = await getSummary(3);
    const long = await getSummary(6);
    // The shared prefix is identical — history does not shift under the window.
    expect(short.series).toEqual(long.series.slice(0, short.series.length));
  });
});
