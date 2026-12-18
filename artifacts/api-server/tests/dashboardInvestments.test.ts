import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../src/app";
import {
  db,
  periodsTable,
  investmentBanksTable,
  investmentProductsTable,
  investmentPositionsTable,
  investmentEventsTable,
} from "@workspace/db";
import { and, eq, inArray, sql } from "drizzle-orm";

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

// Isolated far-future year no other suite touches
// (series=2096, summary=2097, events=2098, phase3=2099/7).
const TEST_YEAR = 2095;
const PREFIX = "DASH-TEST";

// Period fixture — one month per closing state, so the gate is exercised
// against every value of the lifecycle rather than just "published vs draft".
const PUBLISHED_WITH_DATA = 1;
const DRAFT = 2;
const VALIDATED = 3;
const REOPENED_WITH_DATA = 4; // has positions on purpose: data must not unlock it
const PUBLISHED_NO_DATA = 5;
const NO_PERIOD_RECORD = 6; // never opened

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
  await db.delete(periodsTable).where(eq(periodsTable.year, TEST_YEAR));
}

let adminCookie = "";
let viewerCookie = "";
let prodId = 0;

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

  const ev = await request(app)
    .post("/api/investments/events")
    .set("Cookie", adminCookie)
    .send({ investmentProductId: prodId, year: TEST_YEAR, month: 1, kind: "aporte", amount: "50000.00" });
  expect(ev.status).toBe(201);

  await putPositions(PUBLISHED_WITH_DATA, [
    { investmentProductId: prodId, grossValue: "50000.00", irProvision: "0.00" },
  ]);
  // A reopened month WITH data — proves the gate reads the period state, not
  // whether numbers happen to exist.
  await putPositions(REOPENED_WITH_DATA, [
    { investmentProductId: prodId, grossValue: "51000.00", irProvision: "120.00" },
  ]);

  // Periods are created here rather than by mutating shared records.
  await db.insert(periodsTable).values([
    { year: TEST_YEAR, month: PUBLISHED_WITH_DATA, state: "published", publishedAt: new Date("2095-02-05T12:00:00Z") },
    { year: TEST_YEAR, month: DRAFT, state: "draft" },
    { year: TEST_YEAR, month: VALIDATED, state: "validated" },
    { year: TEST_YEAR, month: REOPENED_WITH_DATA, state: "reopened" },
    { year: TEST_YEAR, month: PUBLISHED_NO_DATA, state: "published", publishedAt: new Date("2095-06-05T12:00:00Z") },
  ]);
});

afterAll(async () => {
  await cleanup();
});

const dashUrl = (month: number, year: number = TEST_YEAR) =>
  `/api/dashboard/${year}/${month}/investments`;

const NOT_PUBLISHED = "Investimentos ainda não publicados para este período.";

// ---------------------------------------------------------------------------
// GET /dashboard/:year/:month/investments — the published-only gate
// ---------------------------------------------------------------------------

