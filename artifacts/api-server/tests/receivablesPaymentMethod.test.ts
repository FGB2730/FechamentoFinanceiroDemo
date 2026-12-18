/**
 * Backend tests: byPaymentMethod grouping, including the "Não informado" slice
 * for rows with null or empty paymentMethod.
 *
 * Uses only synthetic fixtures — never mutates real Conta Azul category mappings.
 */

import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { inArray, eq } from "drizzle-orm";
import request from "supertest";
import app from "../src/app";
import { db, importsTable, receivableEntriesTable } from "@workspace/db";

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "";

const UNTAGGED_KEY = "__nao_informado__";

async function login(email: string, password: string): Promise<string> {
  const res = await request(app)
    .post("/api/auth/login")
    .send({ email, password })
    .set("Content-Type", "application/json");
  if (res.status !== 200) throw new Error(`Login failed: ${res.status}`);
  const cookies = res.headers["set-cookie"] as string[] | string;
  const arr = Array.isArray(cookies) ? cookies : [cookies as string];
  return arr.find((c) => c?.startsWith("demo.sid="))!.split(";")[0]!;
}

async function cleanAllReceivablesImports(): Promise<void> {
  const rows = await db
    .select({ id: importsTable.id })
    .from(importsTable)
    .where(eq(importsTable.kind, "receivables_xlsx"));
  if (rows.length) {
    const ids = rows.map((r) => r.id);
    await db.delete(receivableEntriesTable).where(inArray(receivableEntriesTable.importId, ids));
    await db.delete(importsTable).where(inArray(importsTable.id, ids));
  }
}

/**
 * Build a minimal synthetic XLSX-style fixture as a CSV-lookalike.
 * We avoid the real XLS parser path and instead insert rows directly into the DB
 * to isolate this test from parser details.
 */
async function insertSyntheticRows(
  importId: number,
  rows: Array<{
    clientName: string;
    dueDate: string;
    originalAmount: string;
    openAmount: string;
    status: string;
    paymentMethod: string | null;
  }>,
) {
  if (!rows.length) return;
  await db.insert(receivableEntriesTable).values(
    rows.map((r, i) => ({
      importId,
      rowIndex: i,
      clientName: r.clientName,
      dueDate: r.dueDate,
      originalAmount: r.originalAmount,
      openAmount: r.openAmount,
      status: r.status,
      paymentMethod: r.paymentMethod,
      bankAccount: null,
      invoiceNumber: null,
      referenceCode: null,
      description: null,
      isCurrent: true,
    })),
  );
}

async function createImport(adminCookie: string, referenceDate: string): Promise<number> {
  // Create a "success" import record directly.
  const [imp] = await db
    .insert(importsTable)
    .values({
      kind: "receivables_xlsx",
      originalFilename: "synthetic_test.xls",
      fileHash: `synthetic_${Date.now()}`,
      bytes: 100,
      rowCount: 0,
      status: "success",
      referenceDate,
    })
    .returning({ id: importsTable.id });
  return imp!.id;
}

let adminCookie = "";

