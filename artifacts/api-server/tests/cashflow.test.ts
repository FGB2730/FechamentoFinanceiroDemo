import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import {
  auditLogTable,
  cashflowEntriesTable,
  db,
  importsTable,
  periodEventsTable,
  periodsTable,
  sourceCategoriesTable,
} from "@workspace/db";
import app from "../src/app";

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "";
const VIEWER_PASSWORD = process.env.VIEWER_PASSWORD ?? "";
const REPORT_YEAR = 2092;
const REPORT_MONTH = 5;
const REPORT_FILE_HASH = "cashflow-report-isolated-2092-05";
const REPORT_SOURCE_PATH = "cashflow-report-isolated > entradas-saidas";

beforeAll(async () => {
  const [cashflowImport] = await db
    .insert(importsTable)
    .values({
      kind: "cashflow_csv",
      originalFilename: "cashflow-report-isolated.csv",
      fileHash: REPORT_FILE_HASH,
      bytes: 1,
      rowCount: 2,
      status: "success",
      coveredPeriods: [{ year: REPORT_YEAR, month: REPORT_MONTH }],
      rawPayload: {
        parsed: {
          monthlyTotals: [
            {
              year: REPORT_YEAR,
              month: REPORT_MONTH,
              saldoInicialCaixa: "100.00",
              saldoFinalCaixa: "150.00",
            },
          ],
        },
      },
    })
    .returning({ id: importsTable.id });
  const [source] = await db
    .insert(sourceCategoriesTable)
    .values({
      rawName: "Cashflow report isolated",
      rawPath: REPORT_SOURCE_PATH,
      normalizedName: "cashflow-report-isolated",
    })
    .returning({ id: sourceCategoriesTable.id });
  await db.insert(cashflowEntriesTable).values([
    {
      importId: cashflowImport!.id,
      sourceCategoryId: source!.id,
      year: REPORT_YEAR,
      month: REPORT_MONTH,
      amount: "100.00",
      isCurrent: true,
    },
    {
      importId: cashflowImport!.id,
      sourceCategoryId: source!.id,
      year: REPORT_YEAR,
      month: REPORT_MONTH,
      amount: "-50.00",
      isCurrent: true,
    },
  ]);
  await db.insert(periodsTable).values({
    year: REPORT_YEAR,
    month: REPORT_MONTH,
    state: "published",
  });
});

afterAll(async () => {
  await db
    .delete(cashflowEntriesTable)
    .where(
      and(
        eq(cashflowEntriesTable.year, REPORT_YEAR),
        eq(cashflowEntriesTable.month, REPORT_MONTH),
      ),
    );
  await db
    .delete(periodsTable)
    .where(and(eq(periodsTable.year, REPORT_YEAR), eq(periodsTable.month, REPORT_MONTH)));
  await db.delete(sourceCategoriesTable).where(eq(sourceCategoriesTable.rawPath, REPORT_SOURCE_PATH));
  await db.delete(importsTable).where(eq(importsTable.fileHash, REPORT_FILE_HASH));
});

async function loginAs(email: string, password: string): Promise<string> {
  const res = await request(app)
    .post("/api/auth/login")
    .send({ email, password })
    .set("Content-Type", "application/json");
  expect(res.status).toBe(200);
  const cookies = res.headers["set-cookie"] as unknown as string[] | string;
  const arr = Array.isArray(cookies) ? cookies : [cookies as string];
  return arr.find((c) => c?.startsWith("demo.sid="))!.split(";")[0]!;
}