describe("GET /dashboard/:year/:month/investments", () => {
  it("viewer gets 200 with the full summary shape on a published period", async () => {
    const res = await request(app).get(dashUrl(PUBLISHED_WITH_DATA)).set("Cookie", viewerCookie);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ year: TEST_YEAR, month: PUBLISHED_WITH_DATA });
    for (const key of [
      "grossTotal",
      "irTotal",
      "netTotal",
      "effectivePrincipalTotal",
      "monthYieldTotal",
      "aportesTotal",
      "resgatesTotal",
    ]) {
      expect(typeof res.body[key], key).toBe("string");
    }
    expect(res.body).toHaveProperty("monthReturn");
    expect(res.body).toHaveProperty("ytdReturn");
    expect(Array.isArray(res.body.byBank)).toBe(true);
    expect(Array.isArray(res.body.byProduct)).toBe(true);
    expect(Array.isArray(res.body.series)).toBe(true);
  });

  it("the series is present and ends on the requested competência", async () => {
    const res = await request(app).get(dashUrl(PUBLISHED_WITH_DATA)).set("Cookie", viewerCookie);
    expect(res.status).toBe(200);
    const series = res.body.series as Array<{ year: number; month: number }>;
    expect(series.length).toBeGreaterThan(0);
    const last = series[series.length - 1]!;
    expect(last.year).toBe(TEST_YEAR);
    expect(last.month).toBe(PUBLISHED_WITH_DATA);
  });

  it("the fixture product's position is visible to the viewer for the published month", async () => {
    const res = await request(app).get(dashUrl(PUBLISHED_WITH_DATA)).set("Cookie", viewerCookie);
    const row = (res.body.byProduct as Array<{ productId: number; grossValue: string | null }>).find(
      (p) => p.productId === prodId,
    );
    expect(row).toBeDefined();
    expect(row!.grossValue).toBe("50000.00");
  });

  it("viewer payload is byte-identical to the admin summary for the same period", async () => {
    const [viewerRes, adminRes] = await Promise.all([
      request(app).get(dashUrl(PUBLISHED_WITH_DATA)).set("Cookie", viewerCookie),
      request(app)
        .get(`/api/investments/summary/${TEST_YEAR}/${PUBLISHED_WITH_DATA}`)
        .set("Cookie", adminCookie),
    ]);
    expect(viewerRes.status).toBe(200);
    expect(adminRes.status).toBe(200);
    expect(viewerRes.body).toEqual(adminRes.body);
  });

  it("admin may call the dashboard endpoint too, with the same payload", async () => {
    const [adminDash, adminSummary] = await Promise.all([
      request(app).get(dashUrl(PUBLISHED_WITH_DATA)).set("Cookie", adminCookie),
      request(app)
        .get(`/api/investments/summary/${TEST_YEAR}/${PUBLISHED_WITH_DATA}`)
        .set("Cookie", adminCookie),
    ]);
    expect(adminDash.status).toBe(200);
    expect(adminDash.body).toEqual(adminSummary.body);
  });

  it("a published period with no positions returns a valid empty summary, not 404", async () => {
    const res = await request(app).get(dashUrl(PUBLISHED_NO_DATA)).set("Cookie", viewerCookie);
    expect(res.status).toBe(200);
    expect(res.body.year).toBe(TEST_YEAR);
    expect(res.body.month).toBe(PUBLISHED_NO_DATA);
    // Nothing was recorded that month, so the money totals are the sum of nothing.
    expect(res.body.grossTotal).toBe("0.00");
    expect(res.body.netTotal).toBe("0.00");
    expect(res.body.monthYieldTotal).toBe("0.00");
    // The fixture product is still active and still listed — as pending.
    const row = (res.body.byProduct as Array<{ productId: number; grossValue: string | null }>).find(
      (p) => p.productId === prodId,
    );
    expect(row).toBeDefined();
    expect(row!.grossValue).toBeNull();
  });

  it("viewer gets 404 on a draft period", async () => {
    const res = await request(app).get(dashUrl(DRAFT)).set("Cookie", viewerCookie);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: NOT_PUBLISHED });
  });

  it("viewer gets 404 on a validated period", async () => {
    const res = await request(app).get(dashUrl(VALIDATED)).set("Cookie", viewerCookie);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: NOT_PUBLISHED });
  });

  it("viewer gets 404 on a reopened period EVEN THOUGH it has recorded positions", async () => {
    const res = await request(app).get(dashUrl(REOPENED_WITH_DATA)).set("Cookie", viewerCookie);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: NOT_PUBLISHED });
    // No financial field may leak alongside the error.
    expect(res.body).not.toHaveProperty("netTotal");
    expect(res.body).not.toHaveProperty("byProduct");
    expect(res.body).not.toHaveProperty("series");
  });

  it("admin is gated the same way — the endpoint is published-only for everyone", async () => {
    const res = await request(app).get(dashUrl(REOPENED_WITH_DATA)).set("Cookie", adminCookie);
    expect(res.status).toBe(404);
  });

  it("viewer gets 404 on a period that was never opened", async () => {
    const res = await request(app).get(dashUrl(NO_PERIOD_RECORD)).set("Cookie", viewerCookie);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: NOT_PUBLISHED });
  });

  it("rejects an invalid period with 400", async () => {
    const res = await request(app).get(dashUrl(13)).set("Cookie", viewerCookie);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Período inválido" });
  });

  it("rejects unauthenticated access with 401", async () => {
    const res = await request(app).get(dashUrl(PUBLISHED_WITH_DATA));
    expect(res.status).toBe(401);
    expect(res.body).not.toHaveProperty("netTotal");
  });
});

