import { beforeAll, afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import { and, eq, sql } from "drizzle-orm";
import {
  auditLogTable,
  cashAccountsTable,
  cashBalancesTable,
  db,
  importsTable,
  investmentPositionsTable,
  investmentProductsTable,
  monthlyCommentariesTable,
  monthlyBillingsTable,
  pool,
  periodEventsTable,
  periodsTable,
} from "@workspace/db";
import app from "../src/app";

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "";
const VIEWER_PASSWORD = process.env.VIEWER_PASSWORD ?? "";
const TEST_YEAR = 2094;
const TEST_MONTH = 8;
const ENTITY_ID = `${TEST_YEAR}-${String(TEST_MONTH).padStart(2, "0")}`;
const URL = `/api/closing/${TEST_YEAR}/${TEST_MONTH}/publish`;
const REOPEN_URL = `/api/closing/${TEST_YEAR}/${TEST_MONTH}/reopen`;
const DASHBOARD_URL = `/api/dashboard/${TEST_YEAR}/${TEST_MONTH}/investments`;
const COMMENTARY_GATE =
  "Publique o comentário analítico do mês antes de publicar o fechamento.";
const IMPORT_PREFIX = `PUBLISH-CLOSING-TEST-${TEST_YEAR}-${TEST_MONTH}`;
const CHECK_NAMES = [
  "cashflow",
  "cashBalances",
  "investments",
  "mappings",
  "reconciliation",
  "balanceIdentity",
  "billing",
  "commentary",
] as const;

let adminCookie = "";
let viewerCookie = "";
let adminUserId = 0;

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
  await db.delete(monthlyBillingsTable).where(and(eq(monthlyBillingsTable.year, TEST_YEAR), eq(monthlyBillingsTable.month, TEST_MONTH)));
  await db
    .delete(auditLogTable)
    .where(
      and(
        eq(auditLogTable.entity, "period"),
        eq(auditLogTable.entityId, ENTITY_ID),
      ),
    );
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
    .delete(periodsTable)
    .where(
      and(eq(periodsTable.year, TEST_YEAR), eq(periodsTable.month, TEST_MONTH)),
    );
  await db
    .delete(importsTable)
    .where(sql`${importsTable.originalFilename} like ${`${IMPORT_PREFIX}%`}`);
}

async function seedPeriod(state: "draft" | "validated" | "published" | "reopened") {
  await db.insert(periodsTable).values({
    year: TEST_YEAR,
    month: TEST_MONTH,
    state,
    validatedBy: state === "draft" ? null : adminUserId,
    validatedAt: state === "draft" ? null : new Date("2094-09-01T12:00:00Z"),
    publishedBy: state === "published" ? adminUserId : null,
    publishedAt: state === "published" ? new Date("2094-09-02T12:00:00Z") : null,
  });
}

async function seedCommentary(opts?: {
  status?: "draft" | "edited" | "published";
  publishedCommentary?: string | null;
}) {
  const hasPublishedBody =
    opts != null &&
    Object.prototype.hasOwnProperty.call(opts, "publishedCommentary");
  await db.insert(monthlyCommentariesTable).values({
    year: TEST_YEAR,
    month: TEST_MONTH,
    status: opts?.status ?? "published",
    publishedCommentary: hasPublishedBody
      ? opts!.publishedCommentary
      : "Comentário executivo aprovado.",
    publishedBy: adminUserId,
    publishedAt: new Date("2094-09-02T11:00:00Z"),
  });
}

function isActiveForTestPeriod(row: {
  activeFromYear: number;
  activeFromMonth: number;
  activeToYear: number | null;
  activeToMonth: number | null;
}): boolean {
  const period = TEST_YEAR * 100 + TEST_MONTH;
  const start = row.activeFromYear * 100 + row.activeFromMonth;
  const end =
    row.activeToYear == null || row.activeToMonth == null
      ? Number.POSITIVE_INFINITY
      : row.activeToYear * 100 + row.activeToMonth;
  return start <= period && period <= end;
}