describe("GET /api/cashflow/:year/:month", () => {
  let adminCookie = "";
  let viewerCookie = "";

  beforeAll(async () => {
    adminCookie = await loginAs("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
    viewerCookie = await loginAs("demo-socio@atlas-exemplo.com.br", VIEWER_PASSWORD);
  });

  // ── Auth ────────────────────────────────────────────────────────────────

  it("returns 401 for unauthenticated requests", async () => {
    const res = await request(app).get(`/api/cashflow/${REPORT_YEAR}/${REPORT_MONTH}`);
    expect(res.status).toBe(401);
  });

  it("viewer can access the endpoint", async () => {
    const res = await request(app)
      .get(`/api/cashflow/${REPORT_YEAR}/${REPORT_MONTH}`)
      .set("Cookie", viewerCookie);
    expect(res.status).toBe(200);
  });

  // ── Response shape ───────────────────────────────────────────────────────

  it("returns a valid report shape for an isolated period with data", async () => {
    const res = await request(app)
      .get(`/api/cashflow/${REPORT_YEAR}/${REPORT_MONTH}`)
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    const body = res.body as Record<string, unknown>;

    expect(body).toHaveProperty("year", REPORT_YEAR);
    expect(body).toHaveProperty("month", REPORT_MONTH);
    expect(body).toHaveProperty("hasData");
    expect(body).toHaveProperty("totals");
    expect(body).toHaveProperty("operatingSummary");
    expect(body).toHaveProperty("categories");
    expect(body).toHaveProperty("unmapped");
    expect(body).toHaveProperty("availableFunds");
    expect(body).toHaveProperty("operatingAnalysis");
  });

  it("returns null cash and total when the period has incomplete manual balances", async () => {
    const res = await request(app)
      .get(`/api/cashflow/${REPORT_YEAR}/${REPORT_MONTH}`)
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    expect(res.body.availableFunds.cashInAccounts).toBeNull();
    expect(
      typeof res.body.availableFunds.investmentsNet === "number" ||
        res.body.availableFunds.investmentsNet === null,
    ).toBe(true);
    expect(res.body.availableFunds.total).toBeNull();
  });

  it("returns an identical published payload to viewer and admin", async () => {
    const [viewer, admin] = await Promise.all([
      request(app)
        .get(`/api/cashflow/${REPORT_YEAR}/${REPORT_MONTH}`)
        .set("Cookie", viewerCookie),
      request(app)
        .get(`/api/cashflow/${REPORT_YEAR}/${REPORT_MONTH}`)
        .set("Cookie", adminCookie),
    ]);

    expect(viewer.status).toBe(200);
    expect(admin.status).toBe(200);
    expect(viewer.body).toEqual(admin.body);
  });

  it("hasData=true and totals are non-zero for the isolated period", async () => {
    const res = await request(app)
      .get(`/api/cashflow/${REPORT_YEAR}/${REPORT_MONTH}`)
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    const body = res.body as {
      hasData: boolean;
      totals: { entradas: number; saidas: number; resultado: number; saldoFinal: number | null };
    };

    expect(body.hasData).toBe(true);
    expect(body.totals.entradas).toBeGreaterThan(0);
    expect(body.totals.saidas).toBeLessThan(0);
    expect(typeof body.totals.resultado).toBe("number");
  });

  it("totals.resultado equals entradas + saidas", async () => {
    const res = await request(app)
      .get(`/api/cashflow/${REPORT_YEAR}/${REPORT_MONTH}`)
      .set("Cookie", adminCookie);

    const { totals } = res.body as { totals: { entradas: number; saidas: number; resultado: number } };
    expect(totals.resultado).toBeCloseTo(totals.entradas + totals.saidas, 2);
  });

  it("saldoFinal is a number (from import rawPayload)", async () => {
    const res = await request(app)
      .get(`/api/cashflow/${REPORT_YEAR}/${REPORT_MONTH}`)
      .set("Cookie", adminCookie);

    const { totals } = res.body as { totals: { saldoFinal: unknown } };
    expect(typeof totals.saldoFinal === "number" || totals.saldoFinal === null).toBe(true);
  });

  it("categories is a non-empty array with expected fields", async () => {
    const res = await request(app)
      .get(`/api/cashflow/${REPORT_YEAR}/${REPORT_MONTH}`)
      .set("Cookie", adminCookie);

    const { categories } = res.body as {
      categories: Array<{
        managerialCategoryId: number;
        code: string;
        name: string;
        amount: number;
        children: unknown[];
        sourceBreakdown: unknown[];
      }>;
    };
    expect(Array.isArray(categories)).toBe(true);
    expect(categories.length).toBeGreaterThan(0);

    const first = categories[0]!;
    expect(typeof first.managerialCategoryId).toBe("number");
    expect(typeof first.code).toBe("string");
    expect(typeof first.name).toBe("string");
    expect(typeof first.amount).toBe("number");
    expect(Array.isArray(first.children)).toBe(true);
    expect(Array.isArray(first.sourceBreakdown)).toBe(true);
  });

  it("operatingSummary fields are present and numeric", async () => {
    const res = await request(app)
      .get(`/api/cashflow/${REPORT_YEAR}/${REPORT_MONTH}`)
      .set("Cookie", adminCookie);

    const os = res.body.operatingSummary as Record<string, number>;
    const fields = [
      "receitaOperacional",
      "receitaFinanceira",
      "cpv",
      "margemBruta",
      "despesasOperacionais",
      "resultadoOperacional",
      "nonOperatingMovements",
    ];
    for (const f of fields) {
      expect(typeof os[f]).toBe("number");
    }
  });

  it("margemBruta = receitaOperacional + cpv", async () => {
    const res = await request(app)
      .get(`/api/cashflow/${REPORT_YEAR}/${REPORT_MONTH}`)
      .set("Cookie", adminCookie);

    const os = res.body.operatingSummary as {
      receitaOperacional: number;
      cpv: number;
      margemBruta: number;
    };
    expect(os.margemBruta).toBeCloseTo(os.receitaOperacional + os.cpv, 2);
  });

  it("resultadoOperacional = margemBruta + despesasOperacionais", async () => {
    const res = await request(app)
      .get(`/api/cashflow/${REPORT_YEAR}/${REPORT_MONTH}`)
      .set("Cookie", adminCookie);

    const os = res.body.operatingSummary as {
      margemBruta: number;
      despesasOperacionais: number;
      resultadoOperacional: number;
    };
    expect(os.resultadoOperacional).toBeCloseTo(os.margemBruta + os.despesasOperacionais, 2);
  });

  it("importInfo has id, filename and importedAt for the isolated period", async () => {
    const res = await request(app)
      .get(`/api/cashflow/${REPORT_YEAR}/${REPORT_MONTH}`)
      .set("Cookie", adminCookie);

    const info = res.body.importInfo as {
      id: number;
      filename: string;
      importedAt: string;
    } | null;
    expect(info).not.toBeNull();
    expect(typeof info!.id).toBe("number");
    expect(typeof info!.filename).toBe("string");
    expect(typeof info!.importedAt).toBe("string");
  });

  // ── No-data period ───────────────────────────────────────────────────────

  it("hasData=false and latestAvailable set for a period with no data (2020/1)", async () => {
    const res = await request(app)
      .get("/api/cashflow/2020/1")
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    const body = res.body as { hasData: boolean; latestAvailable: unknown };
    expect(body.hasData).toBe(false);
    expect(body.latestAvailable).not.toBeNull();
  });

  // ── Validation ───────────────────────────────────────────────────────────

  it("returns 400 for invalid month 0", async () => {
    const res = await request(app)
      .get(`/api/cashflow/${REPORT_YEAR}/0`)
      .set("Cookie", adminCookie);
    expect(res.status).toBe(400);
  });

  it("returns 400 for invalid month 13", async () => {
    const res = await request(app)
      .get(`/api/cashflow/${REPORT_YEAR}/13`)
      .set("Cookie", adminCookie);
    expect(res.status).toBe(400);
  });

  it("returns 400 for invalid year 1999", async () => {
    const res = await request(app)
      .get("/api/cashflow/1999/6")
      .set("Cookie", adminCookie);
    expect(res.status).toBe(400);
  });
});

describe("GET /api/cashflow/:year/timeseries", () => {
  let adminCookie = "";

  beforeAll(async () => {
    adminCookie = await loginAs("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
  });

  it("returns 401 for unauthenticated", async () => {
    const res = await request(app).get(`/api/cashflow/${REPORT_YEAR}/timeseries`);
    expect(res.status).toBe(401);
  });

  it("returns an array with months that have data for the isolated year", async () => {
    const res = await request(app)
      .get(`/api/cashflow/${REPORT_YEAR}/timeseries`)
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);

    const months = res.body as Array<{
      year: number;
      month: number;
      entradas: number;
      saidas: number;
      resultado: number;
      saldoFinal: number | null;
    }>;
    expect(months.length).toBeGreaterThan(0);

    for (const m of months) {
      expect(m.year).toBe(REPORT_YEAR);
      expect(m.month).toBeGreaterThanOrEqual(1);
      expect(m.month).toBeLessThanOrEqual(12);
      expect(typeof m.entradas).toBe("number");
      expect(typeof m.saidas).toBe("number");
      expect(typeof m.resultado).toBe("number");
    }
  });

  it("timeseries months are sorted ascending", async () => {
    const res = await request(app)
      .get(`/api/cashflow/${REPORT_YEAR}/timeseries`)
      .set("Cookie", adminCookie);

    const months = res.body as Array<{ month: number }>;
    for (let i = 1; i < months.length; i++) {
      expect(months[i]!.month).toBeGreaterThan(months[i - 1]!.month);
    }
  });

  it("returns 400 for invalid year in timeseries", async () => {
    const res = await request(app)
      .get("/api/cashflow/1999/timeseries")
      .set("Cookie", adminCookie);
    expect(res.status).toBe(400);
  });
});

describe("cashflow publication gate", () => {
  const year = 2093;
  const month = 6;
  const entityId = `${year}-${String(month).padStart(2, "0")}`;
  let adminCookie = "";
  let viewerCookie = "";

  async function cleanup(): Promise<void> {
    await db
      .delete(auditLogTable)
      .where(and(eq(auditLogTable.entity, "period"), eq(auditLogTable.entityId, entityId)));
    await db
      .delete(periodEventsTable)
      .where(and(eq(periodEventsTable.year, year), eq(periodEventsTable.month, month)));
    await db
      .delete(periodsTable)
      .where(and(eq(periodsTable.year, year), eq(periodsTable.month, month)));
    await db
      .delete(importsTable)
      .where(eq(importsTable.fileHash, "cashflow-publication-gate-2093-06"));
  }

  beforeAll(async () => {
    adminCookie = await loginAs("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
    viewerCookie = await loginAs("demo-socio@atlas-exemplo.com.br", VIEWER_PASSWORD);
    await cleanup();
    await db.insert(importsTable).values({
      kind: "cashflow_csv",
      originalFilename: "cashflow-publication-gate.csv",
      fileHash: "cashflow-publication-gate-2093-06",
      bytes: 1,
      rowCount: 0,
      status: "success",
      coveredPeriods: [{ year, month }],
      rawPayload: {
        parsed: {
          monthlyTotals: [{ year, month, saldoFinalCaixa: "123.45" }],
        },
      },
    });
    await db.insert(periodsTable).values({ year, month, state: "published" });
  });

  afterAll(cleanup);

  it("hides a reopened report and series month only from viewers, then restores both", async () => {
    const reopen = await request(app)
      .post(`/api/closing/${year}/${month}/reopen`)
      .set("Cookie", adminCookie)
      .send({ reason: "Correção de teste da publicação." });
    expect(reopen.status).toBe(200);

    const [viewerReport, adminReport, viewerSeries, adminSeries, missingReport] =
      await Promise.all([
        request(app).get(`/api/cashflow/${year}/${month}`).set("Cookie", viewerCookie),
        request(app).get(`/api/cashflow/${year}/${month}`).set("Cookie", adminCookie),
        request(app).get(`/api/cashflow/${year}/timeseries`).set("Cookie", viewerCookie),
        request(app).get(`/api/cashflow/${year}/timeseries`).set("Cookie", adminCookie),
        request(app).get(`/api/cashflow/${year}/5`).set("Cookie", viewerCookie),
      ]);

    expect(viewerReport.status).toBe(404);
    expect(viewerReport.body).toEqual(missingReport.body);
    expect(adminReport.status).toBe(200);
    expect((viewerSeries.body as Array<{ month: number }>).some((row) => row.month === month))
      .toBe(false);
    expect((adminSeries.body as Array<{ month: number }>).some((row) => row.month === month))
      .toBe(true);

    await db
      .update(periodsTable)
      .set({ state: "published" })
      .where(and(eq(periodsTable.year, year), eq(periodsTable.month, month)));

    const [publishedReport, publishedSeries] = await Promise.all([
      request(app).get(`/api/cashflow/${year}/${month}`).set("Cookie", viewerCookie),
      request(app).get(`/api/cashflow/${year}/timeseries`).set("Cookie", viewerCookie),
    ]);
    expect(publishedReport.status).toBe(200);
    expect(
      (publishedSeries.body as Array<{ month: number }>).some((row) => row.month === month),
    ).toBe(true);
  });
});
