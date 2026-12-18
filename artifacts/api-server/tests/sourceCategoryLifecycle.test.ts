/**
 * Source categories registered by cash-flow previews: derived "new" state,
 * read-only resume, conservative cleanup on cancel, RESTRICT mapping FK,
 * atomic upload and the lock order shared with confirm/closing.
 *
 * Runs only against the isolated test database (DEMO_TEST_DB=1 +
 * TEST_DATABASE_URL). Every fixture uses a unique suffix and far-future years.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import iconv from "iconv-lite";
import { and, eq, inArray, like, sql } from "drizzle-orm";
import app from "../src/app";
import {
  db,
  pool,
  importsTable,
  cashflowEntriesTable,
  sourceCategoriesTable,
  managerialCategoriesTable,
  categoryMappingsTable,
  periodsTable,
  periodEventsTable,
  auditLogTable,
} from "@workspace/db";
import { normalizeName } from "../src/lib/parsers/contaAzulCashflow";

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "";
const SUFFIX = `${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
const TAG = `SCL${SUFFIX}`;
const YEARS = [2071, 2072, 2073, 2074, 2075, 2076, 2077, 2078, 2079];

let adminCookie = "";
let revenueId = 0;
const createdImportIds: number[] = [];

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

type Cat = {
  rawName: string;
  rawPath: string;
  normalizedName: string;
  amounts: { year: number; month: number; amount: string }[];
};

let catCounter = 0;
function cat(label: string, amounts: { year: number; month: number; amount: string }[]): Cat {
  catCounter += 1;
  const rawName = `${TAG} ${label} ${catCounter}`;
  return {
    rawName,
    rawPath: `Receitas ${TAG} > ${rawName}`,
    normalizedName: rawName.toLowerCase(),
    amounts,
  };
}

function parsedOf(categories: Cat[]) {
  const keys = new Map<string, { year: number; month: number }>();
  for (const c of categories) for (const a of c.amounts) keys.set(`${a.year}-${a.month}`, a);
  const periods = [...keys.values()].sort((a, b) => a.year - b.year || a.month - b.month);
  return {
    coveredPeriods: periods.map((p) => ({ year: p.year, month: p.month })),
    excludedPeriods: [] as { year: number; month: number }[],
    monthlyTotals: periods.map((p) => ({
      year: p.year,
      month: p.month,
      inflow: "0.00",
      outflow: "0.00",
      net: "0.00",
      saldoFinalCaixa: "0.00",
      saldoInicialCaixa: "0.00",
      hasMovement: true,
    })),
    categories,
    warnings: [] as string[],
  };
}

async function insertSource(c: Cat) {
  const [row] = await db
    .insert(sourceCategoriesTable)
    .values({ rawName: c.rawName, rawPath: c.rawPath, normalizedName: c.normalizedName })
    .returning();
  return row!;
}

async function insertMapping(
  sourceCategoryId: number,
  from: { year: number; month: number },
  to: { year: number; month: number } | null = null,
  managerialCategoryId = revenueId,
) {
  await db.insert(categoryMappingsTable).values({
    sourceCategoryId,
    managerialCategoryId,
    validFromYear: from.year,
    validFromMonth: from.month,
    validToYear: to?.year ?? null,
    validToMonth: to?.month ?? null,
  });
}

async function insertImport(
  rawPayload: unknown,
  status: "pending_confirmation" | "success" | "failed" | "cancelled" = "pending_confirmation",
) {
  const [row] = await db
    .insert(importsTable)
    .values({
      kind: "cashflow_csv",
      originalFilename: `${TAG}.csv`,
      fileHash: `${TAG}-${Math.random()}`,
      bytes: 1,
      rowCount: 0,
      importedBy: null,
      status,
      coveredPeriods: [],
      rawPayload: rawPayload as Record<string, unknown>,
    })
    .returning({ id: importsTable.id });
  createdImportIds.push(row!.id);
  return row!.id;
}

async function insertEntry(
  sourceCategoryId: number,
  year: number,
  month: number,
  opts: { isCurrent?: boolean; importStatus?: "success" | "failed" } = {},
) {
  const importId = await insertImport({ parsed: { categories: [] } }, opts.importStatus ?? "success");
  await db.insert(cashflowEntriesTable).values({
    importId,
    sourceCategoryId,
    year,
    month,
    amount: "10.00",
    isCurrent: opts.isCurrent ?? true,
  });
}

async function sourceExists(id: number) {
  const rows = await db
    .select({ id: sourceCategoriesTable.id })
    .from(sourceCategoriesTable)
    .where(eq(sourceCategoriesTable.id, id));
  return rows.length === 1;
}

async function mappingCount(sourceCategoryId: number) {
  const rows = await db
    .select({ id: categoryMappingsTable.id })
    .from(categoryMappingsTable)
    .where(eq(categoryMappingsTable.sourceCategoryId, sourceCategoryId));
  return rows.length;
}

function cancel(id: number) {
  return request(app).post(`/api/imports/${id}/cancel`).set("Cookie", adminCookie);
}
function resume(id: number) {
  return request(app).get(`/api/imports/${id}/preview`).set("Cookie", adminCookie);
}
function confirm(id: number) {
  return request(app)
    .post("/api/imports/cashflow/confirm")
    .set("Cookie", adminCookie)
    .send({ importId: id });
}
function bulk(items: Record<string, unknown>[]) {
  return request(app).post("/api/mappings/bulk").set("Cookie", adminCookie).send({ items });
}

function csvOf(year: number, leaves: string[], root = `Receitas ${TAG}`) {
  const lines = [
    `Categoria;JAN/${year};FEV/${year}`,
    "Saldo Inicial de Caixa;0,00;0,00",
    `${root};${leaves.length * 100},00;${leaves.length * 100},00`,
    ...leaves.map((leaf) => `  ${leaf};100,00;100,00`),
    `Total;${leaves.length * 100},00;${leaves.length * 100},00`,
    `Saldo Final de Caixa;${leaves.length * 100},00;${leaves.length * 200},00`,
  ];
  return iconv.encode(lines.join("\r\n"), "win1252");
}
function upload(buffer: Buffer, filename = `${TAG}-upload.csv`) {
  return request(app)
    .post("/api/imports/cashflow/preview")
    .set("Cookie", adminCookie)
    .attach("file", buffer, filename);
}
function leafSource(leaf: string, root = `Receitas ${TAG}`) {
  return db
    .select()
    .from(sourceCategoriesTable)
    .where(
      and(
        eq(sourceCategoriesTable.rawPath, `${root} > ${leaf}`),
        eq(sourceCategoriesTable.normalizedName, normalizeName(leaf)),
      ),
    );
}

/** Start a supertest request immediately (supertest is lazy until awaited). */
function start<T>(req: PromiseLike<T>): Promise<T> {
  return Promise.resolve().then(() => req);
}

