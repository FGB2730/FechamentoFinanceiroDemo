import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, categoryMappingsTable, managerialCategoriesTable, sourceCategoriesTable } from "@workspace/db";
import app from "../src/app";

const sources: number[] = [];
let categoryId = 0;
let cookie = "";
const prefix = `ux-next-${Date.now()}`;
const year = new Date().getFullYear();

beforeAll(async () => {
  const login = await request(app).post("/api/auth/login").send({
    email: "demo-admin@atlas-exemplo.com.br", password: process.env.ADMIN_PASSWORD ?? "",
  });
  expect(login.status).toBe(200);
  cookie = (login.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("demo.sid="))!.split(";")[0]!;
  const [category] = await db.insert(managerialCategoriesTable).values({
    code: prefix, namePt: "UX Próxima vigência", kind: "expense",
  }).returning();
  categoryId = category!.id;
  for (const name of ["future", "current", "none", "expired"]) {
    const [source] = await db.insert(sourceCategoriesTable).values({
      rawName: `${prefix}-${name}`, rawPath: `${prefix}-${name}`, normalizedName: `${prefix}-${name}`,
    }).returning();
    sources.push(source!.id);
  }
  for (const sourceCategoryId of sources.slice(0, 2)) {
    // Insert the later future interval first: response must choose the earliest.
    for (const validFromYear of [year + 2, year + 1]) {
      await db.insert(categoryMappingsTable).values({
        sourceCategoryId, managerialCategoryId: categoryId, validFromYear, validFromMonth: 3,
      });
    }
  }
  await db.insert(categoryMappingsTable).values([
    { sourceCategoryId: sources[1]!, managerialCategoryId: categoryId, validFromYear: year - 1, validFromMonth: 1 },
    { sourceCategoryId: sources[3]!, managerialCategoryId: categoryId, validFromYear: year - 2, validFromMonth: 1, validToYear: year - 1, validToMonth: 12 },
  ]);
});

afterAll(async () => {
  if (sources.length) {
    await db.delete(categoryMappingsTable).where(inArray(categoryMappingsTable.sourceCategoryId, sources));
    await db.delete(sourceCategoriesTable).where(inArray(sourceCategoriesTable.id, sources));
  }
  if (categoryId) await db.delete(managerialCategoriesTable).where(eq(managerialCategoriesTable.id, categoryId));
});

describe("GET /mappings next validity is display-only", () => {
  it("returns the earliest future mapping only when no current mapping exists", async () => {
    const response = await request(app).get("/api/mappings").query({ search: prefix }).set("Cookie", cookie);
    expect(response.status).toBe(200);
    const future = response.body.find((row: { sourceCategoryId: number }) => row.sourceCategoryId === sources[0]);
    expect(future.currentMapping).toBeNull();
    expect(future.nextMapping).toEqual({
      managerialCategoryCode: prefix, managerialCategoryName: "UX Próxima vigência",
      validFromYear: year + 1, validFromMonth: 3,
    });
    const current = response.body.find((row: { sourceCategoryId: number }) => row.sourceCategoryId === sources[1]);
    expect(current.currentMapping).toMatchObject({ managerialCategoryId: categoryId, validFromYear: year - 1, validFromMonth: 1 });
    expect(current.nextMapping).toBeNull();
    for (const id of sources.slice(2)) {
      const row = response.body.find((item: { sourceCategoryId: number }) => item.sourceCategoryId === id);
      expect(row.currentMapping).toBeNull();
      expect(row.nextMapping).toBeNull();
    }
  });

  it("keeps the current-mapping status filters and excludes new unmapped sources", async () => {
    const mapped = await request(app).get("/api/mappings").query({ search: prefix, status: "mapped" }).set("Cookie", cookie);
    expect(mapped.status).toBe(200);
    expect(mapped.body.map((row: { sourceCategoryId: number }) => row.sourceCategoryId)).toEqual([sources[1]]);
    const unmapped = await request(app).get("/api/mappings").query({ search: prefix, status: "unmapped" }).set("Cookie", cookie);
    expect(unmapped.status).toBe(200);
    expect(unmapped.body).toEqual([]);
  });
});
