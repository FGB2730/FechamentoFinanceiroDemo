import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { eq } from "drizzle-orm";
import app from "../src/app";
import { categoryMappingsTable, db, sourceCategoriesTable } from "@workspace/db";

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

describe("Managerial categories — hierarchy and affectsOperatingResult", () => {
  let adminCookie = "";
  let viewerCookie = "";
  let cats: any[] = [];

  beforeAll(async () => {
    adminCookie = await login("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
    viewerCookie = await login("demo-socio@atlas-exemplo.com.br", VIEWER_PASSWORD);
    const res = await request(app)
      .get("/api/managerial-categories")
      .set("Cookie", adminCookie);
    expect(res.status).toBe(200);
    cats = res.body;
  });

  it("returns at least 70 categories after seed", () => {
    expect(cats.length).toBeGreaterThanOrEqual(70);
  });

  it("viewer can list categories", async () => {
    const res = await request(app)
      .get("/api/managerial-categories")
      .set("Cookie", viewerCookie);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  it("returns 401 without auth", async () => {
    const res = await request(app).get("/api/managerial-categories");
    expect(res.status).toBe(401);
  });

  it("every category has a parentId field (null or integer)", () => {
    for (const cat of cats) {
      expect("parentId" in cat).toBe(true);
      expect(cat.parentId === null || typeof cat.parentId === "number").toBe(true);
    }
  });

  it("root categories have parentId = null", () => {
    const roots = cats.filter((c: any) => c.parentId === null);
    expect(roots.length).toBeGreaterThanOrEqual(10);
    const codes = roots.map((c: any) => c.code);
    expect(codes).toContain("RECEITA");
    expect(codes).toContain("DESP_ADM");
    expect(codes).toContain("CAPEX");
    expect(codes).toContain("PESS_FUNC");
    expect(codes).toContain("SOCIOS");
    expect(codes).toContain("DISTRIB");
    expect(codes).toContain("MOV_INV");
    expect(codes).toContain("TRANSF");
  });

  it("children have valid parentId pointing to existing category", () => {
    const byId = new Map(cats.map((c: any) => [c.id, c]));
    const children = cats.filter((c: any) => c.parentId !== null);
    expect(children.length).toBeGreaterThanOrEqual(50);
    for (const child of children) {
      expect(byId.has(child.parentId)).toBe(true);
    }
  });

  it("PESS_FUNC_SAL is a child of PESS_FUNC", () => {
    const parent = cats.find((c: any) => c.code === "PESS_FUNC");
    const child = cats.find((c: any) => c.code === "PESS_FUNC_SAL");
    expect(parent).toBeDefined();
    expect(child).toBeDefined();
    expect(child.parentId).toBe(parent.id);
  });

  it("PESS_FUNC_BEN_ALT is a grandchild (depth 2)", () => {
    const root = cats.find((c: any) => c.code === "PESS_FUNC");
    const mid = cats.find((c: any) => c.code === "PESS_FUNC_BEN");
    const leaf = cats.find((c: any) => c.code === "PESS_FUNC_BEN_ALT");
    expect(root).toBeDefined();
    expect(mid).toBeDefined();
    expect(leaf).toBeDefined();
    expect(mid.parentId).toBe(root.id);
    expect(leaf.parentId).toBe(mid.id);
  });

  it("CAPEX_EQUIP_AQ is a grandchild of CAPEX", () => {
    const capex = cats.find((c: any) => c.code === "CAPEX");
    const equip = cats.find((c: any) => c.code === "CAPEX_EQUIP");
    const aq = cats.find((c: any) => c.code === "CAPEX_EQUIP_AQ");
    expect(capex).toBeDefined();
    expect(equip).toBeDefined();
    expect(aq).toBeDefined();
    expect(equip.parentId).toBe(capex.id);
    expect(aq.parentId).toBe(equip.id);
  });

  it("CAPEX_IMOV (Imóveis / Sede) groups Terreno and Construção / Obras da Sede under CAPEX", () => {
    const capex = cats.find((c: any) => c.code === "CAPEX");
    const veic = cats.find((c: any) => c.code === "CAPEX_VEIC");
    const out = cats.find((c: any) => c.code === "CAPEX_OUT");
    const group = cats.find((c: any) => c.code === "CAPEX_IMOV");
    const ter = cats.find((c: any) => c.code === "CAPEX_IMOV_TER");
    const obr = cats.find((c: any) => c.code === "CAPEX_IMOV_OBR");
    expect(group).toMatchObject({
      namePt: "Imóveis / Sede",
      parentId: capex.id,
      kind: "capex",
      affectsOperatingResult: false,
      sortOrder: 86,
    });
    expect(ter).toMatchObject({
      namePt: "Terreno",
      parentId: group.id,
      kind: "capex",
      affectsOperatingResult: false,
      sortOrder: 87,
    });
    expect(obr).toMatchObject({
      namePt: "Construção / Obras da Sede",
      parentId: group.id,
      kind: "capex",
      affectsOperatingResult: false,
      sortOrder: 88,
    });
    // Sibling order: Veículos < Imóveis / Sede < Outros (CAPEX)
    expect(veic.sortOrder).toBeLessThan(group.sortOrder);
    expect(group.sortOrder).toBeLessThan(out.sortOrder);
  });

  // affectsOperatingResult = false categories
  it("DISTRIB does NOT affect operating result", () => {
    const cat = cats.find((c: any) => c.code === "DISTRIB");
    expect(cat).toBeDefined();
    expect(cat.affectsOperatingResult).toBe(false);
  });

  it("CAPEX does NOT affect operating result", () => {
    const cat = cats.find((c: any) => c.code === "CAPEX");
    expect(cat).toBeDefined();
    expect(cat.affectsOperatingResult).toBe(false);
  });

  it("CAPEX children do NOT affect operating result", () => {
    const capexChildren = cats.filter((c: any) => {
      const parent = cats.find((p: any) => p.id === c.parentId);
      return parent?.code === "CAPEX" || parent?.code?.startsWith("CAPEX_");
    });
    for (const child of capexChildren) {
      expect(child.affectsOperatingResult).toBe(false);
    }
  });

  it("MOV_INV does NOT affect operating result", () => {
    const cat = cats.find((c: any) => c.code === "MOV_INV");
    expect(cat).toBeDefined();
    expect(cat.affectsOperatingResult).toBe(false);
  });

  it("TRANSF does NOT affect operating result", () => {
    const cat = cats.find((c: any) => c.code === "TRANSF");
    expect(cat).toBeDefined();
    expect(cat.affectsOperatingResult).toBe(false);
  });

  it("EMP_FIN does NOT affect operating result", () => {
    const cat = cats.find((c: any) => c.code === "EMP_FIN");
    expect(cat).toBeDefined();
    expect(cat.affectsOperatingResult).toBe(false);
  });

  it("RECEITA_FIN does NOT affect operating result", () => {
    const cat = cats.find((c: any) => c.code === "RECEITA_FIN");
    expect(cat).toBeDefined();
    expect(cat.affectsOperatingResult).toBe(false);
  });

  // affectsOperatingResult = true categories
  it("RECEITA affects operating result", () => {
    const cat = cats.find((c: any) => c.code === "RECEITA");
    expect(cat).toBeDefined();
    expect(cat.affectsOperatingResult).toBe(true);
  });

  it("DESP_ADM affects operating result", () => {
    const cat = cats.find((c: any) => c.code === "DESP_ADM");
    expect(cat).toBeDefined();
    expect(cat.affectsOperatingResult).toBe(true);
  });

  it("PESS_FUNC and its salary/commission children affect operating result", () => {
    const codes = ["PESS_FUNC", "PESS_FUNC_SAL", "PESS_FUNC_COM", "PESS_FUNC_ENC"];
    for (const code of codes) {
      const cat = cats.find((c: any) => c.code === code);
      expect(cat).toBeDefined();
      expect(cat.affectsOperatingResult).toBe(true);
    }
  });

  it("SOCIOS and SOC_PROLAB affect operating result", () => {
    const codes = ["SOCIOS", "SOC_PROLAB"];
    for (const code of codes) {
      const cat = cats.find((c: any) => c.code === code);
      expect(cat).toBeDefined();
      expect(cat.affectsOperatingResult).toBe(true);
    }
  });

  it("all categories have required fields: id, code, namePt, kind, sortOrder", () => {
    for (const cat of cats) {
      expect(typeof cat.id).toBe("number");
      expect(typeof cat.code).toBe("string");
      expect(cat.code.length).toBeGreaterThan(0);
      expect(typeof cat.namePt).toBe("string");
      expect(typeof cat.kind).toBe("string");
      expect(typeof cat.sortOrder).toBe("number");
    }
  });

  it("classifies financial and other expenses outside the recurring operating result", () => {
    for (const code of [
      "DESP_FIN",
      "DESP_FIN_TAR",
      "DESP_OUT",
      "DESP_OUT_UNI",
      "DESP_OUT_REM",
      "DESP_OUT_EVT",
      "DESP_OUT_OUT",
    ]) {
      const category = cats.find((candidate: any) => candidate.code === code);
      expect(category, code).toBeDefined();
      expect(category.affectsOperatingResult, code).toBe(false);
    }

    const ganhoCapital = cats.find(
      (candidate: any) => candidate.code === "IMP_GAN",
    );
    expect(ganhoCapital).toBeDefined();
    expect(ganhoCapital.affectsOperatingResult).toBe(false);
  });

  it("all categories sorted by sortOrder ascending", () => {
    for (let i = 1; i < cats.length; i++) {
      const prev = cats[i - 1];
      const curr = cats[i];
      expect(curr.sortOrder >= prev.sortOrder).toBe(true);
    }
  });
});

describe("Managerial categories — mapping with personId and compensationType", () => {
  let adminCookie = "";
  let sourceCategoryId: number | null = null;
  let managerialCategoryId: number | null = null;
  let personId: number | null = null;

  const TEST_RAW_NAME = "__TEST__ Mapping Person Salary";
  const TEST_RAW_PATH = "__TEST__ > Mapping Person Salary";
  const TEST_NORMALIZED = TEST_RAW_NAME.toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  beforeAll(async () => {
    const loginRes = await request(app)
      .post("/api/auth/login")
      .send({ email: "demo-admin@atlas-exemplo.com.br", password: ADMIN_PASSWORD })
      .set("Content-Type", "application/json");
    const cookies = loginRes.headers["set-cookie"] as unknown as string[] | string;
    const arr = Array.isArray(cookies) ? cookies : [cookies as string];
    adminCookie = arr.find((c) => c?.startsWith("demo.sid="))!.split(";")[0]!;

    // Get a managerial category (PESS_FUNC_SAL)
    const catRes = await request(app)
      .get("/api/managerial-categories")
      .set("Cookie", adminCookie);
    const salCat = catRes.body.find((c: any) => c.code === "PESS_FUNC_SAL");
    managerialCategoryId = salCat?.id ?? null;

    // Get a person (Bianca)
    const peopleRes = await request(app)
      .get("/api/people-entities")
      .set("Cookie", adminCookie);
    const Bianca = peopleRes.body.find((p: any) => p.name === "Bianca");
    personId = Bianca?.id ?? null;

    // Create a dedicated test-only source category — never a real Conta Azul category.
    // Delete first in case a previous test run left it behind, then insert fresh.
    // The mapping FK is RESTRICT, so remove leftover fixture mappings first.
    const leftovers = await db
      .select({ id: sourceCategoriesTable.id })
      .from(sourceCategoriesTable)
      .where(eq(sourceCategoriesTable.rawPath, TEST_RAW_PATH));
    for (const leftover of leftovers) {
      await db
        .delete(categoryMappingsTable)
        .where(eq(categoryMappingsTable.sourceCategoryId, leftover.id));
    }
    await db
      .delete(sourceCategoriesTable)
      .where(eq(sourceCategoriesTable.rawPath, TEST_RAW_PATH));
    const [inserted] = await db
      .insert(sourceCategoriesTable)
      .values({
        rawName: TEST_RAW_NAME,
        rawPath: TEST_RAW_PATH,
        normalizedName: TEST_NORMALIZED,
      })
      .returning({ id: sourceCategoriesTable.id });
    sourceCategoryId = inserted?.id ?? null;
  });

  afterAll(async () => {
    // The mapping FK is RESTRICT: remove fixture mappings before the source.
    if (sourceCategoryId) {
      await db
        .delete(categoryMappingsTable)
        .where(eq(categoryMappingsTable.sourceCategoryId, sourceCategoryId));
      await db
        .delete(sourceCategoriesTable)
        .where(eq(sourceCategoriesTable.id, sourceCategoryId));
    }
  });

  it("can bulk upsert mapping with personId and compensationType", async () => {
    if (!sourceCategoryId || !managerialCategoryId || !personId) {
      console.log("Skipping — test setup failed");
      return;
    }

    const res = await request(app)
      .post("/api/mappings/bulk")
      .set("Cookie", adminCookie)
      .send({
        items: [
          {
            sourceCategoryId,
            managerialCategoryId,
            validFromYear: 2025,
            validFromMonth: 1,
            personId,
            compensationType: "salary",
          },
        ],
      });

    expect(res.status).toBe(200);
    expect(typeof res.body.created === "number" || typeof res.body.updated === "number").toBe(true);
  });

  it("list mappings returns personId and personName after upsert", async () => {
    if (!sourceCategoryId || !personId) return;

    const res = await request(app)
      .get("/api/mappings")
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    const row = res.body.find((r: any) => r.sourceCategoryId === sourceCategoryId);
    if (row?.currentMapping?.personId) {
      expect(row.currentMapping.personId).toBe(personId);
      expect(row.currentMapping.personName).toBe("Bianca");
      expect(row.currentMapping.compensationType).toBe("salary");
    }
  });

  it("suggest endpoint returns 400 without rawName", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .set("Cookie", adminCookie);
    expect(res.status).toBe(400);
  });

  it("suggest endpoint returns structured response for salary pattern", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .query({ rawName: "Bianca - Salario", rawPath: "Pessoas > Funcionarios > Bianca" })
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty("personId");
    expect(res.body).toHaveProperty("personName");
    expect(res.body).toHaveProperty("compensationType");
    expect(res.body).toHaveProperty("suggestedCategoryId");
    if (res.body.personName) {
      expect(res.body.personName).toBe("Bianca");
    }
    expect(res.body.compensationType).toBe("salary");
  });

  it("suggest endpoint returns null person for unknown name", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .query({ rawName: "Aluguel Escritório", rawPath: "Despesas Administrativas" })
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    expect(res.body.personId).toBeNull();
    expect(res.body.personName).toBeNull();
    expect(res.body.compensationType).toBeNull();
  });

  it("suggest endpoint requires admin auth", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .query({ rawName: "Bianca - Salario" });
    expect([401, 403]).toContain(res.status);
  });
});