beforeAll(async () => {
  if (!ADMIN_PASSWORD) throw new Error("ADMIN_PASSWORD must be set");
  adminCookie = await login("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
  await cleanAllReceivablesImports();
});

afterAll(async () => {
  await cleanAllReceivablesImports();
});

describe("byPaymentMethod grouping — null/empty payment methods", () => {
  it("rows with null or empty paymentMethod → single '__nao_informado__' group", async () => {
    const importId = await createImport(adminCookie, "2026-05-01");
    await insertSyntheticRows(importId, [
      { clientName: "Cliente A", dueDate: "2026-05-10", originalAmount: "500.00", openAmount: "500.00", status: "em_aberto", paymentMethod: "Boleto" },
      { clientName: "Cliente B", dueDate: "2026-05-15", originalAmount: "300.00", openAmount: "300.00", status: "em_aberto", paymentMethod: null },
      { clientName: "Cliente C", dueDate: "2026-05-20", originalAmount: "200.00", openAmount: "200.00", status: "em_aberto", paymentMethod: "" },
    ]);

    const res = await request(app)
      .get("/api/receivables/current")
      .set("Cookie", adminCookie);
    expect(res.status).toBe(200);

    const pm: { key: string; count: number; total: string }[] = res.body.summary.byPaymentMethod;
    const boleto = pm.find((g) => g.key === "Boleto");
    const untagged = pm.find((g) => g.key === UNTAGGED_KEY);

    expect(boleto).toBeDefined();
    expect(boleto!.total).toBe("500.00");
    expect(boleto!.count).toBe(1);

    expect(untagged).toBeDefined();
    expect(untagged!.count).toBe(2); // null + empty → same group
    expect(untagged!.total).toBe("500.00"); // 300 + 200

    // "—" must NOT appear (old fallback key must be gone)
    expect(pm.find((g) => g.key === "—")).toBeUndefined();
  });

  it("groups sum to totalOpenAmount (to the cent)", async () => {
    const res = await request(app)
      .get("/api/receivables/current")
      .set("Cookie", adminCookie);
    const pm: { total: string }[] = res.body.summary.byPaymentMethod;
    const groupSum = pm.reduce((acc, g) => acc + Number(g.total), 0).toFixed(2);
    expect(groupSum).toBe(res.body.summary.totalOpenAmount);
  });

  it("all rows have paymentMethod → no '__nao_informado__' group", async () => {
    await cleanAllReceivablesImports();
    const importId = await createImport(adminCookie, "2026-05-01");
    await insertSyntheticRows(importId, [
      { clientName: "X", dueDate: "2026-05-10", originalAmount: "100.00", openAmount: "100.00", status: "em_aberto", paymentMethod: "PIX" },
      { clientName: "Y", dueDate: "2026-05-11", originalAmount: "200.00", openAmount: "200.00", status: "em_aberto", paymentMethod: "Boleto" },
    ]);

    const res = await request(app)
      .get("/api/receivables/current")
      .set("Cookie", adminCookie);
    const pm: { key: string }[] = res.body.summary.byPaymentMethod;
    expect(pm.find((g) => g.key === UNTAGGED_KEY)).toBeUndefined();
    expect(pm.find((g) => g.key === "—")).toBeUndefined();
  });

  it("all rows have null paymentMethod → single '__nao_informado__' = totalOpenAmount", async () => {
    await cleanAllReceivablesImports();
    const importId = await createImport(adminCookie, "2026-05-01");
    await insertSyntheticRows(importId, [
      { clientName: "A", dueDate: "2026-05-10", originalAmount: "400.00", openAmount: "400.00", status: "em_aberto", paymentMethod: null },
      { clientName: "B", dueDate: "2026-05-11", originalAmount: "600.00", openAmount: "600.00", status: "em_aberto", paymentMethod: null },
    ]);

    const res = await request(app)
      .get("/api/receivables/current")
      .set("Cookie", adminCookie);
    const pm: { key: string; total: string; count: number }[] = res.body.summary.byPaymentMethod;
    expect(pm).toHaveLength(1);
    expect(pm[0].key).toBe(UNTAGGED_KEY);
    expect(pm[0].total).toBe("1000.00");
    expect(pm[0].total).toBe(res.body.summary.totalOpenAmount);
    expect(pm[0].count).toBe(2);
  });

  it("no rows → byPaymentMethod is empty, no division-by-zero error", async () => {
    await cleanAllReceivablesImports();
    // No import created → no current snapshot
    const res = await request(app)
      .get("/api/receivables/current")
      .set("Cookie", adminCookie);
    expect(res.status).toBe(200);
    expect(res.body.summary.byPaymentMethod).toEqual([]);
    expect(res.body.summary.totalOpenAmount).toBe("0.00");
  });
});
