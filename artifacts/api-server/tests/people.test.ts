import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import app from "../src/app";
import { db, peopleEntitiesTable } from "@workspace/db";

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
  const sid = arr.find((c) => c?.startsWith("demo.sid="))!.split(";")[0]!;
  return sid;
}

describe("People entities — CRUD and access control", () => {
  let adminCookie = "";
  let viewerCookie = "";
  const createdIds: number[] = [];

  beforeAll(async () => {
    adminCookie = await login("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
    viewerCookie = await login("demo-socio@atlas-exemplo.com.br", VIEWER_PASSWORD);
  });

  afterAll(async () => {
    if (createdIds.length) {
      await db.delete(peopleEntitiesTable).where(inArray(peopleEntitiesTable.id, createdIds));
    }
  });

  it("GET /people-entities — viewer can list people", async () => {
    const res = await request(app)
      .get("/api/people-entities")
      .set("Cookie", viewerCookie);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    // Seed should have inserted our 9 people
    expect(res.body.length).toBeGreaterThanOrEqual(9);
    const names = res.body.map((p: any) => p.name);
    expect(names).toContain("Otávio");
    expect(names).toContain("Rafael");
    expect(names).toContain("Marina");
  });

  it("GET /people-entities — returns 401 without auth", async () => {
    const res = await request(app).get("/api/people-entities");
    expect(res.status).toBe(401);
  });

  it("POST /people-entities — admin can create a person", async () => {
    const res = await request(app)
      .post("/api/people-entities")
      .set("Cookie", adminCookie)
      .send({
        name: "Teste Pessoa",
        type: "employee",
        activeFromYear: 2025,
        activeFromMonth: 3,
        notes: "Test note",
      });
    expect(res.status).toBe(201);
    expect(res.body.name).toBe("Teste Pessoa");
    expect(res.body.type).toBe("employee");
    expect(res.body.activeFromYear).toBe(2025);
    expect(res.body.activeFromMonth).toBe(3);
    expect(res.body.notes).toBe("Test note");
    expect(typeof res.body.id).toBe("number");
    createdIds.push(res.body.id);
  });

  it("POST /people-entities — viewer cannot create a person", async () => {
    const res = await request(app)
      .post("/api/people-entities")
      .set("Cookie", viewerCookie)
      .send({
        name: "Should Not Be Created",
        type: "employee",
        activeFromYear: 2025,
        activeFromMonth: 1,
      });
    expect(res.status).toBe(403);
  });

  it("POST /people-entities — validates required fields", async () => {
    const res = await request(app)
      .post("/api/people-entities")
      .set("Cookie", adminCookie)
      .send({ type: "employee" }); // missing name, activeFromYear, activeFromMonth
    expect(res.status).toBe(400);
  });

  it("POST /people-entities — creates partner type", async () => {
    const res = await request(app)
      .post("/api/people-entities")
      .set("Cookie", adminCookie)
      .send({
        name: "Sócio Teste",
        type: "partner",
        activeFromYear: 2025,
        activeFromMonth: 1,
      });
    expect(res.status).toBe(201);
    expect(res.body.type).toBe("partner");
    createdIds.push(res.body.id);
  });

  it("GET /people-entities/:id — returns a person", async () => {
    if (createdIds.length === 0) return;
    const id = createdIds[0]!;
    const res = await request(app)
      .get(`/api/people-entities/${id}`)
      .set("Cookie", viewerCookie);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(id);
    expect(res.body.name).toBe("Teste Pessoa");
  });

  it("GET /people-entities/:id — returns 404 for missing id", async () => {
    const res = await request(app)
      .get("/api/people-entities/999999999")
      .set("Cookie", adminCookie);
    expect(res.status).toBe(404);
  });

  it("PATCH /people-entities/:id — admin can update name", async () => {
    if (createdIds.length === 0) return;
    const id = createdIds[0]!;
    const res = await request(app)
      .patch(`/api/people-entities/${id}`)
      .set("Cookie", adminCookie)
      .send({ name: "Teste Pessoa Atualizada", activeToYear: 2026, activeToMonth: 12 });
    expect(res.status).toBe(200);
    expect(res.body.name).toBe("Teste Pessoa Atualizada");
    expect(res.body.activeToYear).toBe(2026);
    expect(res.body.activeToMonth).toBe(12);
  });

  it("PATCH /people-entities/:id — viewer cannot update", async () => {
    if (createdIds.length === 0) return;
    const id = createdIds[0]!;
    const res = await request(app)
      .patch(`/api/people-entities/${id}`)
      .set("Cookie", viewerCookie)
      .send({ name: "Should Not Change" });
    expect(res.status).toBe(403);
  });

  it("PATCH /people-entities/:id — returns 404 for missing id", async () => {
    const res = await request(app)
      .patch("/api/people-entities/999999999")
      .set("Cookie", adminCookie)
      .send({ name: "Ghost" });
    expect(res.status).toBe(404);
  });

  it("Rafael is type partner in seed", async () => {
    const res = await request(app)
      .get("/api/people-entities")
      .set("Cookie", adminCookie);
    // Two "Rafael" records can coexist (partner from seed + employee from transactions).
    // Assert that at least one partner-typed Rafael exists.
    const rafaelPartner = res.body.find(
      (p: any) => p.name === "Rafael" && p.type === "partner",
    );
    expect(rafaelPartner).toBeDefined();
  });

  it("Marina is type partner in seed", async () => {
    const res = await request(app)
      .get("/api/people-entities")
      .set("Cookie", adminCookie);
    const Marina = res.body.find((p: any) => p.name === "Marina");
    expect(Marina).toBeDefined();
    expect(Marina.type).toBe("partner");
  });

  it("All seed employees are activeFromYear=2025 activeFromMonth=1", async () => {
    const res = await request(app)
      .get("/api/people-entities")
      .set("Cookie", adminCookie);
    const seeded = res.body.filter((p: any) =>
      ["Helena", "Otávio", "Bianca", "Thiago", "Camila", "Samuel", "Elisa"].includes(p.name)
    );
    for (const p of seeded) {
      expect(p.activeFromYear).toBe(2025);
      expect(p.activeFromMonth).toBe(1);
      expect(p.type).toBe("employee");
    }
  });
});
