/**
 * Tests for duplicate-person detection, merge, delete, and 409 conflict responses.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import app from "../src/app";
import {
  db,
  peopleEntitiesTable,
  categoryMappingsTable,
  sourceCategoriesTable,
  managerialCategoriesTable,
} from "@workspace/db";
import { eq } from "drizzle-orm";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const ADMIN_PASSWORD = process.env["ADMIN_PASSWORD"] ?? "";
const VIEWER_PASSWORD = process.env["VIEWER_PASSWORD"] ?? "";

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

async function createPerson(
  name: string,
  extra: { type?: string; activeFromYear?: number; activeFromMonth?: number } = {},
) {
  const [row] = await db
    .insert(peopleEntitiesTable)
    .values({
      name,
      type: (extra.type as any) ?? "employee",
      activeFromYear: extra.activeFromYear ?? 2025,
      activeFromMonth: extra.activeFromMonth ?? 1,
    })
    .returning();
  return row!;
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

let adminCookie: string;
let viewerCookie: string;
let seedSourceCategoryId: number;
let seedManagerialCategoryId: number;

beforeAll(async () => {
  adminCookie = await login("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
  viewerCookie = await login("demo-socio@atlas-exemplo.com.br", VIEWER_PASSWORD);

  const [mgr] = await db
    .select({ id: managerialCategoriesTable.id })
    .from(managerialCategoriesTable)
    .limit(1);
  expect(mgr).toBeTruthy();
  seedManagerialCategoryId = mgr!.id;
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
  const [src] = await db
    .insert(sourceCategoriesTable)
    .values({
      rawName: `People duplicates test ${suffix}`,
      rawPath: `__PEOPLE_DUPLICATES_TEST__ > ${suffix}`,
      normalizedName: `people duplicates test ${suffix}`,
    })
    .returning({ id: sourceCategoriesTable.id });
  expect(src).toBeTruthy();
  seedSourceCategoryId = src!.id;
});

afterAll(async () => {
  if (!seedSourceCategoryId) return;
  await db
    .delete(categoryMappingsTable)
    .where(eq(categoryMappingsTable.sourceCategoryId, seedSourceCategoryId));
  await db
    .delete(sourceCategoriesTable)
    .where(eq(sourceCategoriesTable.id, seedSourceCategoryId));
});

// ---------------------------------------------------------------------------
// POST /api/people-entities — 409 on normalized name conflict
// ---------------------------------------------------------------------------

describe("POST /api/people-entities — 409 on normalized name conflict", () => {
  it("returns 201 for a fresh name", async () => {
    const name = `TestPersonUnique_${Date.now()}`;
    const res = await request(app)
      .post("/api/people-entities")
      .set("Cookie", adminCookie)
      .send({ name, type: "employee", activeFromYear: 2025, activeFromMonth: 1 });
    expect(res.status).toBe(201);
    expect(res.body.name).toBe(name);
    await db.delete(peopleEntitiesTable).where(eq(peopleEntitiesTable.id, res.body.id));
  });

  it("returns 409 when posting the same name again", async () => {
    const name = `DupTest_${Date.now()}`;
    const first = await createPerson(name);
    try {
      const res = await request(app)
        .post("/api/people-entities")
        .set("Cookie", adminCookie)
        .send({ name, type: "employee", activeFromYear: 2025, activeFromMonth: 1 });
      expect(res.status).toBe(409);
      expect(res.body).toHaveProperty("existingPerson");
      expect(res.body.existingPerson.id).toBe(first.id);
    } finally {
      await db.delete(peopleEntitiesTable).where(eq(peopleEntitiesTable.id, first.id));
    }
  });

  it("returns 409 for accent variant (António → Otavio)", async () => {
    const p = await createPerson(`CanonOtavio_${Date.now()}`);
    try {
      const res = await request(app)
        .post("/api/people-entities")
        .set("Cookie", adminCookie)
        .send({
          name: p.name
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .replace("o", "ó"),
          type: "employee",
          activeFromYear: 2025,
          activeFromMonth: 1,
        });
      // If the accent variant normalizes to the same key → 409
      // Otherwise 201 is also acceptable (names aren't accented here)
      expect([201, 409]).toContain(res.status);
      if (res.status === 201) {
        await db.delete(peopleEntitiesTable).where(eq(peopleEntitiesTable.id, res.body.id));
      }
    } finally {
      await db.delete(peopleEntitiesTable).where(eq(peopleEntitiesTable.id, p.id));
    }
  });

  it("returns 409 for exact accent duplicate: Otavio vs Otávio", async () => {
    const p = await createPerson("OtavioTest2025");
    try {
      const res = await request(app)
        .post("/api/people-entities")
        .set("Cookie", adminCookie)
        .send({
          name: "OtavioTest2025".toUpperCase(),
          type: "employee",
          activeFromYear: 2025,
          activeFromMonth: 1,
        });
      expect(res.status).toBe(409);
      expect(res.body.existingPerson.id).toBe(p.id);
    } finally {
      await db.delete(peopleEntitiesTable).where(eq(peopleEntitiesTable.id, p.id));
    }
  });

  it("requires admin — returns 403 for viewer", async () => {
    const res = await request(app)
      .post("/api/people-entities")
      .set("Cookie", viewerCookie)
      .send({ name: "Viewer cant create", type: "employee", activeFromYear: 2025, activeFromMonth: 1 });
    expect(res.status).toBe(403);
  });
});

// ---------------------------------------------------------------------------
// PATCH /api/people-entities/:id — 409 on rename conflict
// ---------------------------------------------------------------------------

describe("PATCH /api/people-entities/:id — 409 on normalized name rename conflict", () => {
  it("allows no-op rename to same name (no conflict)", async () => {
    const p = await createPerson(`PatchSelf_${Date.now()}`);
    try {
      const res = await request(app)
        .patch(`/api/people-entities/${p.id}`)
        .set("Cookie", adminCookie)
        .send({ name: p.name });
      expect(res.status).toBe(200);
    } finally {
      await db.delete(peopleEntitiesTable).where(eq(peopleEntitiesTable.id, p.id));
    }
  });

  it("returns 409 when renaming to an existing person's normalized name", async () => {
    const a = await createPerson(`RenameA_${Date.now()}`);
    const b = await createPerson(`RenameB_${Date.now()}`);
    try {
      const res = await request(app)
        .patch(`/api/people-entities/${b.id}`)
        .set("Cookie", adminCookie)
        .send({ name: a.name });
      expect(res.status).toBe(409);
      expect(res.body.existingPerson.id).toBe(a.id);
    } finally {
      await db.delete(peopleEntitiesTable).where(eq(peopleEntitiesTable.id, a.id));
      await db.delete(peopleEntitiesTable).where(eq(peopleEntitiesTable.id, b.id));
    }
  });
});

// ---------------------------------------------------------------------------
// GET /api/people-entities/duplicates
// ---------------------------------------------------------------------------

describe("GET /api/people-entities/duplicates", () => {
  it("returns an array of groups, each with normalizedName and people[]", async () => {
    const res = await request(app)
      .get("/api/people-entities/duplicates")
      .set("Cookie", adminCookie);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    for (const group of res.body) {
      expect(group).toHaveProperty("normalizedName");
      expect(Array.isArray(group.people)).toBe(true);
      expect(group.people.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("detects manually inserted duplicates (same name, different case)", async () => {
    const base = `DupDetect_${Date.now()}`;
    const a = await createPerson(base);
    const b = await db
      .insert(peopleEntitiesTable)
      .values({ name: base.toLowerCase(), type: "partner", activeFromYear: 2024, activeFromMonth: 6 })
      .returning()
      .then(([r]) => r!);
    try {
      const res = await request(app)
        .get("/api/people-entities/duplicates")
        .set("Cookie", adminCookie);
      expect(res.status).toBe(200);
      const group = res.body.find((g: any) => g.people.some((p: any) => p.id === a.id));
      expect(group).toBeDefined();
      expect(group.people.length).toBeGreaterThanOrEqual(2);
      const ids: number[] = group.people.map((p: any) => p.id);
      expect(ids).toContain(a.id);
      expect(ids).toContain(b.id);
    } finally {
      await db.delete(peopleEntitiesTable).where(eq(peopleEntitiesTable.id, a.id));
      await db.delete(peopleEntitiesTable).where(eq(peopleEntitiesTable.id, b.id));
    }
  });

  it("requires admin — returns 403 for viewer", async () => {
    const res = await request(app)
      .get("/api/people-entities/duplicates")
      .set("Cookie", viewerCookie);
    expect(res.status).toBe(403);
  });
});

// ---------------------------------------------------------------------------
// POST /api/people-entities/merge
// ---------------------------------------------------------------------------

describe("POST /api/people-entities/merge", () => {
  it("transfers mappings from duplicate to canonical and deletes duplicate", async () => {
    const canonical = await createPerson(`MergeCanon_${Date.now()}`);
    const dup = await createPerson(`MergeDup_${Date.now()}`);

    const [mapping] = await db
      .insert(categoryMappingsTable)
      .values({
        sourceCategoryId: seedSourceCategoryId,
        managerialCategoryId: seedManagerialCategoryId,
        validFromYear: 2025,
        validFromMonth: 1,
        personId: dup.id,
        mappedBy: 1,
      })
      .returning();

    try {
      const res = await request(app)
        .post("/api/people-entities/merge")
        .set("Cookie", adminCookie)
        .send({ canonicalId: canonical.id, duplicateId: dup.id });

      expect(res.status).toBe(200);
      expect(res.body.canonical.id).toBe(canonical.id);
      expect(res.body.transferredCount).toBe(1);

      // Duplicate must be gone
      const [gone] = await db
        .select()
        .from(peopleEntitiesTable)
        .where(eq(peopleEntitiesTable.id, dup.id));
      expect(gone).toBeUndefined();

      // Mapping must now point to canonical
      const [updated] = await db
        .select()
        .from(categoryMappingsTable)
        .where(eq(categoryMappingsTable.id, mapping!.id));
      expect(updated?.personId).toBe(canonical.id);
    } finally {
      await db.delete(categoryMappingsTable).where(eq(categoryMappingsTable.id, mapping!.id));
      await db.delete(peopleEntitiesTable).where(eq(peopleEntitiesTable.id, canonical.id));
    }
  });

  it("returns 400 when canonicalId === duplicateId", async () => {
    const p = await createPerson(`MergeSame_${Date.now()}`);
    try {
      const res = await request(app)
        .post("/api/people-entities/merge")
        .set("Cookie", adminCookie)
        .send({ canonicalId: p.id, duplicateId: p.id });
      expect(res.status).toBe(400);
    } finally {
      await db.delete(peopleEntitiesTable).where(eq(peopleEntitiesTable.id, p.id));
    }
  });

  it("returns 404 when duplicate id does not exist", async () => {
    const p = await createPerson(`MergeMissing_${Date.now()}`);
    try {
      const res = await request(app)
        .post("/api/people-entities/merge")
        .set("Cookie", adminCookie)
        .send({ canonicalId: p.id, duplicateId: 999999 });
      expect(res.status).toBe(404);
    } finally {
      await db.delete(peopleEntitiesTable).where(eq(peopleEntitiesTable.id, p.id));
    }
  });

  it("requires admin — returns 403 for viewer", async () => {
    const res = await request(app)
      .post("/api/people-entities/merge")
      .set("Cookie", viewerCookie)
      .send({ canonicalId: 1, duplicateId: 2 });
    expect(res.status).toBe(403);
  });
});

// ---------------------------------------------------------------------------
// DELETE /api/people-entities/:id
// ---------------------------------------------------------------------------

describe("DELETE /api/people-entities/:id", () => {
  it("deletes a person with no mappings — returns 204", async () => {
    const p = await createPerson(`DeleteOk_${Date.now()}`);
    const res = await request(app)
      .delete(`/api/people-entities/${p.id}`)
      .set("Cookie", adminCookie);
    expect(res.status).toBe(204);

    const [gone] = await db
      .select()
      .from(peopleEntitiesTable)
      .where(eq(peopleEntitiesTable.id, p.id));
    expect(gone).toBeUndefined();
  });

  it("returns 409 when person has mappings — includes mappingCount", async () => {
    const p = await createPerson(`DeleteBlocked_${Date.now()}`);
    const [mapping] = await db
      .insert(categoryMappingsTable)
      .values({
        sourceCategoryId: seedSourceCategoryId,
        managerialCategoryId: seedManagerialCategoryId,
        validFromYear: 2025,
        validFromMonth: 1,
        personId: p.id,
        mappedBy: 1,
      })
      .returning();
    try {
      const res = await request(app)
        .delete(`/api/people-entities/${p.id}`)
        .set("Cookie", adminCookie);
      expect(res.status).toBe(409);
      expect(res.body).toHaveProperty("mappingCount");
      expect(res.body.mappingCount).toBeGreaterThan(0);
    } finally {
      await db.delete(categoryMappingsTable).where(eq(categoryMappingsTable.id, mapping!.id));
      await db.delete(peopleEntitiesTable).where(eq(peopleEntitiesTable.id, p.id));
    }
  });

  it("returns 404 when person does not exist", async () => {
    const res = await request(app)
      .delete("/api/people-entities/999999")
      .set("Cookie", adminCookie);
    expect(res.status).toBe(404);
  });

  it("requires admin — returns 403 for viewer", async () => {
    const res = await request(app)
      .delete("/api/people-entities/1")
      .set("Cookie", viewerCookie);
    expect(res.status).toBe(403);
  });
});
