import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import * as XLSX from "xlsx";
import { eq, inArray } from "drizzle-orm";
import app from "../src/app";
import {
  db,
  importsTable,
  receivableEntriesTable,
  manualReceivableAdjustmentsTable,
} from "@workspace/db";

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "";
const VIEWER_PASSWORD = process.env.VIEWER_PASSWORD ?? "";

async function login(email: string, password: string): Promise<string> {
  const res = await request(app)
    .post("/api/auth/login")
    .send({ email, password })
    .set("Content-Type", "application/json");
  expect(res.status).toBe(200);
  const cookies = res.headers["set-cookie"] as unknown as string[] | string;
  const arr = Array.isArray(cookies) ? cookies : [cookies as string];
  return arr.find((c) => c?.startsWith("demo.sid="))!.split(";")[0]!;
}

function buildXlsxBuffer(rows: (string | number | null)[][]): Buffer {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, "Receivables");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

describe("Receivables — preview/confirm/snapshot lifecycle", () => {
  let adminCookie = "";
  let viewerCookie = "";
  const createdImportIds: number[] = [];
  const createdAdjIds: number[] = [];

  beforeAll(async () => {
    if (!ADMIN_PASSWORD || !VIEWER_PASSWORD) {
      throw new Error("ADMIN_PASSWORD and VIEWER_PASSWORD must be set in env");
    }
    adminCookie = await login("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
    viewerCookie = await login("demo-socio@atlas-exemplo.com.br", VIEWER_PASSWORD);
    // Clean any stale receivables_xlsx imports + their entries from prior runs
    // so this suite is idempotent and assertions about supersede are accurate.
    const stale = await db
      .select({ id: importsTable.id })
      .from(importsTable)
      .where(eq(importsTable.kind, "receivables_xlsx"));
    if (stale.length) {
      const ids = stale.map((s) => s.id);
      await db
        .delete(receivableEntriesTable)
        .where(inArray(receivableEntriesTable.importId, ids));
      await db.delete(importsTable).where(inArray(importsTable.id, ids));
    }
    // Clear any prior manual adjustments so totals are deterministic.
    await db.delete(manualReceivableAdjustmentsTable);
  });

  afterAll(async () => {
    if (createdImportIds.length) {
      await db
        .delete(receivableEntriesTable)
        .where(inArray(receivableEntriesTable.importId, createdImportIds));
      await db.delete(importsTable).where(inArray(importsTable.id, createdImportIds));
    }
    if (createdAdjIds.length) {
      await db
        .delete(manualReceivableAdjustmentsTable)
        .where(inArray(manualReceivableAdjustmentsTable.id, createdAdjIds));
    }
  });

  it("rejects viewer on receivables endpoints", async () => {
    const res = await request(app)
      .get("/api/receivables/current")
      .set("Cookie", viewerCookie);
    expect(res.status).toBe(403);
  });

  it("admin: preview → confirm creates current snapshot", async () => {
    const xlsx = buildXlsxBuffer([
      ["Cliente", "Vencimento", "Valor", "Valor em aberto", "Situação"],
      ["ACME", "15/06/2026", "1000,00", "1000,00", "Em aberto"],
      ["Beta", "01/04/2026", "500,00", "500,00", "Atrasado"],
    ]);
    const previewRes = await request(app)
      .post("/api/receivables/imports/preview")
      .set("Cookie", adminCookie)
      .field("referenceDate", "2026-05-11")
      .attach("file", xlsx, "preview.xlsx");
    expect(previewRes.status).toBe(200);
    const preview = previewRes.body;
    expect(preview.parsedRowCount).toBe(2);
    expect(preview.summary.totalRows).toBe(2);
    expect(preview.summary.aging.find((b: any) => b.bucket === "vencido").total).toBe("500.00");
    createdImportIds.push(preview.importId);

    // Pending preview must NOT yet show in current
    const beforeRes = await request(app)
      .get("/api/receivables/current")
      .set("Cookie", adminCookie);
    expect(beforeRes.status).toBe(200);
    expect(beforeRes.body.importedRowCount).toBe(0);

    // Confirm
    const confRes = await request(app)
      .post("/api/receivables/imports/confirm")
      .set("Cookie", adminCookie)
      .send({ importId: preview.importId, referenceDate: "2026-05-11" });
    expect(confRes.status).toBe(200);
    expect(confRes.body.rowsInserted).toBe(2);

    const afterRes = await request(app)
      .get("/api/receivables/current?referenceDate=2026-05-11")
      .set("Cookie", adminCookie);
    expect(afterRes.status).toBe(200);
    expect(afterRes.body.importedRowCount).toBe(2);
    expect(afterRes.body.summary.totalOpenAmount).toBe("1500.00");
  });

  it("admin: second confirm supersedes previous current snapshot", async () => {
    const xlsx = buildXlsxBuffer([
      ["Cliente", "Vencimento", "Valor", "Valor em aberto", "Situação"],
      ["NovoCliente", "20/06/2026", "777,00", "777,00", "Em aberto"],
    ]);
    const previewRes = await request(app)
      .post("/api/receivables/imports/preview")
      .set("Cookie", adminCookie)
      .field("referenceDate", "2026-05-11")
      .attach("file", xlsx, "second.xlsx");
    expect(previewRes.status).toBe(200);
    createdImportIds.push(previewRes.body.importId);

    const confRes = await request(app)
      .post("/api/receivables/imports/confirm")
      .set("Cookie", adminCookie)
      .send({ importId: previewRes.body.importId });
    expect(confRes.status).toBe(200);
    expect(confRes.body.rowsSuperseded).toBe(2); // the two from previous test
    expect(confRes.body.rowsInserted).toBe(1);

    const afterRes = await request(app)
      .get("/api/receivables/current")
      .set("Cookie", adminCookie);
    expect(afterRes.body.importedRowCount).toBe(1);
    expect(afterRes.body.rows[0].clientName).toBe("NovoCliente");
  });

  it("admin: cancel pending import", async () => {
    const xlsx = buildXlsxBuffer([
      ["Cliente", "Vencimento", "Valor"],
      ["Cancel Me", "15/06/2026", "100,00"],
    ]);
    const previewRes = await request(app)
      .post("/api/receivables/imports/preview")
      .set("Cookie", adminCookie)
      .attach("file", xlsx, "cancel.xlsx");
    expect(previewRes.status).toBe(200);
    createdImportIds.push(previewRes.body.importId);

    const cancelRes = await request(app)
      .post(`/api/receivables/imports/${previewRes.body.importId}/cancel`)
      .set("Cookie", adminCookie)
      .send({});
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.status).toBe("cancelled");

    // Confirm after cancel must fail
    const confRes = await request(app)
      .post("/api/receivables/imports/confirm")
      .set("Cookie", adminCookie)
      .send({ importId: previewRes.body.importId });
    expect(confRes.status).toBe(409);
  });

  it("admin: manual adjustments active=true contribute, inactive do not", async () => {
    const createRes = await request(app)
      .post("/api/receivables/manual-adjustments")
      .set("Cookie", adminCookie)
      .send({
        clientName: "Manual Client",
        description: "Crédito manual",
        amount: "1000.00",
        dueDate: "2026-05-20",
        reason: "Acerto pré-conciliação",
      });
    expect(createRes.status).toBe(201);
    const adj = createRes.body;
    createdAdjIds.push(adj.id);

    const withActive = await request(app)
      .get("/api/receivables/current?referenceDate=2026-05-11")
      .set("Cookie", adminCookie);
    expect(withActive.body.manualAdjustmentCount).toBe(1);
    const totalActive = Number(withActive.body.summary.totalOpenAmount);

    const patchRes = await request(app)
      .patch(`/api/receivables/manual-adjustments/${adj.id}`)
      .set("Cookie", adminCookie)
      .send({ active: false });
    expect(patchRes.status).toBe(200);

    const withoutActive = await request(app)
      .get("/api/receivables/current?referenceDate=2026-05-11")
      .set("Cookie", adminCookie);
    expect(withoutActive.body.manualAdjustmentCount).toBe(0);
    expect(Number(withoutActive.body.summary.totalOpenAmount)).toBe(
      totalActive - 1000,
    );
  });

  it("admin: invalid manual adjustment payload is rejected", async () => {
    const res = await request(app)
      .post("/api/receivables/manual-adjustments")
      .set("Cookie", adminCookie)
      .send({ clientName: "", description: "x", amount: "abc", dueDate: "bad", reason: "" });
    expect(res.status).toBe(400);
  });
});