// ---------------------------------------------------------------------------
// GET /dashboard/published-periods
// ---------------------------------------------------------------------------

describe("GET /dashboard/published-periods", () => {
  it("rejects unauthenticated access with 401", async () => {
    const res = await request(app).get("/api/dashboard/published-periods");
    expect(res.status).toBe(401);
  });

  it("viewer sees the fixture's published months and none of its other states", async () => {
    const res = await request(app).get("/api/dashboard/published-periods").set("Cookie", viewerCookie);
    expect(res.status).toBe(200);
    const periods = res.body.periods as Array<{ year: number; month: number }>;
    const mine = periods.filter((p) => p.year === TEST_YEAR).map((p) => p.month).sort((a, b) => a - b);
    expect(mine).toEqual([PUBLISHED_WITH_DATA, PUBLISHED_NO_DATA]);
    expect(mine).not.toContain(DRAFT);
    expect(mine).not.toContain(VALIDATED);
    expect(mine).not.toContain(REOPENED_WITH_DATA);
  });

  it("every returned period really is published in the database", async () => {
    const res = await request(app).get("/api/dashboard/published-periods").set("Cookie", viewerCookie);
    expect(res.status).toBe(200);
    const periods = res.body.periods as Array<{ year: number; month: number }>;
    expect(periods.length).toBeGreaterThan(0);

    const rows = await db
      .select({ year: periodsTable.year, month: periodsTable.month, state: periodsTable.state })
      .from(periodsTable)
      .where(
        inArray(
          sql`(${periodsTable.year} * 100 + ${periodsTable.month})`,
          periods.map((p) => p.year * 100 + p.month),
        ),
      );
    expect(rows.length).toBe(periods.length);
    for (const r of rows) {
      expect(r.state, `${r.year}-${r.month}`).toBe("published");
    }
  });

  it("is ordered chronologically and carries publishedAt", async () => {
    const res = await request(app).get("/api/dashboard/published-periods").set("Cookie", viewerCookie);
    const periods = res.body.periods as Array<{ year: number; month: number; publishedAt: string | null }>;
    const keys = periods.map((p) => p.year * 100 + p.month);
    expect(keys).toEqual([...keys].sort((a, b) => a - b));
    const mine = periods.find((p) => p.year === TEST_YEAR && p.month === PUBLISHED_WITH_DATA);
    expect(mine).toBeDefined();
    expect(mine!.publishedAt).toBeTruthy();
  });

  it("admin sees the same published list", async () => {
    const [v, a] = await Promise.all([
      request(app).get("/api/dashboard/published-periods").set("Cookie", viewerCookie),
      request(app).get("/api/dashboard/published-periods").set("Cookie", adminCookie),
    ]);
    expect(a.status).toBe(200);
    expect(a.body).toEqual(v.body);
  });
});

// ---------------------------------------------------------------------------
// RBAC regression — the operational surface must stay admin-only
// ---------------------------------------------------------------------------

describe("RBAC regression: /investments/* stays admin-only", () => {
  const adminOnly = [
    `/api/investments/summary/${TEST_YEAR}/${PUBLISHED_WITH_DATA}`,
    `/api/investments/cross-check/${TEST_YEAR}/${PUBLISHED_WITH_DATA}`,
    `/api/investments/positions/${TEST_YEAR}/${PUBLISHED_WITH_DATA}`,
    "/api/investments/banks",
    "/api/investments/products",
    "/api/investments/events",
  ];

  for (const path of adminOnly) {
    it(`viewer GET ${path} -> 403`, async () => {
      const res = await request(app).get(path).set("Cookie", viewerCookie);
      expect(res.status).toBe(403);
      expect(res.body).not.toHaveProperty("netTotal");
      expect(res.body).not.toHaveProperty("series");
    });
  }

  for (const path of adminOnly) {
    it(`unauthenticated GET ${path} -> 401`, async () => {
      const res = await request(app).get(path);
      expect(res.status).toBe(401);
    });
  }

  it("admin still reaches the operational summary", async () => {
    const res = await request(app)
      .get(`/api/investments/summary/${TEST_YEAR}/${PUBLISHED_WITH_DATA}`)
      .set("Cookie", adminCookie);
    expect(res.status).toBe(200);
  });

  it("publishing a period does not make the operational endpoints readable", async () => {
    // PUBLISHED_WITH_DATA is published; the operational routes must not care.
    const res = await request(app)
      .get(`/api/investments/positions/${TEST_YEAR}/${PUBLISHED_WITH_DATA}`)
      .set("Cookie", viewerCookie);
    expect(res.status).toBe(403);
  });
});

