import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import app from "../src/app";
import {
  db,
  importsTable,
  cashflowEntriesTable,
  sourceCategoriesTable,
  managerialCategoriesTable,
  categoryMappingsTable,
  periodsTable,
  periodEventsTable,
  auditLogTable,
  usersTable,
} from "@workspace/db";

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "";
const VIEWER_PASSWORD = process.env.VIEWER_PASSWORD ?? "";
const LIFECYCLE_SUFFIX = `${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
const LIFECYCLE_RAW_NAME = `Vendas Teste ${LIFECYCLE_SUFFIX}`;
const LIFECYCLE_RAW_PATH = `Receitas Operacionais > ${LIFECYCLE_RAW_NAME}`;
const LIFECYCLE_NORMALIZED_NAME = LIFECYCLE_RAW_NAME.toLowerCase();

async function login(email: string, password: string): Promise<string> {
  const res = await request(app)
    .post("/api/auth/login")
    .send({ email, password })
    .set("Content-Type", "application/json");
  expect(res.status).toBe(200);
  const cookies = res.headers["set-cookie"] as unknown as string[] | string;
  const arr = Array.isArray(cookies) ? cookies : [cookies as string];
  const sid = arr.find((c) => c?.startsWith("demo.sid="))!.split(";")[0]!;
  return sid;
}

// Build a synthetic ParsedCashflow with two distinct (year,month) buckets
// for the same source category, so we can test resume + isolation.
function buildParsedCashflow(periods: { year: number; month: number; amount: string }[]) {
  const coveredPeriods = periods.map((p) => ({ year: p.year, month: p.month }));
  return {
    coveredPeriods,
    excludedPeriods: [] as { year: number; month: number }[],
    monthlyTotals: periods.map((p) => ({
      year: p.year,
      month: p.month,
      inflow: p.amount,
      outflow: "0.00",
      net: p.amount,
      saldoFinalCaixa: "0.00",
      saldoInicialCaixa: "0.00",
      hasMovement: true,
    })),
    categories: [
      {
        rawName: LIFECYCLE_RAW_NAME,
        rawPath: LIFECYCLE_RAW_PATH,
        normalizedName: LIFECYCLE_NORMALIZED_NAME,
        amounts: periods.map((p) => ({ year: p.year, month: p.month, amount: p.amount })),
      },
    ],
    warnings: [] as string[],
  };
}

describe("Imports — pending lifecycle, isolation, and dashboard safety", () => {
  let adminCookie = "";
  let viewerCookie = "";
  // Track every row we create so we can clean them up at the end without
  // touching unrelated data.
  const createdImportIds: number[] = [];
  const createdSourceCategoryIds: number[] = [];
  const createdPeriodKeys: string[] = [];
  const createdPeriodYears: number[] = [];
  let revenueManagerialCategoryId = 0;
  let financialRevenueManagerialCategoryId = 0;
  let adminUserId = 0;

  beforeAll(async () => {
    adminCookie = await login("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
    viewerCookie = await login("demo-socio@atlas-exemplo.com.br", VIEWER_PASSWORD);
    const [revenue] = await db
      .select({ id: managerialCategoriesTable.id })
      .from(managerialCategoriesTable)
      .where(eq(managerialCategoriesTable.code, "RECEITA"));
    expect(revenue).toBeTruthy();
    revenueManagerialCategoryId = revenue!.id;
    const [financialRevenue] = await db
      .select({ id: managerialCategoriesTable.id })
      .from(managerialCategoriesTable)
      .where(eq(managerialCategoriesTable.code, "RECEITA_FIN"));
    expect(financialRevenue).toBeTruthy();
    financialRevenueManagerialCategoryId = financialRevenue!.id;
    const [admin] = await db
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(eq(usersTable.email, "demo-admin@atlas-exemplo.com.br"));
    expect(admin).toBeTruthy();
    adminUserId = admin!.id;
    const [lifecycleSource] = await db
      .insert(sourceCategoriesTable)
      .values({
        rawName: LIFECYCLE_RAW_NAME,
        rawPath: LIFECYCLE_RAW_PATH,
        normalizedName: LIFECYCLE_NORMALIZED_NAME,
      })
      .returning({ id: sourceCategoriesTable.id });
    createdSourceCategoryIds.push(lifecycleSource!.id);
    await db.insert(categoryMappingsTable).values({
      sourceCategoryId: lifecycleSource!.id,
      managerialCategoryId: revenueManagerialCategoryId,
      validFromYear: 2090,
      validFromMonth: 1,
      validToYear: null,
      validToMonth: null,
    });
  });

  afterAll(async () => {
    if (createdPeriodKeys.length) {
      await db
        .delete(auditLogTable)
        .where(
          and(
            eq(auditLogTable.entity, "period"),
            inArray(auditLogTable.entityId, createdPeriodKeys),
          ),
        );
    }
    if (createdPeriodYears.length) {
      await db
        .delete(periodEventsTable)
        .where(inArray(periodEventsTable.year, [...new Set(createdPeriodYears)]));
      await db
        .delete(periodsTable)
        .where(inArray(periodsTable.year, [...new Set(createdPeriodYears)]));
    }
    if (createdImportIds.length) {
      await db
        .delete(cashflowEntriesTable)
        .where(inArray(cashflowEntriesTable.importId, createdImportIds));
      await db.delete(importsTable).where(inArray(importsTable.id, createdImportIds));
    }
    if (createdSourceCategoryIds.length) {
      await db
        .delete(categoryMappingsTable)
        .where(inArray(categoryMappingsTable.sourceCategoryId, createdSourceCategoryIds));
      await db
        .delete(sourceCategoriesTable)
        .where(inArray(sourceCategoriesTable.id, createdSourceCategoryIds));
    }
  });

  async function insertPendingImport(
    parsed: ReturnType<typeof buildParsedCashflow>,
    filename = "test-pending.csv",
    fileHash = `hash-${Date.now()}-${Math.random()}`,
  ) {
    const [row] = await db
      .insert(importsTable)
      .values({
        kind: "cashflow_csv",
        originalFilename: filename,
        fileHash,
        bytes: 1024,
        rowCount: parsed.categories.reduce((acc, c) => acc + c.amounts.length, 0),
        importedBy: null,
        status: "pending_confirmation",
        coveredPeriods: parsed.coveredPeriods,
        rawPayload: { parsed },
      })
      .returning({ id: importsTable.id });
    createdImportIds.push(row!.id);
    return row!.id;
  }

  async function createMappedSource(
    year: number,
    label: string,
    managerialCategoryId = revenueManagerialCategoryId,
  ) {
    const suffix = `${label}-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
    const rawName = `Vendas ${suffix}`;
    const rawPath = `Receitas Operacionais > ${rawName}`;
    const normalizedName = rawName.toLowerCase();
    const [source] = await db
      .insert(sourceCategoriesTable)
      .values({ rawName, rawPath, normalizedName })
      .returning({ id: sourceCategoriesTable.id });
    createdSourceCategoryIds.push(source!.id);
    await db.insert(categoryMappingsTable).values({
      sourceCategoryId: source!.id,
      managerialCategoryId,
      validFromYear: year,
      validFromMonth: 1,
      validToYear: null,
      validToMonth: null,
    });
    return { id: source!.id, rawName, rawPath, normalizedName };
  }

  function assignSource(
    parsed: ReturnType<typeof buildParsedCashflow>,
    source: Awaited<ReturnType<typeof createMappedSource>>,
  ) {
    parsed.categories[0]!.rawName = source.rawName;
    parsed.categories[0]!.rawPath = source.rawPath;
    parsed.categories[0]!.normalizedName = source.normalizedName;
    return parsed;
  }

  async function createSuccessfulImportWithEntries(
    sourceId: number,
    entries: { year: number; month: number; amount: string }[],
    label: string,
  ) {
    const [imp] = await db
      .insert(importsTable)
      .values({
        kind: "cashflow_csv",
        originalFilename: `${label}.csv`,
        fileHash: `${label}-${Date.now()}-${Math.random()}`,
        bytes: 10,
        rowCount: entries.length,
        status: "success",
        coveredPeriods: entries.map(({ year, month }) => ({ year, month })),
      })
      .returning({ id: importsTable.id });
    createdImportIds.push(imp!.id);
    const rows = await db
      .insert(cashflowEntriesTable)
      .values(
        entries.map((entry) => ({
          importId: imp!.id,
          sourceCategoryId: sourceId,
          ...entry,
          isCurrent: true,
        })),
      )
      .returning({ id: cashflowEntriesTable.id });
    return { importId: imp!.id, entryIds: rows.map((row) => row.id) };
  }

  async function setPeriod(
    year: number,
    month: number,
    state: "draft" | "validated" | "published" | "reopened",
  ) {
    createdPeriodYears.push(year);
    createdPeriodKeys.push(`${year}-${String(month).padStart(2, "0")}`);
    await db.insert(periodsTable).values({
      year,
      month,
      state,
      validatedBy: state === "validated" || state === "published" ? adminUserId : null,
      validatedAt: state === "validated" || state === "published" ? new Date() : null,
    });
  }

  async function confirm(importId: number, cookie = adminCookie) {
    return request(app)
      .post("/api/imports/cashflow/confirm")
      .send({ importId })
      .set("Content-Type", "application/json")
      .set("Cookie", cookie);
  }

  it("admin can resume a pending import preview (Continuar)", async () => {
    const parsed = buildParsedCashflow([{ year: 2097, month: 12, amount: "1500.00" }]);
    const id = await insertPendingImport(parsed, "resume-me.csv");

    const res = await request(app)
      .get(`/api/imports/${id}/preview`)
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    expect(res.body.importId).toBe(id);
    expect(res.body.originalFilename).toBe("resume-me.csv");
    expect(res.body.coveredPeriods).toEqual([{ year: 2097, month: 12 }]);
    expect(res.body.authoritativeRange).toEqual({
      year: 2097,
      startMonth: 1,
      endMonth: 12,
    });
    expect(res.body.periodImpacts).toHaveLength(12);
    expect(res.body.categories).toBeDefined();
    expect(res.body.monthlyTotals).toHaveLength(1);
    // Track source categories the classifier just inserted so cleanup deletes them.
    const allCats = [
      ...res.body.categories.new,
      ...res.body.categories.mapped,
      ...res.body.categories.unmapped,
    ];
    for (const c of allCats) {
      if (typeof c.sourceCategoryId === "number") {
        createdSourceCategoryIds.push(c.sourceCategoryId);
      }
    }
  });

  it("viewer cannot resume a pending import (403)", async () => {
    const parsed = buildParsedCashflow([{ year: 2097, month: 11, amount: "100.00" }]);
    const id = await insertPendingImport(parsed, "viewer-cant-see.csv");
    const res = await request(app)
      .get(`/api/imports/${id}/preview`)
      .set("Cookie", viewerCookie);
    expect(res.status).toBe(403);
    // Confirm no payload leaks
    expect(res.body.coveredPeriods).toBeUndefined();
    expect(res.body.categories).toBeUndefined();
  });

  it("admin can cancel a pending import; status flips to 'cancelled'", async () => {
    const parsed = buildParsedCashflow([{ year: 2097, month: 10, amount: "200.00" }]);
    const id = await insertPendingImport(parsed, "to-be-cancelled.csv");

    const res = await request(app)
      .post(`/api/imports/${id}/cancel`)
      .set("Cookie", adminCookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ importId: id, status: "cancelled", removedSourceCategoriesCount: 0 });

    const [row] = await db
      .select({ status: importsTable.status })
      .from(importsTable)
      .where(eq(importsTable.id, id));
    expect(row?.status).toBe("cancelled");
  });

  it("cannot cancel an already-cancelled / non-pending import (409)", async () => {
    const parsed = buildParsedCashflow([{ year: 2097, month: 9, amount: "50.00" }]);
    const id = await insertPendingImport(parsed, "double-cancel.csv");
    const first = await request(app)
      .post(`/api/imports/${id}/cancel`)
      .set("Cookie", adminCookie);
    expect(first.status).toBe(200);
    const second = await request(app)
      .post(`/api/imports/${id}/cancel`)
      .set("Cookie", adminCookie);
    expect(second.status).toBe(409);
  });

  it("cannot resume a cancelled import (409)", async () => {
    const parsed = buildParsedCashflow([{ year: 2097, month: 8, amount: "75.00" }]);
    const id = await insertPendingImport(parsed, "resume-cancelled.csv");
    await request(app).post(`/api/imports/${id}/cancel`).set("Cookie", adminCookie);
    const res = await request(app)
      .get(`/api/imports/${id}/preview`)
      .set("Cookie", adminCookie);
    expect(res.status).toBe(409);
  });

  it("cannot CONFIRM a cancelled import (409)", async () => {
    const parsed = buildParsedCashflow([{ year: 2097, month: 7, amount: "25.00" }]);
    const id = await insertPendingImport(parsed, "confirm-cancelled.csv");
    await request(app).post(`/api/imports/${id}/cancel`).set("Cookie", adminCookie);
    const res = await request(app)
      .post(`/api/imports/cashflow/confirm`)
      .send({ importId: id })
      .set("Content-Type", "application/json")
      .set("Cookie", adminCookie);
    expect(res.status).toBe(409);
  });

  it("404 when resuming/cancelling a non-existent import", async () => {
    const r1 = await request(app).get(`/api/imports/9999999/preview`).set("Cookie", adminCookie);
    expect(r1.status).toBe(404);
    const r2 = await request(app)
      .post(`/api/imports/9999999/cancel`)
      .set("Cookie", adminCookie);
    expect(r2.status).toBe(404);
  });

  it("pending imports do NOT create cashflow_entries (dashboards safe)", async () => {
    const parsed = buildParsedCashflow([{ year: 2097, month: 6, amount: "999.00" }]);
    const id = await insertPendingImport(parsed, "no-leak-to-cashflow.csv");

    // Resume the preview (admin clicks Continuar) — still must NOT insert entries.
    await request(app).get(`/api/imports/${id}/preview`).set("Cookie", adminCookie);

    const rows = await db
      .select({ id: cashflowEntriesTable.id })
      .from(cashflowEntriesTable)
      .where(eq(cashflowEntriesTable.importId, id));
    expect(rows.length).toBe(0);
  });

  it("authoritative supersedence replaces the whole movement period but does not touch periods outside the range", async () => {
    // Seed: 1 source category, 1 mapping covering 2025 onwards (open-ended),
    // and one prior 2026 cashflow entry that must remain untouched after we
    // confirm a fresh 2025-only import. Use a unique suffix per run so a
    // previously-leaked row doesn't collide on the unique index.
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    const rawName = `Iso Test Cat ${suffix}`;
    const rawPath = `Receitas Operacionais > ${rawName}`;
    const normalizedName = rawName.toLowerCase();
    const [src] = await db
      .insert(sourceCategoriesTable)
      .values({ rawName, rawPath, normalizedName })
      .returning({ id: sourceCategoriesTable.id });
    createdSourceCategoryIds.push(src!.id);

    const [mgr] = await db
      .select({ id: managerialCategoriesTable.id })
      .from(managerialCategoriesTable)
      .limit(1);
    expect(mgr).toBeTruthy();

    await db.insert(categoryMappingsTable).values({
      sourceCategoryId: src!.id,
      managerialCategoryId: mgr!.id,
      validFromYear: 2097,
      validFromMonth: 1,
      validToYear: null,
      validToMonth: null,
    });
    const removedName = `Removed Test Cat ${suffix}`;
    const [removedSource] = await db
      .insert(sourceCategoriesTable)
      .values({
        rawName: removedName,
        rawPath: `Receitas Operacionais > ${removedName}`,
        normalizedName: removedName.toLowerCase(),
      })
      .returning({ id: sourceCategoriesTable.id });
    createdSourceCategoryIds.push(removedSource!.id);
    await db.insert(categoryMappingsTable).values({
      sourceCategoryId: removedSource!.id,
      managerialCategoryId: mgr!.id,
      validFromYear: 2097,
      validFromMonth: 1,
      validToYear: null,
      validToMonth: null,
    });

    // Pre-existing confirmed 2098 import + entry that must be preserved.
    const [confirmed2026] = await db
      .insert(importsTable)
      .values({
        kind: "cashflow_csv",
        originalFilename: "iso-2098-confirmed.csv",
        fileHash: `iso-2098-${Date.now()}`,
        bytes: 0,
        rowCount: 1,
        status: "success",
        coveredPeriods: [{ year: 2098, month: 3 }],
      })
      .returning({ id: importsTable.id });
    createdImportIds.push(confirmed2026!.id);

    const [entry2026] = await db
      .insert(cashflowEntriesTable)
      .values({
        importId: confirmed2026!.id,
        sourceCategoryId: src!.id,
        year: 2098,
        month: 3,
        amount: "5000.00",
        isCurrent: true,
      })
      .returning({ id: cashflowEntriesTable.id });
    const [removedEntry] = await db
      .insert(cashflowEntriesTable)
      .values({
        importId: confirmed2026!.id,
        sourceCategoryId: removedSource!.id,
        year: 2097,
        month: 2,
        amount: "37.00",
        isCurrent: true,
      })
      .returning({ id: cashflowEntriesTable.id });

    // Now create + confirm a 2097-only pending import for the SAME source category.
    // Build the parsed payload using the same source category key already
    // committed so the classifier matches and confirm proceeds.
    const parsed2097 = buildParsedCashflow([{ year: 2097, month: 2, amount: "111.00" }]);
    parsed2097.categories[0]!.rawName = rawName;
    parsed2097.categories[0]!.rawPath = rawPath;
    parsed2097.categories[0]!.normalizedName = normalizedName;

    const pendingId = await insertPendingImport(parsed2097, "iso-2097-pending.csv");

    const confirm = await request(app)
      .post(`/api/imports/cashflow/confirm`)
      .send({ importId: pendingId })
      .set("Content-Type", "application/json")
      .set("Cookie", adminCookie);
    expect(confirm.status).toBe(200);
    expect(confirm.body.rowsInserted).toBe(1);
    // Critical isolation invariant: nothing from 2026 was superseded.
    expect(confirm.body.rowsSuperseded).toBe(1);

    // The outside-range entry must still be the current version.
    const [check2026] = await db
      .select({ isCurrent: cashflowEntriesTable.isCurrent })
      .from(cashflowEntriesTable)
      .where(eq(cashflowEntriesTable.id, entry2026!.id));
    expect(check2026?.isCurrent).toBe(true);
    const [checkRemoved] = await db
      .select({ isCurrent: cashflowEntriesTable.isCurrent })
      .from(cashflowEntriesTable)
      .where(eq(cashflowEntriesTable.id, removedEntry!.id));
    expect(checkRemoved?.isCurrent).toBe(false);

    // The 2097 row was inserted as current.
    const rows2097 = await db
      .select()
      .from(cashflowEntriesTable)
      .where(eq(cashflowEntriesTable.importId, pendingId));
    expect(rows2097).toHaveLength(1);
    expect(rows2097[0]!.year).toBe(2097);
    expect(rows2097[0]!.month).toBe(2);
    expect(rows2097[0]!.isCurrent).toBe(true);
  });

  it("preserves an anomalous internal empty month while importing surrounding movement months", async () => {
    const year = 2090;
    const source = await createMappedSource(year, "internal-empty");
    const prior = await createSuccessfulImportWithEntries(
      source.id,
      [{ year, month: 2, amount: "73.25" }],
      "internal-empty-prior",
    );
    const parsed = assignSource(
      buildParsedCashflow([
        { year, month: 1, amount: "100.00" },
        { year, month: 2, amount: "0.00" },
        { year, month: 3, amount: "300.00" },
      ]),
      source,
    );
    parsed.coveredPeriods = [
      { year, month: 1 },
      { year, month: 3 },
    ];
    parsed.monthlyTotals[1]!.hasMovement = false;
    parsed.categories[0]!.amounts = [
      { year, month: 1, amount: "100.00" },
      { year, month: 3, amount: "300.00" },
    ];
    const pendingId = await insertPendingImport(parsed, "internal-empty.csv");

    const preview = await request(app)
      .get(`/api/imports/${pendingId}/preview`)
      .set("Cookie", adminCookie);
    expect(preview.status).toBe(200);
    expect(preview.body.coveredPeriods).toEqual([
      { year, month: 1 },
      { year, month: 3 },
    ]);
    expect(preview.body.periodImpacts[1]).toMatchObject({
      year,
      month: 2,
      comparison: "anomaly",
      willReplace: false,
      valueAtRisk: "73.25",
    });

    const confirmed = await confirm(pendingId);
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.rowsInserted).toBe(2);
    const [preserved] = await db
      .select({ isCurrent: cashflowEntriesTable.isCurrent })
      .from(cashflowEntriesTable)
      .where(eq(cashflowEntriesTable.id, prior.entryIds[0]!));
    expect(preserved?.isCurrent).toBe(true);
  });

  it("blocks a multi-period file for a published material delta and rolls back every write", async () => {
    const year = 2091;
    const source = await createMappedSource(year, "published-block");
    const prior = await createSuccessfulImportWithEntries(
      source.id,
      [
        { year, month: 1, amount: "100.00" },
        { year, month: 2, amount: "200.00" },
      ],
      "published-block-prior",
    );
    await setPeriod(year, 1, "published");
    const parsed = assignSource(
      buildParsedCashflow([
        { year, month: 1, amount: "100.02" },
        { year, month: 2, amount: "250.00" },
      ]),
      source,
    );
    const pendingId = await insertPendingImport(parsed, "published-block.csv");

    const blocked = await confirm(pendingId);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toContain("Reabra a competência para confirmar.");
    expect(blocked.body.blockedPeriods).toEqual([{ year, month: 1, state: "published" }]);

    const oldRows = await db
      .select({ id: cashflowEntriesTable.id, isCurrent: cashflowEntriesTable.isCurrent })
      .from(cashflowEntriesTable)
      .where(inArray(cashflowEntriesTable.id, prior.entryIds));
    expect(oldRows.every((row) => row.isCurrent)).toBe(true);
    const incomingRows = await db
      .select({ id: cashflowEntriesTable.id })
      .from(cashflowEntriesTable)
      .where(eq(cashflowEntriesTable.importId, pendingId));
    expect(incomingRows).toHaveLength(0);
    const [pending] = await db
      .select({ status: importsTable.status })
      .from(importsTable)
      .where(eq(importsTable.id, pendingId));
    expect(pending?.status).toBe("pending_confirmation");
  });

  it("allows a published zero-delta replacement", async () => {
    const year = 2092;
    const source = await createMappedSource(year, "published-equal");
    const prior = await createSuccessfulImportWithEntries(
      source.id,
      [{ year, month: 1, amount: "125.00" }],
      "published-equal-prior",
    );
    await setPeriod(year, 1, "published");
    const pendingId = await insertPendingImport(
      assignSource(buildParsedCashflow([{ year, month: 1, amount: "125.00" }]), source),
      "published-equal.csv",
    );

    const confirmed = await confirm(pendingId);
    expect(confirmed.status).toBe(200);
    const [old] = await db
      .select({ isCurrent: cashflowEntriesTable.isCurrent })
      .from(cashflowEntriesTable)
      .where(eq(cashflowEntriesTable.id, prior.entryIds[0]!));
    expect(old?.isCurrent).toBe(false);
    const [period] = await db
      .select({ state: periodsTable.state })
      .from(periodsTable)
      .where(and(eq(periodsTable.year, year), eq(periodsTable.month, 1)));
    expect(period?.state).toBe("published");
  });

  it("allows exactly R$ 0.01 of delta in a published period", async () => {
    const year = 2088;
    const source = await createMappedSource(year, "published-tolerance");
    await createSuccessfulImportWithEntries(
      source.id,
      [{ year, month: 1, amount: "100.00" }],
      "published-tolerance-prior",
    );
    await setPeriod(year, 1, "published");
    const pendingId = await insertPendingImport(
      assignSource(buildParsedCashflow([{ year, month: 1, amount: "100.01" }]), source),
      "published-tolerance.csv",
    );

    const preview = await request(app)
      .get(`/api/imports/${pendingId}/preview`)
      .set("Cookie", adminCookie);
    expect(preview.status).toBe(200);
    expect(preview.body.confirmationBlocked).toBe(false);
    expect(preview.body.blockedPeriods).toEqual([]);
    expect(preview.body.periodImpacts[0]).toMatchObject({
      state: "published",
      comparison: "unchanged",
      hasMaterialChange: false,
    });

    const confirmed = await confirm(pendingId);
    expect(confirmed.status).toBe(200);
    const [period] = await db
      .select({ state: periodsTable.state })
      .from(periodsTable)
      .where(and(eq(periodsTable.year, year), eq(periodsTable.month, 1)));
    expect(period?.state).toBe("published");
  });

  it("blocks a published managerial reclassification when cash totals are identical but operating result changes", async () => {
    const year = 2089;
    const currentSource = await createMappedSource(
      year,
      "reclassification-current",
      revenueManagerialCategoryId,
    );
    const incomingSource = await createMappedSource(
      year,
      "reclassification-incoming",
      financialRevenueManagerialCategoryId,
    );
    const prior = await createSuccessfulImportWithEntries(
      currentSource.id,
      [{ year, month: 1, amount: "500.00" }],
      "reclassification-prior",
    );
    await setPeriod(year, 1, "published");
    const pendingId = await insertPendingImport(
      assignSource(
        buildParsedCashflow([{ year, month: 1, amount: "500.00" }]),
        incomingSource,
      ),
      "reclassification.csv",
    );

    const preview = await request(app)
      .get(`/api/imports/${pendingId}/preview`)
      .set("Cookie", adminCookie);
    expect(preview.status).toBe(200);
    expect(preview.body.confirmationBlocked).toBe(true);
    const impact = preview.body.periodImpacts[0];
    expect(impact).toMatchObject({
      state: "published",
      comparison: "changed",
      hasMaterialChange: true,
    });
    expect(
      impact.deltas.filter((delta: { kind: string }) => delta.kind === "operating_result"),
    ).toEqual([
      expect.objectContaining({
        code: "RESULTADO_OPERACIONAL",
        delta: "-500.00",
      }),
    ]);
    for (const unchangedKind of ["inflows", "outflows", "cash_generation"]) {
      expect(
        impact.deltas.filter(
          (delta: { kind: string }) => delta.kind === unchangedKind,
        ),
      ).toEqual([]);
    }
    const categoryDeltas = impact.deltas.filter(
      (delta: { kind: string }) => delta.kind === "managerial_category",
    );
    expect(categoryDeltas).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "RECEITA", delta: "-500.00" }),
        expect.objectContaining({ code: "RECEITA_FIN", delta: "500.00" }),
      ]),
    );

    const blocked = await confirm(pendingId);
    expect(blocked.status).toBe(409);
    expect(blocked.body.blockedPeriods).toEqual([{ year, month: 1, state: "published" }]);
    const blockedCategoryDeltas = blocked.body.periodImpacts[0].deltas.filter(
      (delta: { kind: string }) => delta.kind === "managerial_category",
    );
    expect(blockedCategoryDeltas).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "RECEITA", delta: "-500.00" }),
        expect.objectContaining({ code: "RECEITA_FIN", delta: "500.00" }),
      ]),
    );
    expect(
      blocked.body.periodImpacts[0].deltas.filter(
        (delta: { kind: string }) => delta.kind === "operating_result",
      ),
    ).toEqual([
      expect.objectContaining({
        code: "RESULTADO_OPERACIONAL",
        delta: "-500.00",
      }),
    ]);
    for (const unchangedKind of ["inflows", "outflows", "cash_generation"]) {
      expect(
        blocked.body.periodImpacts[0].deltas.filter(
          (delta: { kind: string }) => delta.kind === unchangedKind,
        ),
      ).toEqual([]);
    }
    const [old] = await db
      .select({ isCurrent: cashflowEntriesTable.isCurrent })
      .from(cashflowEntriesTable)
      .where(eq(cashflowEntriesTable.id, prior.entryIds[0]!));
    expect(old?.isCurrent).toBe(true);
    const blockedIncomingRows = await db
      .select({ id: cashflowEntriesTable.id })
      .from(cashflowEntriesTable)
      .where(eq(cashflowEntriesTable.importId, pendingId));
    expect(blockedIncomingRows).toHaveLength(0);
    const [stillPending] = await db
      .select({ status: importsTable.status })
      .from(importsTable)
      .where(eq(importsTable.id, pendingId));
    expect(stillPending?.status).toBe("pending_confirmation");
  });

  it("demotes only materially changed validated periods and records exactly one event and audit row", async () => {
    const year = 2093;
    const source = await createMappedSource(year, "validated");
    await createSuccessfulImportWithEntries(
      source.id,
      [
        { year, month: 1, amount: "100.00" },
        { year, month: 2, amount: "200.00" },
      ],
      "validated-prior",
    );
    await setPeriod(year, 1, "validated");
    await setPeriod(year, 2, "validated");
    const pendingId = await insertPendingImport(
      assignSource(
        buildParsedCashflow([
          { year, month: 1, amount: "101.00" },
          { year, month: 2, amount: "200.00" },
        ]),
        source,
      ),
      "validated-mixed.csv",
    );

    const confirmed = await confirm(pendingId);
    expect(confirmed.status).toBe(200);
    const periods = await db
      .select()
      .from(periodsTable)
      .where(eq(periodsTable.year, year));
    const changed = periods.find((period) => period.month === 1)!;
    const unchanged = periods.find((period) => period.month === 2)!;
    expect(changed.state).toBe("draft");
    expect(changed.validatedBy).toBeNull();
    expect(changed.validatedAt).toBeNull();
    expect(unchanged.state).toBe("validated");
    expect(unchanged.validatedBy).toBe(adminUserId);
    expect(unchanged.validatedAt).not.toBeNull();

    const events = await db
      .select()
      .from(periodEventsTable)
      .where(eq(periodEventsTable.year, year));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ month: 1, fromState: "validated", toState: "draft" });
    const audits = await db
      .select()
      .from(auditLogTable)
      .where(
        and(
          eq(auditLogTable.entity, "period"),
          inArray(auditLogTable.entityId, [
            `${year}-01`,
            `${year}-02`,
          ]),
        ),
      );
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      action: "demote_after_cashflow_import",
      entityId: `${year}-01`,
    });
  });

  it("re-imports identical file content as a second history version with one current row", async () => {
    const year = 2094;
    const source = await createMappedSource(year, "idempotent");
    const parsed = assignSource(
      buildParsedCashflow([{ year, month: 1, amount: "456.78" }]),
      source,
    );
    const hash = `same-file-${Date.now()}-${Math.random()}`;
    const firstId = await insertPendingImport(parsed, "same-file.csv", hash);
    expect((await confirm(firstId)).status).toBe(200);
    const secondId = await insertPendingImport(parsed, "same-file.csv", hash);
    expect((await confirm(secondId)).status).toBe(200);

    const versions = await db
      .select({
        importId: cashflowEntriesTable.importId,
        amount: cashflowEntriesTable.amount,
        isCurrent: cashflowEntriesTable.isCurrent,
      })
      .from(cashflowEntriesTable)
      .where(
        and(
          eq(cashflowEntriesTable.sourceCategoryId, source.id),
          eq(cashflowEntriesTable.year, year),
          eq(cashflowEntriesTable.month, 1),
        ),
      );
    expect(versions).toHaveLength(2);
    expect(versions.map((row) => Number(row.amount))).toEqual([456.78, 456.78]);
    expect(versions.filter((row) => row.isCurrent)).toHaveLength(1);
    expect(versions.find((row) => row.isCurrent)?.importId).toBe(secondId);
    const importHistory = await db
      .select({ id: importsTable.id, status: importsTable.status })
      .from(importsTable)
      .where(inArray(importsTable.id, [firstId, secondId]));
    expect(importHistory).toHaveLength(2);
    expect(importHistory.every((row) => row.status === "success")).toBe(true);
  });

  it("allows a material replacement in a reopened period", async () => {
    const year = 2095;
    const source = await createMappedSource(year, "reopened");
    await createSuccessfulImportWithEntries(
      source.id,
      [{ year, month: 1, amount: "10.00" }],
      "reopened-prior",
    );
    await setPeriod(year, 1, "reopened");
    const pendingId = await insertPendingImport(
      assignSource(buildParsedCashflow([{ year, month: 1, amount: "99.00" }]), source),
      "reopened.csv",
    );
    const confirmed = await confirm(pendingId);
    expect(confirmed.status).toBe(200);
    const [period] = await db
      .select({ state: periodsTable.state })
      .from(periodsTable)
      .where(and(eq(periodsTable.year, year), eq(periodsTable.month, 1)));
    expect(period?.state).toBe("reopened");
  });

  it("requires admin authorization to confirm an import", async () => {
    const year = 2096;
    const source = await createMappedSource(year, "confirm-rbac");
    const viewerImport = await insertPendingImport(
      assignSource(buildParsedCashflow([{ year, month: 1, amount: "1.00" }]), source),
      "viewer-confirm.csv",
    );
    const viewer = await confirm(viewerImport, viewerCookie);
    expect(viewer.status).toBe(403);

    const unauthenticatedImport = await insertPendingImport(
      assignSource(buildParsedCashflow([{ year, month: 1, amount: "2.00" }]), source),
      "unauthenticated-confirm.csv",
    );
    const unauthenticated = await request(app)
      .post("/api/imports/cashflow/confirm")
      .send({ importId: unauthenticatedImport })
      .set("Content-Type", "application/json");
    expect(unauthenticated.status).toBe(401);

    for (const importId of [viewerImport, unauthenticatedImport]) {
      const [row] = await db
        .select({ status: importsTable.status })
        .from(importsTable)
        .where(eq(importsTable.id, importId));
      expect(row?.status).toBe("pending_confirmation");
    }
  });

  it("serializes concurrent confirm and cancel so exactly one terminal outcome wins", async () => {
    const year = 2087;
    const source = await createMappedSource(year, "confirm-cancel-race");
    const pendingId = await insertPendingImport(
      assignSource(buildParsedCashflow([{ year, month: 1, amount: "321.00" }]), source),
      "confirm-cancel-race.csv",
    );

    const [confirmation, cancellation] = await Promise.all([
      confirm(pendingId),
      request(app)
        .post(`/api/imports/${pendingId}/cancel`)
        .set("Cookie", adminCookie),
    ]);
    expect([confirmation.status, cancellation.status].filter((status) => status === 200)).toHaveLength(
      1,
    );
    expect([confirmation.status, cancellation.status].filter((status) => status === 409)).toHaveLength(
      1,
    );

    const [imp] = await db
      .select({ status: importsTable.status })
      .from(importsTable)
      .where(eq(importsTable.id, pendingId));
    const rows = await db
      .select({ isCurrent: cashflowEntriesTable.isCurrent })
      .from(cashflowEntriesTable)
      .where(eq(cashflowEntriesTable.importId, pendingId));
    if (confirmation.status === 200) {
      expect(imp?.status).toBe("success");
      expect(rows).toHaveLength(1);
      expect(rows[0]?.isCurrent).toBe(true);
    } else {
      expect(cancellation.status).toBe(200);
      expect(imp?.status).toBe("cancelled");
      expect(rows).toHaveLength(0);
    }
    expect(imp?.status === "cancelled" && rows.some((row) => row.isCurrent)).toBe(false);
  });

  it("replaces an old renamed and re-pathed source with the new mapped source for the whole period", async () => {
    const year = 2086;
    const oldSource = await createMappedSource(
      year,
      "rename-old",
      revenueManagerialCategoryId,
    );
    const newSource = await createMappedSource(
      year,
      "rename-new",
      revenueManagerialCategoryId,
    );
    const prior = await createSuccessfulImportWithEntries(
      oldSource.id,
      [{ year, month: 1, amount: "880.00" }],
      "rename-prior",
    );
    const pendingId = await insertPendingImport(
      assignSource(buildParsedCashflow([{ year, month: 1, amount: "880.00" }]), newSource),
      "renamed-and-repathed.csv",
    );

    const confirmed = await confirm(pendingId);
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.rowsSuperseded).toBe(1);
    expect(confirmed.body.rowsInserted).toBe(1);
    const [oldRow] = await db
      .select({ isCurrent: cashflowEntriesTable.isCurrent })
      .from(cashflowEntriesTable)
      .where(eq(cashflowEntriesTable.id, prior.entryIds[0]!));
    expect(oldRow?.isCurrent).toBe(false);
    const [newRow] = await db
      .select({
        sourceCategoryId: cashflowEntriesTable.sourceCategoryId,
        isCurrent: cashflowEntriesTable.isCurrent,
      })
      .from(cashflowEntriesTable)
      .where(eq(cashflowEntriesTable.importId, pendingId));
    expect(newRow).toEqual({ sourceCategoryId: newSource.id, isCurrent: true });
  });

  it("keeps only the latest cumulative rows through sequential imports and a source path change", async () => {
    const year = 2099;
    const oldPathSource = await createMappedSource(year, "sequential-old-path");
    const newPathSource = await createMappedSource(year, "sequential-new-path");
    const confirmedImportIds: number[] = [];

    const stages = [
      {
        endMonth: 4,
        source: oldPathSource,
        amounts: ["101.00", "102.00", "103.00", "104.00"],
      },
      {
        endMonth: 5,
        source: oldPathSource,
        amounts: ["201.00", "202.00", "203.00", "204.00", "205.00"],
      },
      {
        endMonth: 6,
        source: newPathSource,
        amounts: ["301.00", "302.00", "303.00", "304.00", "305.00", "306.00"],
      },
      {
        endMonth: 7,
        source: newPathSource,
        amounts: [
          "401.00",
          "402.00",
          "403.00",
          "404.00",
          "405.00",
          "406.00",
          "407.00",
        ],
      },
    ];

    for (const [stageIndex, stage] of stages.entries()) {
      const periods = stage.amounts.map((amount, index) => ({
        year,
        month: index + 1,
        amount,
      }));
      const importId = await insertPendingImport(
        assignSource(buildParsedCashflow(periods), stage.source),
        `sequential-jan-${stage.endMonth}.csv`,
      );
      const confirmed = await confirm(importId);
      expect(confirmed.status).toBe(200);
      expect(confirmed.body.rowsInserted).toBe(stage.endMonth);
      expect(confirmed.body.rowsSuperseded).toBe(
        stageIndex === 0 ? 0 : stages[stageIndex - 1]!.endMonth,
      );
      confirmedImportIds.push(importId);

      const currentRows = await db
        .select({
          importId: cashflowEntriesTable.importId,
          sourceCategoryId: cashflowEntriesTable.sourceCategoryId,
          month: cashflowEntriesTable.month,
          amount: cashflowEntriesTable.amount,
        })
        .from(cashflowEntriesTable)
        .where(
          and(
            eq(cashflowEntriesTable.year, year),
            eq(cashflowEntriesTable.isCurrent, true),
          ),
        );
      currentRows.sort((a, b) => a.month - b.month);
      expect(currentRows).toHaveLength(stage.endMonth);
      expect(currentRows).toEqual(
        stage.amounts.map((amount, index) => ({
          importId,
          sourceCategoryId: stage.source.id,
          month: index + 1,
          amount,
        })),
      );

      const previousImportIds = confirmedImportIds.slice(0, -1);
      if (previousImportIds.length) {
        const orphanedOldImportRows = await db
          .select({ id: cashflowEntriesTable.id })
          .from(cashflowEntriesTable)
          .where(
            and(
              inArray(cashflowEntriesTable.importId, previousImportIds),
              eq(cashflowEntriesTable.isCurrent, true),
            ),
          );
        expect(orphanedOldImportRows).toHaveLength(0);
      }
      if (stageIndex >= 2) {
        const orphanedOldPathRows = await db
          .select({ id: cashflowEntriesTable.id })
          .from(cashflowEntriesTable)
          .where(
            and(
              eq(cashflowEntriesTable.sourceCategoryId, oldPathSource.id),
              eq(cashflowEntriesTable.year, year),
              eq(cashflowEntriesTable.isCurrent, true),
            ),
          );
        expect(orphanedOldPathRows).toHaveLength(0);
      } else {
        const prematureNewPathRows = await db
          .select({ id: cashflowEntriesTable.id })
          .from(cashflowEntriesTable)
          .where(
            and(
              eq(cashflowEntriesTable.sourceCategoryId, newPathSource.id),
              eq(cashflowEntriesTable.year, year),
              eq(cashflowEntriesTable.isCurrent, true),
            ),
          );
        expect(prematureNewPathRows).toHaveLength(0);
      }
    }

    const finalCurrentRows = await db
      .select({
        importId: cashflowEntriesTable.importId,
        sourceCategoryId: cashflowEntriesTable.sourceCategoryId,
        month: cashflowEntriesTable.month,
        amount: cashflowEntriesTable.amount,
      })
      .from(cashflowEntriesTable)
      .where(
        and(
          eq(cashflowEntriesTable.year, year),
          eq(cashflowEntriesTable.isCurrent, true),
        ),
      );
    finalCurrentRows.sort((a, b) => a.month - b.month);
    expect(finalCurrentRows).toEqual(
      stages[3]!.amounts.map((amount, index) => ({
        importId: confirmedImportIds[3],
        sourceCategoryId: newPathSource.id,
        month: index + 1,
        amount,
      })),
    );
    expect(finalCurrentRows.map((row) => row.month)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("preserves every managerial figure across an identical full-year reimport without duplicate current rows", async () => {
    const year = 2100;
    const source = await createMappedSource(year, "full-year-identical");
    const periods = Array.from({ length: 12 }, (_, index) => ({
      year,
      month: index + 1,
      amount: `${(index + 1) * 111}.00`,
    }));
    const parsed = assignSource(buildParsedCashflow(periods), source);

    const firstId = await insertPendingImport(parsed, "full-year-first.csv");
    const firstConfirmation = await confirm(firstId);
    expect(firstConfirmation.status).toBe(200);
    expect(firstConfirmation.body.rowsInserted).toBe(12);

    const reportsBefore = [];
    for (let month = 1; month <= 12; month += 1) {
      const report = await request(app)
        .get(`/api/cashflow/${year}/${month}`)
        .set("Cookie", adminCookie);
      expect(report.status).toBe(200);
      reportsBefore.push(report.body);
    }

    const secondId = await insertPendingImport(parsed, "full-year-second.csv");
    const secondConfirmation = await confirm(secondId);
    expect(secondConfirmation.status).toBe(200);
    expect(secondConfirmation.body.rowsInserted).toBe(12);
    expect(secondConfirmation.body.rowsSuperseded).toBe(12);

    const flattenFigures = (
      categories: Array<{ code: string; amount: number; children: unknown[] }>,
    ): Array<{ code: string; amount: number }> =>
      categories.flatMap((category) => [
        { code: category.code, amount: category.amount },
        ...flattenFigures(
          category.children as Array<{ code: string; amount: number; children: unknown[] }>,
        ),
      ]);

    for (let month = 1; month <= 12; month += 1) {
      const after = await request(app)
        .get(`/api/cashflow/${year}/${month}`)
        .set("Cookie", adminCookie);
      expect(after.status).toBe(200);
      const before = reportsBefore[month - 1]!;
      expect(flattenFigures(after.body.categories)).toEqual(
        flattenFigures(before.categories),
      );
      expect(after.body.operatingSummary.resultadoOperacional).toBe(
        before.operatingSummary.resultadoOperacional,
      );
      expect(after.body.totals.resultado).toBe(before.totals.resultado);
    }

    const allVersions = await db
      .select({
        importId: cashflowEntriesTable.importId,
        month: cashflowEntriesTable.month,
        isCurrent: cashflowEntriesTable.isCurrent,
      })
      .from(cashflowEntriesTable)
      .where(
        and(
          eq(cashflowEntriesTable.sourceCategoryId, source.id),
          eq(cashflowEntriesTable.year, year),
        ),
      );
    expect(allVersions).toHaveLength(24);
    const currentRows = allVersions.filter((row) => row.isCurrent);
    expect(currentRows).toHaveLength(12);
    expect(new Set(currentRows.map((row) => row.month)).size).toBe(12);
    expect(currentRows.every((row) => row.importId === secondId)).toBe(true);
    expect(
      allVersions.filter((row) => row.importId === firstId && row.isCurrent),
    ).toHaveLength(0);
  });

  it("rolls back retirement, demotion, events, audit, and import status when insertion fails", async () => {
    const year = 2085;
    const source = await createMappedSource(year, "insertion-rollback");
    const prior = await createSuccessfulImportWithEntries(
      source.id,
      [{ year, month: 1, amount: "40.00" }],
      "insertion-rollback-prior",
    );
    await setPeriod(year, 1, "validated");
    const pendingId = await insertPendingImport(
      assignSource(
        buildParsedCashflow([{ year, month: 1, amount: "999999999999999.00" }]),
        source,
      ),
      "insertion-overflow.csv",
    );

    const failed = await confirm(pendingId);
    expect(failed.status).toBe(500);

    const [oldRow] = await db
      .select({ isCurrent: cashflowEntriesTable.isCurrent })
      .from(cashflowEntriesTable)
      .where(eq(cashflowEntriesTable.id, prior.entryIds[0]!));
    expect(oldRow?.isCurrent).toBe(true);
    const partialRows = await db
      .select({ id: cashflowEntriesTable.id })
      .from(cashflowEntriesTable)
      .where(eq(cashflowEntriesTable.importId, pendingId));
    expect(partialRows).toHaveLength(0);
    const [imp] = await db
      .select({ status: importsTable.status })
      .from(importsTable)
      .where(eq(importsTable.id, pendingId));
    expect(imp?.status).toBe("pending_confirmation");
    const [period] = await db
      .select({
        state: periodsTable.state,
        validatedBy: periodsTable.validatedBy,
        validatedAt: periodsTable.validatedAt,
      })
      .from(periodsTable)
      .where(and(eq(periodsTable.year, year), eq(periodsTable.month, 1)));
    expect(period?.state).toBe("validated");
    expect(period?.validatedBy).toBe(adminUserId);
    expect(period?.validatedAt).not.toBeNull();
    const events = await db
      .select({ id: periodEventsTable.id })
      .from(periodEventsTable)
      .where(and(eq(periodEventsTable.year, year), eq(periodEventsTable.month, 1)));
    expect(events).toHaveLength(0);
    const audits = await db
      .select({ id: auditLogTable.id })
      .from(auditLogTable)
      .where(
        and(
          eq(auditLogTable.entity, "period"),
          eq(auditLogTable.entityId, `${year}-01`),
        ),
      );
    expect(audits).toHaveLength(0);
  });
});
