/**
 * Receivables reference-date anchoring tests.
 *
 * Verifies:
 * 1. Aging buckets are deterministic against the synthetic fixture at two locked dates.
 * 2. No referenceDate query param → server anchors to the snapshot's stored date.
 * 3. Null stored referenceDate → falls back to importedAt in SP tz; referenceDateInferred=true.
 * 4. RBAC unchanged — viewer gets 403.
 * 5. Total open amount is invariant across reference dates.
 */

import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { inArray, eq } from "drizzle-orm";
import app from "../src/app";
import { db, importsTable, receivableEntriesTable } from "@workspace/db";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "";
const VIEWER_PASSWORD = process.env.VIEWER_PASSWORD ?? "";

const FIXTURE_PATH = resolve(
  __dirname,
  "fixtures/contas_a_receber_demo.xlsx",
);

// Locked baselines for the synthetic 12-row fixture.
const BASELINE_30APR = {
  vencido:   { total: "14700.00", count: 2 },
  "0_7":     { total: "44950.50", count: 3 },
  "8_30":    { total: "83150.00", count: 5 },
  "30_plus": { total: "50599.50", count: 2 },
};
const BASELINE_11MAY = {
  vencido:   { total: "76450.50", count: 6 },
  "0_7":     { total: "32250.00", count: 2 },
  "8_30":    { total: "63000.00", count: 3 },
  "30_plus": { total: "21699.50", count: 1 },
};
const TOTAL_OPEN = "193400.00";
const TOTAL_ROWS = 12;

let adminCookie = "";
let viewerCookie = "";
let confirmedImportId = 0;