// ---------------------------------------------------------------------------
// Scope of the gate: it authorises a COMPETÊNCIA, not every month the report
// draws on. The evolution chart is historical context belonging to the
// published report, so `series` spans earlier months regardless of their own
// closing state — the spec requires the viewer payload to be identical to the
// admin one ("charts and series behaving exactly as they do for admin").
// These tests pin that deliberate semantics so it cannot change silently.
// ---------------------------------------------------------------------------

describe("historical series scope (deliberate)", () => {
  it("the series of a published month spans earlier, still-unpublished months", async () => {
    const res = await request(app).get(dashUrl(PUBLISHED_NO_DATA)).set("Cookie", viewerCookie);
    expect(res.status).toBe(200);
    const series = res.body.series as Array<{ year: number; month: number; netTotal: string | null }>;
    const reopened = series.find((s) => s.year === TEST_YEAR && s.month === REOPENED_WITH_DATA);
    expect(reopened).toBeDefined();
    // 51000.00 gross − 120.00 IR, recorded in a month that is NOT published.
    expect(reopened!.netTotal).toBe("50880.00");
  });

  it("that historical series is exactly the admin's, with no viewer-only divergence", async () => {
    const [v, a] = await Promise.all([
      request(app).get(dashUrl(PUBLISHED_NO_DATA)).set("Cookie", viewerCookie),
      request(app)
        .get(`/api/investments/summary/${TEST_YEAR}/${PUBLISHED_NO_DATA}`)
        .set("Cookie", adminCookie),
    ]);
    expect(v.body.series).toEqual(a.body.series);
  });

  it("the series still never reaches beyond the requested competência", async () => {
    const res = await request(app).get(dashUrl(PUBLISHED_WITH_DATA)).set("Cookie", viewerCookie);
    const series = res.body.series as Array<{ year: number; month: number }>;
    const beyond = series.filter((s) => s.year * 100 + s.month > TEST_YEAR * 100 + PUBLISHED_WITH_DATA);
    expect(beyond).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The gate must follow the period record, not the data
// ---------------------------------------------------------------------------

describe("published gate follows the period state", () => {
  it("flipping a period to reopened closes viewer access; restoring it reopens", async () => {
    const before = await request(app).get(dashUrl(PUBLISHED_NO_DATA)).set("Cookie", viewerCookie);
    expect(before.status).toBe(200);

    await db
      .update(periodsTable)
      .set({ state: "reopened" })
      .where(and(eq(periodsTable.year, TEST_YEAR), eq(periodsTable.month, PUBLISHED_NO_DATA)));

    const during = await request(app).get(dashUrl(PUBLISHED_NO_DATA)).set("Cookie", viewerCookie);
    expect(during.status).toBe(404);

    const listDuring = await request(app)
      .get("/api/dashboard/published-periods")
      .set("Cookie", viewerCookie);
    expect(
      (listDuring.body.periods as Array<{ year: number; month: number }>).some(
        (p) => p.year === TEST_YEAR && p.month === PUBLISHED_NO_DATA,
      ),
    ).toBe(false);

    await db
      .update(periodsTable)
      .set({ state: "published" })
      .where(and(eq(periodsTable.year, TEST_YEAR), eq(periodsTable.month, PUBLISHED_NO_DATA)));

    const after = await request(app).get(dashUrl(PUBLISHED_NO_DATA)).set("Cookie", viewerCookie);
    expect(after.status).toBe(200);
  });
});
