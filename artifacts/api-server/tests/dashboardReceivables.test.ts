import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import app from "../src/app";
import {
  db,
  importsTable,
  periodsTable,
  receivableEntriesTable,
} from "@workspace/db";

const TEST_YEAR = 2081;
const PUBLISHED_WITH_DATA = 8;
const PUBLISHED_WITHOUT_DATA = 7;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "";
const VIEWER_PASSWORD = process.env.VIEWER_PASSWORD ?? "";

let adminCookie = "";
let viewerCookie = "";
let importId = 0;
let historicalImportIds: number[] = [];
let previousCurrentEntryIds: number[] = [];

async function login(email: string, password: string): Promise<string> {
  const response = await request(app)
    .post("/api/auth/login")
    .send({ email, password })
    .set("Content-Type", "application/json");
  expect(response.status).toBe(200);
  const cookies = response.headers["set-cookie"] as string[] | string;
  const values = Array.isArray(cookies) ? cookies : [cookies];
  const session = values.find((cookie) => cookie.startsWith("demo.sid="));
  if (!session) throw new Error("no session cookie returned from /auth/login");
  return session.split(";")[0]!;
}

beforeAll(async () => {
  if (!ADMIN_PASSWORD || !VIEWER_PASSWORD) {
    throw new Error("ADMIN_PASSWORD and VIEWER_PASSWORD must be set");
  }
  adminCookie = await login("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
  viewerCookie = await login("demo-socio@atlas-exemplo.com.br", VIEWER_PASSWORD);

  await db.delete(periodsTable).where(eq(periodsTable.year, TEST_YEAR));
  await db.insert(periodsTable).values([
    { year: TEST_YEAR, month: PUBLISHED_WITH_DATA, state: "published" },
    { year: TEST_YEAR, month: PUBLISHED_WITHOUT_DATA, state: "published" },
    { year: TEST_YEAR, month: 6, state: "draft" },
    { year: TEST_YEAR, month: 5, state: "validated" },
    { year: TEST_YEAR, month: 4, state: "reopened" },
  ]);

  previousCurrentEntryIds = (
    await db
      .select({ id: receivableEntriesTable.id })
      .from(receivableEntriesTable)
      .where(eq(receivableEntriesTable.isCurrent, true))
  ).map((row) => row.id);
  if (previousCurrentEntryIds.length) {
    await db
      .update(receivableEntriesTable)
      .set({ isCurrent: false })
      .where(inArray(receivableEntriesTable.id, previousCurrentEntryIds));
  }

  const historicalImports = await db
    .insert(importsTable)
    .values([
      {
        kind: "receivables_xlsx",
        originalFilename: "viewer-safe-snapshot-first.xlsx",
        fileHash: "dashboard-receivables-published-test-first",
        bytes: 100,
        rowCount: 1,
        importedAt: new Date("2081-09-01T10:00:00.000Z"),
        status: "success",
        referenceDate: "2081-09-01",
        coveredPeriods: [],
      },
      {
        kind: "receivables_xlsx",
        originalFilename: "viewer-safe-snapshot-second.xlsx",
        fileHash: "dashboard-receivables-published-test-second",
        bytes: 110,
        rowCount: 1,
        importedAt: new Date("2081-09-01T11:00:00.000Z"),
        status: "success",
        referenceDate: "2081-09-01",
        coveredPeriods: [],
      },
    ])
    .returning({ id: importsTable.id });
  historicalImportIds = historicalImports.map((row) => row.id);
  await db.insert(receivableEntriesTable).values([
    {
      importId: historicalImportIds[0]!,
      clientName: "Snapshot anterior A",
      dueDate: "2081-08-20",
      originalAmount: "999.00",
      openAmount: "999.00",
      status: "atrasado",
      isCurrent: false,
    },
    {
      importId: historicalImportIds[1]!,
      clientName: "Snapshot anterior B",
      dueDate: "2081-08-20",
      originalAmount: "888.00",
      openAmount: "888.00",
      status: "atrasado",
      isCurrent: false,
    },
  ]);

  const [createdImport] = await db
    .insert(importsTable)
    .values({
      kind: "receivables_xlsx",
      originalFilename: "viewer-safe-snapshot.xlsx",
      fileHash: "dashboard-receivables-published-test",
      bytes: 123,
      rowCount: 2,
      importedAt: new Date("2081-09-01T12:00:00.000Z"),
      status: "success",
      referenceDate: "2081-09-01",
      coveredPeriods: [],
    })
    .returning({ id: importsTable.id });
  importId = createdImport!.id;

  await db
    .insert(receivableEntriesTable)
    .values([
        {
          importId,
          clientName: "Cliente vencido",
          clientCnpj: "00.000.000/0001-00",
          referenceCode: "REF-1",
          dueDate: "2081-08-31",
          originalAmount: "100.00",
          openAmount: "100.00",
          paymentMethod: "Boleto",
          bankAccount: "Conta operacional sigilosa",
          status: "atrasado",
          invoiceNumber: "NF-1",
          description: "Metadado operacional",
          isCurrent: true,
        },
        {
          importId,
          clientName: "Cliente a vencer",
          referenceCode: "REF-2",
          dueDate: "2081-09-05",
          originalAmount: "250.00",
          openAmount: "250.00",
          paymentMethod: "PIX",
          status: "em_aberto",
          invoiceNumber: "NF-2",
          isCurrent: true,
        },
      ]);
});

afterAll(async () => {
  if (importId) {
    await db
      .delete(receivableEntriesTable)
      .where(eq(receivableEntriesTable.importId, importId));
    await db.delete(importsTable).where(eq(importsTable.id, importId));
  }
  if (historicalImportIds.length) {
    await db
      .delete(importsTable)
      .where(inArray(importsTable.id, historicalImportIds));
  }
  if (previousCurrentEntryIds.length) {
    await db
      .update(receivableEntriesTable)
      .set({ isCurrent: true })
      .where(inArray(receivableEntriesTable.id, previousCurrentEntryIds));
  }
  await db.delete(periodsTable).where(eq(periodsTable.year, TEST_YEAR));
});

describe("Published receivables dashboard", () => {
  it("requires authentication", async () => {
    const response = await request(app).get(
      `/api/dashboard/${TEST_YEAR}/${PUBLISHED_WITH_DATA}/receivables`,
    );
    expect(response.status).toBe(401);
  });

  it.each([
    ["draft", 6],
    ["validated", 5],
    ["reopened", 4],
    ["missing", 3],
  ])("returns no financial data for a %s period", async (_state, month) => {
    const response = await request(app)
      .get(`/api/dashboard/${TEST_YEAR}/${month}/receivables`)
      .set("Cookie", viewerCookie);
    expect(response.status).toBe(404);
    expect(response.body.rows).toBeUndefined();
    expect(response.body.summary).toBeUndefined();
  });

  it("maps the 01/09 snapshot to the published August closing", async () => {
    const response = await request(app)
      .get(`/api/dashboard/${TEST_YEAR}/${PUBLISHED_WITH_DATA}/receivables`)
      .set("Cookie", viewerCookie);

    expect(response.status).toBe(200);
    expect(response.body.referenceDate).toBe("2081-09-01");
    expect(response.body.summary.totalRows).toBe(2);
    expect(response.body.summary.clientCount).toBe(2);
    expect(response.body.summary.totalOpenAmount).toBe("350.00");
    expect(response.body.summary.aging).toEqual([
      { bucket: "vencido", count: 1, total: "100.00" },
      { bucket: "0_7", count: 1, total: "250.00" },
      { bucket: "8_30", count: 0, total: "0.00" },
      { bucket: "30_plus", count: 0, total: "0.00" },
    ]);
  });

  it("returns a valid empty view when the current snapshot belongs to another period", async () => {
    const response = await request(app)
      .get(`/api/dashboard/${TEST_YEAR}/${PUBLISHED_WITHOUT_DATA}/receivables`)
      .set("Cookie", viewerCookie);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      referenceDate: null,
      summary: {
        totalRows: 0,
        clientCount: 0,
        totalOpenAmount: "0.00",
        aging: [
          { bucket: "vencido", count: 0, total: "0.00" },
          { bucket: "0_7", count: 0, total: "0.00" },
          { bucket: "8_30", count: 0, total: "0.00" },
          { bucket: "30_plus", count: 0, total: "0.00" },
        ],
        topClients: [],
      },
      rows: [],
    });
  });

  it("exposes only dashboard-safe fields", async () => {
    const response = await request(app)
      .get(`/api/dashboard/${TEST_YEAR}/${PUBLISHED_WITH_DATA}/receivables`)
      .set("Cookie", viewerCookie);

    expect(Object.keys(response.body).sort()).toEqual([
      "referenceDate",
      "rows",
      "summary",
    ]);
    expect(Object.keys(response.body.summary).sort()).toEqual([
      "aging",
      "clientCount",
      "topClients",
      "totalOpenAmount",
      "totalRows",
    ]);
    expect(Object.keys(response.body.rows[0]).sort()).toEqual([
      "clientName",
      "dueDate",
      "id",
      "invoiceNumber",
      "openAmount",
      "originalAmount",
      "paymentMethod",
      "referenceCode",
      "status",
    ]);
    expect(response.body.snapshot).toBeUndefined();
    expect(response.body.manualAdjustmentCount).toBeUndefined();
    expect(response.body.rows[0].importId).toBeUndefined();
    expect(response.body.rows[0].bankAccount).toBeUndefined();
    expect(response.body.rows[0].source).toBeUndefined();
    expect(response.body.rows[0].clientCnpj).toBeUndefined();
  });

  it("keeps older imports legible while excluding them from the competence", async () => {
    const response = await request(app)
      .get(`/api/dashboard/${TEST_YEAR}/${PUBLISHED_WITH_DATA}/receivables`)
      .set("Cookie", viewerCookie);
    const historicalRows = await db
      .select({
        importId: receivableEntriesTable.importId,
        isCurrent: receivableEntriesTable.isCurrent,
      })
      .from(receivableEntriesTable)
      .where(inArray(receivableEntriesTable.importId, historicalImportIds));

    expect(response.body.summary.totalOpenAmount).toBe("350.00");
    expect(historicalRows).toHaveLength(2);
    expect(historicalRows.every((row) => row.isCurrent === false)).toBe(true);
  });

  it("rejects a viewer-controlled reference date", async () => {
    const response = await request(app)
      .get(
        `/api/dashboard/${TEST_YEAR}/${PUBLISHED_WITH_DATA}/receivables?referenceDate=2081-09-10`,
      )
      .set("Cookie", viewerCookie);
    expect(response.status).toBe(400);
  });

  it("rejects an inconsistent current snapshot instead of choosing silently", async () => {
    await db
      .update(importsTable)
      .set({ rowCount: 3 })
      .where(eq(importsTable.id, importId));
    try {
      const response = await request(app)
        .get(`/api/dashboard/${TEST_YEAR}/${PUBLISHED_WITH_DATA}/receivables`)
        .set("Cookie", viewerCookie);
      expect(response.status).toBe(409);
      expect(response.body.rows).toBeUndefined();
      expect(response.body.summary).toBeUndefined();
    } finally {
      await db
        .update(importsTable)
        .set({ rowCount: 2 })
        .where(eq(importsTable.id, importId));
    }
  });

  it("keeps the administrative current snapshot and override admin-only", async () => {
    const viewerResponse = await request(app)
      .get("/api/receivables/current")
      .set("Cookie", viewerCookie);
    expect(viewerResponse.status).toBe(403);

    const adminResponse = await request(app)
      .get("/api/receivables/current?referenceDate=2081-09-10")
      .set("Cookie", adminCookie);
    expect(adminResponse.status).toBe(200);
    expect(adminResponse.body.referenceDate).toBe("2081-09-10");
    expect(adminResponse.body.snapshot.originalFilename).toBe(
      "viewer-safe-snapshot.xlsx",
    );
  });
});