async function login(email: string, password: string): Promise<string> {
  const res = await request(app)
    .post("/api/auth/login")
    .send({ email, password })
    .set("Content-Type", "application/json");
  expect(res.status).toBe(200);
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

function bucketMap(body: {
  summary: { aging: { bucket: string; total: string; count: number }[] };
}): Record<string, { total: string; count: number }> {
  return Object.fromEntries(
    body.summary.aging.map((b) => [b.bucket, { total: b.total, count: b.count }]),
  );
}

beforeAll(async () => {
  if (!ADMIN_PASSWORD || !VIEWER_PASSWORD)
    throw new Error("ADMIN_PASSWORD and VIEWER_PASSWORD must be set");

  adminCookie = await login("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
  viewerCookie = await login("demo-socio@atlas-exemplo.com.br", VIEWER_PASSWORD);

  await cleanAllReceivablesImports();

  const xlsxBuffer = readFileSync(FIXTURE_PATH);
  const previewRes = await request(app)
    .post("/api/receivables/imports/preview")
    .set("Cookie", adminCookie)
    .field("referenceDate", "2026-04-30")
    .attach("file", xlsxBuffer, {
      filename: "contas_a_receber_demo.xlsx",
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
  if (previewRes.status !== 200) throw new Error(`Preview failed: ${JSON.stringify(previewRes.body)}`);
  if (previewRes.body.parsedRowCount !== TOTAL_ROWS)
    throw new Error(`Expected ${TOTAL_ROWS} parsed rows, got ${previewRes.body.parsedRowCount}`);

  const confirmRes = await request(app)
    .post("/api/receivables/imports/confirm")
    .set("Cookie", adminCookie)
    .send({ importId: previewRes.body.importId, referenceDate: "2026-04-30" });
  if (confirmRes.status !== 200) throw new Error(`Confirm failed: ${JSON.stringify(confirmRes.body)}`);
  if (confirmRes.body.rowsInserted !== TOTAL_ROWS)
    throw new Error(`Expected ${TOTAL_ROWS} rows inserted, got ${confirmRes.body.rowsInserted}`);

  confirmedImportId = previewRes.body.importId as number;
});

afterAll(async () => {
  await cleanAllReceivablesImports();
});

describe("Receivables reference-date — RBAC (unchanged)", () => {
  it("viewer -> 403 on /receivables/current", async () => {
    const res = await request(app)
      .get("/api/receivables/current")
      .set("Cookie", viewerCookie);
    expect(res.status).toBe(403);
  });
});

describe("Receivables reference-date — aging baselines (locked)", () => {
  it("refDate=2026-04-30 → correct buckets", async () => {
    const res = await request(app)
      .get("/api/receivables/current?referenceDate=2026-04-30")
      .set("Cookie", adminCookie);
    expect(res.status).toBe(200);
    expect(res.body.importedRowCount).toBe(TOTAL_ROWS);
    const b = bucketMap(res.body);
    expect(b["vencido"]).toEqual(BASELINE_30APR.vencido);
    expect(b["0_7"]).toEqual(BASELINE_30APR["0_7"]);
    expect(b["8_30"]).toEqual(BASELINE_30APR["8_30"]);
    expect(b["30_plus"]).toEqual(BASELINE_30APR["30_plus"]);
  });

  it("refDate=2026-05-11 → correct buckets", async () => {
    const res = await request(app)
      .get("/api/receivables/current?referenceDate=2026-05-11")
      .set("Cookie", adminCookie);
    expect(res.status).toBe(200);
    const b = bucketMap(res.body);
    expect(b["vencido"]).toEqual(BASELINE_11MAY.vencido);
    expect(b["0_7"]).toEqual(BASELINE_11MAY["0_7"]);
    expect(b["8_30"]).toEqual(BASELINE_11MAY["8_30"]);
    expect(b["30_plus"]).toEqual(BASELINE_11MAY["30_plus"]);
  });

  it("total open amount is invariant across reference dates", async () => {
    const r30 = await request(app)
      .get("/api/receivables/current?referenceDate=2026-04-30")
      .set("Cookie", adminCookie);
    const r11 = await request(app)
      .get("/api/receivables/current?referenceDate=2026-05-11")
      .set("Cookie", adminCookie);
    expect(r30.body.summary.totalOpenAmount).toBe(TOTAL_OPEN);
    expect(r11.body.summary.totalOpenAmount).toBe(TOTAL_OPEN);
    expect(r30.body.importedRowCount).toBe(TOTAL_ROWS);
  });
});

describe("Receivables reference-date — server anchoring (no query param)", () => {
  it("no referenceDate param → anchors to snapshot's stored date (2026-04-30), not today", async () => {
    const res = await request(app)
      .get("/api/receivables/current")
      .set("Cookie", adminCookie);
    expect(res.status).toBe(200);
    expect(res.body.referenceDate).toBe("2026-04-30");
    expect(res.body.referenceDateInferred).toBe(false);
    const b = bucketMap(res.body);
    expect(b["vencido"]).toEqual(BASELINE_30APR.vencido);
    expect(b["0_7"]).toEqual(BASELINE_30APR["0_7"]);
    expect(b["8_30"]).toEqual(BASELINE_30APR["8_30"]);
    expect(b["30_plus"]).toEqual(BASELINE_30APR["30_plus"]);
  });

  it("snapshot.referenceDate in response equals the stored import date", async () => {
    const res = await request(app)
      .get("/api/receivables/current")
      .set("Cookie", adminCookie);
    expect(res.body.snapshot?.referenceDate).toBe("2026-04-30");
  });
});

describe("Receivables reference-date — null referenceDate fallback (legacy import)", () => {
  it("null stored referenceDate → falls back to importedAt in SP tz, referenceDateInferred=true", async () => {
    const [row] = await db
      .select({ importedAt: importsTable.importedAt })
      .from(importsTable)
      .where(eq(importsTable.id, confirmedImportId));
    const importedAt = row!.importedAt;

    await db
      .update(importsTable)
      .set({ referenceDate: null })
      .where(eq(importsTable.id, confirmedImportId));

    try {
      const res = await request(app)
        .get("/api/receivables/current")
        .set("Cookie", adminCookie);
      expect(res.status).toBe(200);
      expect(res.body.referenceDateInferred).toBe(true);
      expect(res.body.referenceDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      const spDate = new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Sao_Paulo",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date(importedAt));
      expect(res.body.referenceDate).toBe(spDate);
    } finally {
      await db
        .update(importsTable)
        .set({ referenceDate: "2026-04-30" })
        .where(eq(importsTable.id, confirmedImportId));
    }
  });

  it("an explicit referenceDate query param wins over the inferred fallback", async () => {
    await db
      .update(importsTable)
      .set({ referenceDate: null })
      .where(eq(importsTable.id, confirmedImportId));

    try {
      const res = await request(app)
        .get("/api/receivables/current?referenceDate=2026-04-30")
        .set("Cookie", adminCookie);
      expect(res.status).toBe(200);
      expect(res.body.referenceDate).toBe("2026-04-30");
      expect(res.body.referenceDateInferred).toBe(false);
    } finally {
      await db
        .update(importsTable)
        .set({ referenceDate: "2026-04-30" })
        .where(eq(importsTable.id, confirmedImportId));
    }
  });
});