async function seedCompliantTechnicalSnapshot(): Promise<void> {
  await db.insert(monthlyBillingsTable).values({ year: TEST_YEAR, month: TEST_MONTH, servicos: "0.00", produtos: "0.00" });
  const accounts = (await db.select().from(cashAccountsTable)).filter(
    (account) => account.includedInCashflowTotal && isActiveForTestPeriod(account),
  );
  expect(accounts.length).toBeGreaterThan(0);
  await db.insert(cashBalancesTable).values(
    accounts.map((account) => ({
      cashAccountId: account.id,
      year: TEST_YEAR,
      month: TEST_MONTH,
      balance: "0.00",
      enteredBy: adminUserId,
    })),
  );

  const products = (await db.select().from(investmentProductsTable)).filter(
    isActiveForTestPeriod,
  );
  if (products.length > 0) {
    await db.insert(investmentPositionsTable).values(
      products.map((product) => ({
        investmentProductId: product.id,
        year: TEST_YEAR,
        month: TEST_MONTH,
        grossValue: "0.00",
        irProvision: "0.00",
        netValue: "0.00",
        monthYield: "0.00",
        enteredBy: adminUserId,
      })),
    );
  }

  await db.insert(importsTable).values({
    kind: "cashflow_csv",
    originalFilename: `${IMPORT_PREFIX}.csv`,
    fileHash: `${IMPORT_PREFIX}-hash`,
    bytes: 1,
    rowCount: 0,
    importedBy: adminUserId,
    status: "success",
    coveredPeriods: [{ year: TEST_YEAR, month: TEST_MONTH }],
    rawPayload: {
      parsed: {
        monthlyTotals: [
          {
            year: TEST_YEAR,
            month: TEST_MONTH,
            saldoInicialCaixa: "0.00",
            saldoFinalCaixa: "0.00",
          },
        ],
      },
    },
  });
}

function expectFullCheckMatrix(
  checks: Record<string, { pass: boolean; message: string }>,
): void {
  expect(Object.keys(checks).sort()).toEqual([...CHECK_NAMES].sort());
  for (const name of CHECK_NAMES) {
    expect(checks[name]).toEqual({
      pass: expect.any(Boolean),
      message: expect.any(String),
    });
  }
}

beforeAll(async () => {
  if (!ADMIN_PASSWORD || !VIEWER_PASSWORD) {
    throw new Error("ADMIN/VIEWER passwords missing");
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

describe("POST /closing/:year/:month/publish — RBAC and params", () => {
  it("returns 403 for a viewer", async () => {
    const response = await request(app).post(URL).set("Cookie", viewerCookie);
    expect(response.status).toBe(403);
  });

  it("returns 401 without authentication", async () => {
    const response = await request(app).post(URL);
    expect(response.status).toBe(401);
  });

  it("returns 400 for an invalid period", async () => {
    const response = await request(app)
      .post(`/api/closing/${TEST_YEAR}/13/publish`)
      .set("Cookie", adminCookie);
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "Período inválido" });
  });
});

describe("POST /closing/:year/:month/publish — state and commentary gates", () => {
  it("draft -> 422 and tells the admin to validate first", async () => {
    await cleanup();
    await seedPeriod("draft");
    await seedCommentary();

    const response = await request(app).post(URL).set("Cookie", adminCookie);

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      error: "Valide o período antes de publicar o fechamento.",
      year: TEST_YEAR,
      month: TEST_MONTH,
      state: "draft",
      checks: { commentary: { pass: true } },
    });
  });

  it("reopened -> 422 and requires re-validation before re-publishing", async () => {
    await cleanup();
    await seedPeriod("reopened");
    await seedCommentary();

    const response = await request(app).post(URL).set("Cookie", adminCookie);

    expect(response.status).toBe(422);
    expect(response.body.error).toBe(
      "Revalide o período antes de republicar o fechamento.",
    );
    expect(response.body.state).toBe("reopened");
  });

  it("validated with an edited commentary -> 422 with the commentary gate", async () => {
    await cleanup();
    await seedPeriod("validated");
    await seedCompliantTechnicalSnapshot();
    await seedCommentary({
      status: "edited",
      // A body alone must not pass: the status is authoritative too.
      publishedCommentary: "Texto antigo ainda presente.",
    });

    const response = await request(app).post(URL).set("Cookie", adminCookie);

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      error: COMMENTARY_GATE,
      state: "validated",
      checks: {
        commentary: {
          pass: false,
          message: COMMENTARY_GATE,
        },
      },
    });
  });

  it("validated with published status but no published body -> 422", async () => {
    await cleanup();
    await seedPeriod("validated");
    await seedCompliantTechnicalSnapshot();
    await seedCommentary({ status: "published", publishedCommentary: null });

    const response = await request(app).post(URL).set("Cookie", adminCookie);

    expect(response.status).toBe(422);
    expect(response.body.error).toBe(COMMENTARY_GATE);
    expect(response.body.checks.commentary.pass).toBe(false);
  });
});