async function waitForLockWaiters(count: number, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const res = await pool.query(
      `select count(*)::int as n from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`,
    );
    if (res.rows[0].n >= count) return;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${count} lock waiter(s)`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** Hold a table lock on a dedicated connection until release() is called. */
async function holdLock(lockSql: string) {
  const client = await pool.connect();
  await client.query("begin");
  await client.query(lockSql);
  return {
    client,
    async release(beforeCommit?: (c: typeof client) => Promise<void>) {
      try {
        if (beforeCommit) await beforeCommit(client);
        await client.query("commit");
      } finally {
        client.release();
      }
    },
  };
}

beforeAll(async () => {
  adminCookie = await login("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
  const [revenue] = await db
    .select({ id: managerialCategoriesTable.id })
    .from(managerialCategoriesTable)
    .where(eq(managerialCategoriesTable.code, "RECEITA"));
  revenueId = revenue!.id;
});

afterAll(async () => {
  await pool.query(`drop trigger if exists scl_fail_import_write on imports`);
  await pool.query(`drop function if exists scl_fail_import_write()`);
  const fixtureImports = await db
    .select({ id: importsTable.id })
    .from(importsTable)
    .where(like(importsTable.originalFilename, `${TAG}%`));
  const importIds = [...new Set([...createdImportIds, ...fixtureImports.map((i) => i.id)])];
  if (importIds.length) {
    await db.delete(cashflowEntriesTable).where(inArray(cashflowEntriesTable.importId, importIds));
    await db.delete(importsTable).where(inArray(importsTable.id, importIds));
  }
  const sources = await db
    .select({ id: sourceCategoriesTable.id })
    .from(sourceCategoriesTable)
    .where(like(sourceCategoriesTable.rawPath, `%${TAG}%`));
  const sourceIds = sources.map((s) => s.id);
  if (sourceIds.length) {
    await db.delete(cashflowEntriesTable).where(inArray(cashflowEntriesTable.sourceCategoryId, sourceIds));
    await db.delete(categoryMappingsTable).where(inArray(categoryMappingsTable.sourceCategoryId, sourceIds));
    await db.delete(sourceCategoriesTable).where(inArray(sourceCategoriesTable.id, sourceIds));
  }
  await db.delete(auditLogTable).where(
    and(
      eq(auditLogTable.entity, "period"),
      sql`${auditLogTable.entityId} like any (${sql.raw(`ARRAY[${YEARS.map((y) => `'${y}-%'`).join(",")}]`)})`,
    ),
  );
  await db.delete(periodEventsTable).where(inArray(periodEventsTable.year, YEARS));
  await db.delete(periodsTable).where(inArray(periodsTable.year, YEARS));
});

describe("derived 'new' classification and resume", () => {
  it("buckets are disjoint and complete; new means no success entry, covered new does not block", async () => {
    const y = 2079;
    const historical = cat("historical", [{ year: y, month: 1, amount: "1.00" }]);
    const coveredNew = cat("covered-new", [{ year: y, month: 1, amount: "2.00" }, { year: y, month: 2, amount: "2.00" }]);
    const partialNew = cat("partial-new", [{ year: y, month: 1, amount: "3.00" }, { year: y, month: 2, amount: "3.00" }]);
    const usedUnmapped = cat("used-unmapped", [{ year: y, month: 1, amount: "4.00" }]);
    const anomalous = cat("anomalous", [{ year: y, month: 1, amount: "5.00" }]);

    const sHist = await insertSource(historical);
    await insertMapping(sHist.id, { year: y, month: 1 });
    await insertEntry(sHist.id, y - 1, 12, { isCurrent: false }); // historical only, success
    const sCovered = await insertSource(coveredNew);
    await insertMapping(sCovered.id, { year: y, month: 1 });
    const sPartial = await insertSource(partialNew);
    await insertMapping(sPartial.id, { year: y, month: 1 }, { year: y, month: 1 });
    const sUsed = await insertSource(usedUnmapped);
    await insertEntry(sUsed.id, y - 1, 12);
    const sAnom = await insertSource(anomalous);
    await insertEntry(sAnom.id, y - 1, 12, { importStatus: "failed" });

    const id = await insertImport({
      parsed: parsedOf([historical, coveredNew, partialNew, usedUnmapped, anomalous]),
    });
    const res = await resume(id);
    expect(res.status).toBe(200);
    const { new: news, mapped, unmapped } = res.body.categories;
    const ids = (arr: { sourceCategoryId: number }[]) => arr.map((c) => c.sourceCategoryId).sort();
    expect(ids(mapped)).toEqual([sHist.id]);
    expect(ids(unmapped)).toEqual([sUsed.id]);
    expect(ids(news)).toEqual([sCovered.id, sPartial.id, sAnom.id].sort());
    const all = [...ids(news), ...ids(mapped), ...ids(unmapped)];
    expect(new Set(all).size).toBe(5);
    const byId = new Map(news.map((c: { sourceCategoryId: number }) => [c.sourceCategoryId, c]));
    expect(byId.get(sCovered.id)).toMatchObject({ fullyCovered: true, rawName: coveredNew.rawName });
    expect(byId.get(sPartial.id)).toMatchObject({ fullyCovered: false });
    expect(byId.get(sAnom.id)).toMatchObject({ fullyCovered: false });

    // Mapping listing shares the same definition.
    const list = await request(app)
      .get(`/api/mappings?search=${encodeURIComponent(TAG)}`)
      .set("Cookie", adminCookie);
    expect(list.status).toBe(200);
    const row = (sid: number) => list.body.find((r: { sourceCategoryId: number }) => r.sourceCategoryId === sid);
    expect(row(sHist.id).isNew).toBe(false);
    expect(row(sUsed.id).isNew).toBe(false);
    expect(row(sCovered.id).isNew).toBe(true);
    expect(row(sAnom.id).isNew).toBe(true);
    const unmappedList = await request(app)
      .get(`/api/mappings?status=unmapped&search=${encodeURIComponent(TAG)}`)
      .set("Cookie", adminCookie);
    const unmappedIds = unmappedList.body.map((r: { sourceCategoryId: number }) => r.sourceCategoryId);
    expect(unmappedIds).toContain(sUsed.id);
    expect(unmappedIds).not.toContain(sAnom.id); // new, not "unmapped"
    expect(unmappedList.body.every((r: { isNew: boolean }) => r.isNew === false)).toBe(true);
  });

  it("resume performs zero writes (row versions unchanged) and reflects new mappings", async () => {
    const y = 2078;
    const c1 = cat("resume", [{ year: y, month: 1, amount: "7.00" }]);
    const s1 = await insertSource(c1);
    const id = await insertImport({ parsed: parsedOf([c1]) });
    const versions = async () => {
      const r = await pool.query(
        `select (select xmin::text from imports where id = $1) as imp,
                (select xmin::text from source_categories where id = $2) as src,
                (select count(*)::int from source_categories where raw_path like $3) as n`,
        [id, s1.id, `%${TAG}%`],
      );
      return r.rows[0];
    };
    const before = await versions();
    const first = await resume(id);
    expect(first.status).toBe(200);
    expect(first.body.categories.new[0]).toMatchObject({ sourceCategoryId: s1.id, fullyCovered: false });
    await insertMapping(s1.id, { year: y, month: 1 });
    const second = await resume(id);
    expect(second.body.categories.new[0]).toMatchObject({ sourceCategoryId: s1.id, fullyCovered: true });
    expect(await versions()).toEqual(before);
  });

  it("resume returns 409 (no recreation) when a payload category has no source", async () => {
    const c1 = cat("missing", [{ year: 2078, month: 1, amount: "1.00" }]);
    const id = await insertImport({ parsed: parsedOf([c1]) });
    const res = await resume(id);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Cancele esta prévia/);
    const rows = await db
      .select()
      .from(sourceCategoriesTable)
      .where(eq(sourceCategoriesTable.rawPath, c1.rawPath));
    expect(rows).toHaveLength(0);
  });
});

describe("confirm with derived new categories", () => {
  it("confirms a covered new category and it is no longer new afterwards", async () => {
    const y = 2077;
    const c1 = cat("confirm-covered", [{ year: y, month: 1, amount: "11.00" }]);
    const s1 = await insertSource(c1);
    await insertMapping(s1.id, { year: y, month: 1 });
    const id = await insertImport({ parsed: parsedOf([c1]) });
    const res = await confirm(id);
    expect(res.status).toBe(200);
    const again = await insertImport({ parsed: parsedOf([c1]) });
    const preview = await resume(again);
    expect(preview.body.categories.mapped.map((c: { sourceCategoryId: number }) => c.sourceCategoryId)).toEqual([s1.id]);
    expect(preview.body.categories.new).toHaveLength(0);
  });

  it("blocks a partially covered new category with 422 and writes no entries", async () => {
    const y = 2076;
    const c1 = cat("confirm-partial", [{ year: y, month: 1, amount: "1.00" }, { year: y, month: 2, amount: "1.00" }]);
    const s1 = await insertSource(c1);
    await insertMapping(s1.id, { year: y, month: 1 }, { year: y, month: 1 });
    const id = await insertImport({ parsed: parsedOf([c1]) });
    const res = await confirm(id);
    expect(res.status).toBe(422);
    expect(res.body.unmapped).toEqual([
      { sourceCategoryId: s1.id, rawName: c1.rawName, rawPath: c1.rawPath, sampleAmount: "1.00" },
    ]);
    const entries = await db.select().from(cashflowEntriesTable).where(eq(cashflowEntriesTable.importId, id));
    expect(entries).toHaveLength(0);
  });

  it("fails closed with 409 when a payload category lost its source", async () => {
    const c1 = cat("confirm-missing", [{ year: 2076, month: 3, amount: "1.00" }]);
    const id = await insertImport({ parsed: parsedOf([c1]) });
    const res = await confirm(id);
    expect(res.status).toBe(409);
    const [imp] = await db.select({ status: importsTable.status }).from(importsTable).where(eq(importsTable.id, id));
    expect(imp?.status).toBe("pending_confirmation");
    const entries = await db.select().from(cashflowEntriesTable).where(eq(cashflowEntriesTable.importId, id));
    expect(entries).toHaveLength(0);
  });
});

describe("cancel cleanup", () => {
  it("removes only this preview's unused sources and preserves every protected one", async () => {
    const y = 2075;
    const a = (n: string) => cat(n, [{ year: y, month: 1, amount: "1.00" }]);
    const candidate = a("candidate");
    const mappedNew = a("mapped-new");
    const futureMapped = a("future-mapped");
    const expiredMapped = a("expired-mapped");
    const historical = a("historical");
    const anomalous = a("anomalous");
    const shared = a("shared");
    const unrelatedOrphan = a("unrelated-orphan");

    const sCand = await insertSource(candidate);
    const sMapped = await insertSource(mappedNew);
    await insertMapping(sMapped.id, { year: y, month: 1 });
    const sFuture = await insertSource(futureMapped);
    await insertMapping(sFuture.id, { year: 2099, month: 1 });
    const sExpired = await insertSource(expiredMapped);
    await insertMapping(sExpired.id, { year: 2000, month: 1 }, { year: 2000, month: 2 });
    const sHist = await insertSource(historical);
    await insertEntry(sHist.id, y - 1, 1, { isCurrent: false });
    const sAnom = await insertSource(anomalous);
    await insertEntry(sAnom.id, y - 1, 1, { importStatus: "failed" });
    const sShared = await insertSource(shared);
    const sOrphan = await insertSource(unrelatedOrphan);

    await insertImport({ parsed: parsedOf([shared]) }); // another pending preview
    const id = await insertImport({
      parsed: parsedOf([candidate, mappedNew, futureMapped, expiredMapped, historical, anomalous, shared]),
      // Stale classification must be ignored.
      classification: { knownByKey: [["x", { id: sOrphan.id }]], newCategories: [] },
    });

    const res = await cancel(id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ importId: id, status: "cancelled", removedSourceCategoriesCount: 1 });
    expect(await sourceExists(sCand.id)).toBe(false);
    for (const s of [sMapped, sFuture, sExpired, sHist, sAnom, sShared, sOrphan]) {
      expect(await sourceExists(s.id)).toBe(true);
    }
    expect(await mappingCount(sMapped.id)).toBe(1);
    expect(await mappingCount(sFuture.id)).toBe(1);
    expect(await mappingCount(sExpired.id)).toBe(1);
  });

  it("a shared source survives the first cancel and is removed by the last", async () => {
    const c1 = cat("shared-last", [{ year: 2075, month: 2, amount: "1.00" }]);
    const s1 = await insertSource(c1);
    const p1 = await insertImport({ parsed: parsedOf([c1]) });
    const p2 = await insertImport({ parsed: parsedOf([c1]) });
    expect((await cancel(p1)).body.removedSourceCategoriesCount).toBe(0);
    expect(await sourceExists(s1.id)).toBe(true);
    expect((await cancel(p2)).body.removedSourceCategoriesCount).toBe(1);
    expect(await sourceExists(s1.id)).toBe(false);
  });

  it.each([
    ["categories not an array", { parsed: { categories: "x" } }],
    ["element without normalizedName", { parsed: { categories: [{ rawPath: "p" }] } }],
    ["element not an object", { parsed: { categories: [1] } }],
    ["no parsed at all", { classification: {} }],
  ])("removes nothing when another pending payload is unreadable (%s)", async (_label, payload) => {
    const c1 = cat("unreadable-other", [{ year: 2075, month: 3, amount: "1.00" }]);
    const s1 = await insertSource(c1);
    const bad = await insertImport(payload);
    const id = await insertImport({ parsed: parsedOf([c1]) });
    const res = await cancel(id);
    expect(res.status).toBe(200);
    expect(res.body.removedSourceCategoriesCount).toBe(0);
    expect(await sourceExists(s1.id)).toBe(true);
    await db.update(importsTable).set({ status: "cancelled" }).where(eq(importsTable.id, bad));
  });

  it("cancels but removes nothing when this payload is unreadable", async () => {
    const c1 = cat("unreadable-self", [{ year: 2075, month: 4, amount: "1.00" }]);
    const s1 = await insertSource(c1);
    const id = await insertImport({
      parsed: { categories: [{ rawPath: c1.rawPath, normalizedName: c1.normalizedName }, { rawPath: 5 }] },
    });
    const res = await cancel(id);
    expect(res.status).toBe(200);
    expect(res.body.removedSourceCategoriesCount).toBe(0);
    expect(await sourceExists(s1.id)).toBe(true);
  });

  it("does not delete anything for a non-pending import (409)", async () => {
    const c1 = cat("non-pending", [{ year: 2075, month: 5, amount: "1.00" }]);
    const s1 = await insertSource(c1);
    const id = await insertImport({ parsed: parsedOf([c1]) }, "cancelled");
    const res = await cancel(id);
    expect(res.status).toBe(409);
    expect(await sourceExists(s1.id)).toBe(true);
  });
});

describe("mapping FK RESTRICT and bulk 409", () => {
  it("deleting a source with a mapping is rejected by the database", async () => {
    const c1 = cat("restrict", [{ year: 2074, month: 1, amount: "1.00" }]);
    const s1 = await insertSource(c1);
    await insertMapping(s1.id, { year: 2074, month: 1 });
    await expect(pool.query("delete from source_categories where id = $1", [s1.id])).rejects.toMatchObject({
      code: "23503",
      constraint: "category_mappings_source_category_id_source_categories_id_fk",
    });
  });

  it("returns 409 and saves nothing from the batch when a source is missing", async () => {
    const c1 = cat("bulk-ok", [{ year: 2074, month: 1, amount: "1.00" }]);
    const s1 = await insertSource(c1);
    const res = await bulk([
      { sourceCategoryId: s1.id, managerialCategoryId: revenueId, validFromYear: 2074, validFromMonth: 1 },
      { sourceCategoryId: 2147483000, managerialCategoryId: revenueId, validFromYear: 2074, validFromMonth: 1 },
    ]);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/não existe mais/);
    expect(await mappingCount(s1.id)).toBe(0);
  });

  it("does not translate other FK violations into the missing-source 409", async () => {
    const c1 = cat("bulk-other-fk", [{ year: 2074, month: 1, amount: "1.00" }]);
    const s1 = await insertSource(c1);
    const res = await bulk([
      { sourceCategoryId: s1.id, managerialCategoryId: 2147483000, validFromYear: 2074, validFromMonth: 1 },
    ]);
    expect(res.status).not.toBe(409);
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(await mappingCount(s1.id)).toBe(0);
  });
});

describe("atomic upload", () => {
  it("registers sources, returns new categories with ids, and cancel removes them", async () => {
    const leaves = [`${TAG} Up A`, `${TAG} Up B`];
    const res = await upload(csvOf(2073, leaves));
    expect(res.status).toBe(200);
    expect(res.body.categories.new).toHaveLength(2);
    for (const c of res.body.categories.new) {
      expect(typeof c.sourceCategoryId).toBe("number");
      expect(c.fullyCovered).toBe(false);
    }
    const cancelled = await cancel(res.body.importId);
    expect(cancelled.body.removedSourceCategoriesCount).toBe(2);
    for (const leaf of leaves) expect(await leafSource(leaf)).toHaveLength(0);
  });

  it("rolls back source registration when the import row cannot be written", async () => {
    const leaves = [`${TAG} Rollback A`];
    await pool.query(`
      create or replace function scl_fail_import_write() returns trigger language plpgsql as $$
      begin
        if new.original_filename like '${TAG}-fail%' then
          raise exception 'scl injected failure';
        end if;
        return new;
      end $$;
      drop trigger if exists scl_fail_import_write on imports;
      create trigger scl_fail_import_write before insert or update on imports
        for each row execute function scl_fail_import_write();
    `);
    try {
      const res = await upload(csvOf(2073, leaves, `Receitas ${TAG} RB`), `${TAG}-fail-insert.csv`);
      expect(res.status).toBeGreaterThanOrEqual(500);
      expect(await leafSource(leaves[0]!, `Receitas ${TAG} RB`)).toHaveLength(0);

      // Reuse path: a pending preview for the same hash exists; a failing
      // UPDATE must not leave touched lastSeenAt nor a modified import row.
      const buffer = csvOf(2073, [`${TAG} Reuse A`], `Receitas ${TAG} RU`);
      const ok = await upload(buffer, `${TAG}-ok.csv`);
      expect(ok.status).toBe(200);
      const [src] = await leafSource(`${TAG} Reuse A`, `Receitas ${TAG} RU`);
      const [impBefore] = await db.select().from(importsTable).where(eq(importsTable.id, ok.body.importId));
      const failed = await upload(buffer, `${TAG}-fail-update.csv`);
      expect(failed.status).toBeGreaterThanOrEqual(500);
      const [srcAfter] = await leafSource(`${TAG} Reuse A`, `Receitas ${TAG} RU`);
      const [impAfter] = await db.select().from(importsTable).where(eq(importsTable.id, ok.body.importId));
      expect(srcAfter!.lastSeenAt.getTime()).toBe(src!.lastSeenAt.getTime());
      expect(impAfter!.importedAt.getTime()).toBe(impBefore!.importedAt.getTime());
      expect(impAfter!.originalFilename).toBe(`${TAG}-ok.csv`);
    } finally {
      await pool.query(`drop trigger if exists scl_fail_import_write on imports`);
      await pool.query(`drop function if exists scl_fail_import_write()`);
    }
  });
});

describe("concurrency (barriers on a dedicated connection)", () => {
  it("mapping saved while cancel waits for locks keeps the source", async () => {
    const c1 = cat("race-map-first", [{ year: 2072, month: 1, amount: "1.00" }]);
    const s1 = await insertSource(c1);
    const id = await insertImport({ parsed: parsedOf([c1]) });
    const hold = await holdLock("lock table cashflow_entries in share row exclusive mode");
    const cancelling = start(cancel(id));
    await waitForLockWaiters(1);
    const mapped = await bulk([
      { sourceCategoryId: s1.id, managerialCategoryId: revenueId, validFromYear: 2072, validFromMonth: 1 },
    ]);
    expect(mapped.status).toBe(200);
    await hold.release();
    const cancelled = await cancelling;
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.removedSourceCategoriesCount).toBe(0);
    expect(await sourceExists(s1.id)).toBe(true);
    expect(await mappingCount(s1.id)).toBe(1);
  });

  it("mapping blocked behind a winning cancel gets 409 (FK race), never a raw error", async () => {
    const c1 = cat("race-cancel-first", [{ year: 2072, month: 2, amount: "1.00" }]);
    const s1 = await insertSource(c1);
    const id = await insertImport({ parsed: parsedOf([c1]) });
    const hold = await holdLock("lock table source_categories in share row exclusive mode");
    const cancelling = start(cancel(id)); // holds entries+mappings, waits on sources
    await waitForLockWaiters(1);
    const mapping = start(
      bulk([{ sourceCategoryId: s1.id, managerialCategoryId: revenueId, validFromYear: 2072, validFromMonth: 2 }]),
    ); // pre-check passes, INSERT waits on category_mappings
    await waitForLockWaiters(2);
    await hold.release();
    const [cancelled, mapped] = await Promise.all([cancelling, mapping]);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.removedSourceCategoriesCount).toBe(1);
    expect(mapped.status).toBe(409);
    expect(await sourceExists(s1.id)).toBe(false);
    expect(await mappingCount(s1.id)).toBe(0);
  });

  it("two concurrent cancels sharing a source remove it exactly once", async () => {
    const c1 = cat("race-two-cancels", [{ year: 2072, month: 3, amount: "1.00" }]);
    const s1 = await insertSource(c1);
    const p1 = await insertImport({ parsed: parsedOf([c1]) });
    const p2 = await insertImport({ parsed: parsedOf([c1]) });
    const hold = await holdLock("lock table cashflow_entries in share row exclusive mode");
    const r1 = start(cancel(p1));
    const r2 = start(cancel(p2));
    await waitForLockWaiters(2);
    await hold.release();
    const [a, b] = await Promise.all([r1, r2]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.body.removedSourceCategoriesCount + b.body.removedSourceCategoriesCount).toBe(1);
    expect(await sourceExists(s1.id)).toBe(false);
  });

  it("upload racing a cancel never leaves the new preview without its source", async () => {
    const leaf = `${TAG} Race Up`;
    const root = `Receitas ${TAG} RUP`;
    const first = await upload(csvOf(2071, [leaf], root), `${TAG}-race-1.csv`);
    expect(first.status).toBe(200);
    const hold = await holdLock("lock table cashflow_entries in share row exclusive mode");
    const cancelling = start(cancel(first.body.importId));
    const uploading = start(upload(csvOf(2071, [leaf, `${TAG} Race Up 2`], root), `${TAG}-race-2.csv`));
    await waitForLockWaiters(2);
    await hold.release();
    const [cancelled, uploaded] = await Promise.all([cancelling, uploading]);
    expect(cancelled.status).toBe(200);
    expect(uploaded.status).toBe(200);
    expect(await leafSource(leaf, root)).toHaveLength(1);
    const resumed = await resume(uploaded.body.importId);
    expect(resumed.status).toBe(200);
  });

  it("cancel and period validation waiting on the same lock both finish without deadlock", async () => {
    const c1 = cat("race-closing", [{ year: 2071, month: 5, amount: "1.00" }]);
    await insertSource(c1);
    const id = await insertImport({ parsed: parsedOf([c1]) });
    const hold = await holdLock("lock table cashflow_entries in share row exclusive mode");
    const cancelling = start(cancel(id));
    const validating = start(
      request(app).post("/api/closing/2071/6/validate").set("Cookie", adminCookie),
    );
    await waitForLockWaiters(2);
    await hold.release();
    const [cancelled, validated] = await Promise.all([cancelling, validating]);
    expect(cancelled.status).toBe(200);
    expect(validated.status).toBeLessThan(500);
  });
});