describe("POST /closing/:year/:month/publish — successful transition", () => {
  it("rejects a validated period when a technical check now fails and returns every check", async () => {
    await cleanup();
    await seedPeriod("validated");
    await seedCommentary();

    const response = await request(app).post(URL).set("Cookie", adminCookie);

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      year: TEST_YEAR,
      month: TEST_MONTH,
      state: "validated",
      checks: { commentary: { pass: true } },
    });
    expectFullCheckMatrix(response.body.checks);
    expect(
      CHECK_NAMES.filter((name) => name !== "commentary").some(
        (name) => response.body.checks[name].pass === false,
      ),
    ).toBe(true);

    const [period] = await db
      .select({ state: periodsTable.state })
      .from(periodsTable)
      .where(
        and(eq(periodsTable.year, TEST_YEAR), eq(periodsTable.month, TEST_MONTH)),
      );
    expect(period?.state).toBe("validated");
  });

  it("waits for a concurrent commentary edit and rejects its committed status", async () => {
    await cleanup();
    await seedPeriod("validated");
    await seedCompliantTechnicalSnapshot();
    await seedCommentary();

    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query(
        "update monthly_commentaries set status = 'edited' where year = $1 and month = $2",
        [TEST_YEAR, TEST_MONTH],
      );

      let settled = false;
      const publishing = Promise.resolve(
        request(app).post(URL).set("Cookie", adminCookie),
      ).then(
        (response) => {
          settled = true;
          return response;
        },
        (error: unknown) => {
          settled = true;
          throw error;
        },
      );

      await new Promise((resolve) => setTimeout(resolve, 75));
      expect(settled).toBe(false);
      await client.query("commit");

      const response = await publishing;
      expect(response.status).toBe(422);
      expect(response.body.state).toBe("validated");
      expect(response.body.checks.commentary.pass).toBe(false);
    } finally {
      await client.query("rollback").catch(() => undefined);
      client.release();
    }
  });

  it("publishes with audit and activates the viewer investments dashboard", async () => {
    await cleanup();
    await seedPeriod("validated");
    await seedCompliantTechnicalSnapshot();
    await seedCommentary();

    const before = await request(app)
      .get(DASHBOARD_URL)
      .set("Cookie", viewerCookie);
    expect(before.status).toBe(404);

    const response = await request(app).post(URL).set("Cookie", adminCookie);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      year: TEST_YEAR,
      month: TEST_MONTH,
      state: "published",
      checks: {
        commentary: {
          pass: true,
          message: "Comentário analítico do mês publicado.",
        },
      },
    });
    expectFullCheckMatrix(response.body.checks);
    for (const name of CHECK_NAMES) {
      expect(response.body.checks[name].pass).toBe(true);
    }

    const [period] = await db
      .select()
      .from(periodsTable)
      .where(
        and(eq(periodsTable.year, TEST_YEAR), eq(periodsTable.month, TEST_MONTH)),
      );
    expect(period).toMatchObject({
      state: "published",
      publishedBy: adminUserId,
    });
    expect(period?.publishedAt).toBeInstanceOf(Date);

    const events = await db
      .select()
      .from(periodEventsTable)
      .where(
        and(
          eq(periodEventsTable.year, TEST_YEAR),
          eq(periodEventsTable.month, TEST_MONTH),
        ),
      );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      fromState: "validated",
      toState: "published",
      byUser: adminUserId,
      reason: "Comentário analítico publicado; fechamento publicado",
    });

    const audits = await db
      .select()
      .from(auditLogTable)
      .where(
        and(
          eq(auditLogTable.entity, "period"),
          eq(auditLogTable.entityId, ENTITY_ID),
          eq(auditLogTable.action, "publish"),
        ),
      );
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      userId: adminUserId,
      payload: expect.objectContaining({
        fromState: "validated",
        toState: "published",
      }),
    });

    const status = await request(app)
      .get(`/api/closing/${TEST_YEAR}/${TEST_MONTH}`)
      .set("Cookie", adminCookie);
    expect(status.status).toBe(200);
    expect(status.body).toMatchObject({
      state: "published",
      publishedAt: expect.any(String),
    });

    const after = await request(app)
      .get(DASHBOARD_URL)
      .set("Cookie", viewerCookie);
    expect(after.status).toBe(200);
    expect(after.body).toMatchObject({ year: TEST_YEAR, month: TEST_MONTH });
  });

  it("already published -> 409 and does not duplicate event or audit rows", async () => {
    await cleanup();
    await seedPeriod("published");
    await seedCommentary();

    const eventCountBefore = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(periodEventsTable)
      .where(
        and(
          eq(periodEventsTable.year, TEST_YEAR),
          eq(periodEventsTable.month, TEST_MONTH),
        ),
      );
    const auditCountBefore = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(auditLogTable)
      .where(
        and(
          eq(auditLogTable.entity, "period"),
          eq(auditLogTable.entityId, ENTITY_ID),
          eq(auditLogTable.action, "publish"),
        ),
      );

    const response = await request(app).post(URL).set("Cookie", adminCookie);
    expect(response.status).toBe(409);
    expect(response.body.error).toBe("Este período já está publicado.");
    expect(response.body.state).toBe("published");

    const eventCountAfter = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(periodEventsTable)
      .where(
        and(
          eq(periodEventsTable.year, TEST_YEAR),
          eq(periodEventsTable.month, TEST_MONTH),
        ),
      );
    const auditCountAfter = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(auditLogTable)
      .where(
        and(
          eq(auditLogTable.entity, "period"),
          eq(auditLogTable.entityId, ENTITY_ID),
          eq(auditLogTable.action, "publish"),
        ),
      );
    expect(eventCountAfter[0]?.count).toBe(eventCountBefore[0]?.count);
    expect(auditCountAfter[0]?.count).toBe(auditCountBefore[0]?.count);
  });

  it("two concurrent publish requests produce one success and one safe conflict", async () => {
    await cleanup();
    await seedPeriod("validated");
    await seedCompliantTechnicalSnapshot();
    await seedCommentary();

    const [first, second] = await Promise.all([
      request(app).post(URL).set("Cookie", adminCookie),
      request(app).post(URL).set("Cookie", adminCookie),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);

    const events = await db
      .select()
      .from(periodEventsTable)
      .where(
        and(
          eq(periodEventsTable.year, TEST_YEAR),
          eq(periodEventsTable.month, TEST_MONTH),
        ),
      );
    const audits = await db
      .select()
      .from(auditLogTable)
      .where(
        and(
          eq(auditLogTable.entity, "period"),
          eq(auditLogTable.entityId, ENTITY_ID),
          eq(auditLogTable.action, "publish"),
        ),
      );
    expect(events).toHaveLength(1);
    expect(audits).toHaveLength(1);
  });
});

describe("POST /closing/:year/:month/reopen", () => {
  it("is admin-only and atomically reopens a published period with its audit trail", async () => {
    await cleanup();
    await seedPeriod("published");
    await seedCommentary();

    expect(
      (await request(app).post(REOPEN_URL).send({ reason: "Correção aprovada." })).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .post(REOPEN_URL)
          .set("Cookie", viewerCookie)
          .send({ reason: "Correção aprovada." })
      ).status,
    ).toBe(403);

    const response = await request(app)
      .post(REOPEN_URL)
      .set("Cookie", adminCookie)
      .send({ reason: "  Correção aprovada para o período.  " });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      year: TEST_YEAR,
      month: TEST_MONTH,
      state: "reopened",
      reason: "Correção aprovada para o período.",
    });

    const [event] = await db
      .select()
      .from(periodEventsTable)
      .where(
        and(
          eq(periodEventsTable.year, TEST_YEAR),
          eq(periodEventsTable.month, TEST_MONTH),
        ),
      );
    expect(event).toMatchObject({
      fromState: "published",
      toState: "reopened",
      byUser: adminUserId,
      reason: "Correção aprovada para o período.",
    });
    const audits = await db
      .select()
      .from(auditLogTable)
      .where(
        and(
          eq(auditLogTable.entity, "period"),
          eq(auditLogTable.entityId, ENTITY_ID),
          eq(auditLogTable.action, "reopen"),
        ),
      );
    expect(audits).toHaveLength(1);
    expect(audits[0]?.userId).toBe(adminUserId);

    const viewerCommentary = await request(app)
      .get(`/api/commentaries/${TEST_YEAR}/${TEST_MONTH}/published`)
      .set("Cookie", viewerCookie);
    expect(viewerCommentary.status).toBe(404);
    const adminCommentary = await request(app)
      .get(`/api/commentaries/${TEST_YEAR}/${TEST_MONTH}`)
      .set("Cookie", adminCookie);
    expect(adminCommentary.status).toBe(200);
    expect(adminCommentary.body.publishedCommentary).toBe("Comentário executivo aprovado.");

    const retry = await request(app)
      .post(REOPEN_URL)
      .set("Cookie", adminCookie)
      .send({ reason: "Segunda tentativa." });
    expect(retry.status).toBe(409);
  });
});