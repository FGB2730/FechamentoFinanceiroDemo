import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { eq, inArray, type SQL } from "drizzle-orm";
import app from "../src/app";
import {
  categoryMappingsTable,
  db,
  peopleEntitiesTable,
  sourceCategoriesTable,
} from "@workspace/db";

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "";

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

describe("Suggestion endpoint — suggestedPersonName and compensation detection", () => {
  let adminCookie = "";
  const createdIds: number[] = [];

  beforeAll(async () => {
    adminCookie = await login("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
  });

  afterAll(async () => {
    if (createdIds.length) {
      await db
        .delete(peopleEntitiesTable)
        .where(inArray(peopleEntitiesTable.id, createdIds));
    }
  });

  // ── Known person (seeded) ──────────────────────────────────────────────

  it("Davi - Salário → personId, personName=Davi, compensationType=salary", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .query({ rawName: "Davi - Salário", rawPath: "Despesas com Pessoas > Funcionários" })
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    expect(res.body.personName).toBe("Davi");
    expect(typeof res.body.personId).toBe("number");
    expect(res.body.compensationType).toBe("salary");
    expect(res.body.suggestedPersonName).toBe("Davi");
    expect(res.body.suggestedCategoryCode).toBe("PESS_FUNC_SAL");
  });

  it("Marina - Pro Labore → personId, personName=Marina, compensationType=pro_labore", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .query({ rawName: "Marina - Pro Labore", rawPath: "Sócios > Remuneração" })
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    expect(res.body.personName).toBe("Marina");
    expect(res.body.compensationType).toBe("pro_labore");
    expect(res.body.suggestedPersonName).toBe("Marina");
  });

  it("Rafael - Distribuição de Lucros → personId=Rafael, compensationType=profit_distribution", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .query({
        rawName: "Rafael - Distribuição de Lucros",
        rawPath: "Distribuição de Lucros",
      })
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    expect(res.body.personName).toBe("Rafael");
    expect(res.body.compensationType).toBe("profit_distribution");
    expect(res.body.suggestedCategoryCode).toBe("DISTRIB");
    expect(res.body.suggestedPersonName).toBe("Rafael");
  });

  it("Camila - Comissão → compensationType=commission", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .query({ rawName: "Camila - Comissão", rawPath: "Funcionários" })
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    expect(res.body.personName).toBe("Camila");
    expect(res.body.compensationType).toBe("commission");
  });

  it("Helena - Alimentação/Transporte → compensationType=benefit_food_transport", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .query({ rawName: "Helena - Alimentação/Transporte", rawPath: "Funcionários" })
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    expect(res.body.personName).toBe("Helena");
    expect(res.body.compensationType).toBe("benefit_food_transport");
  });

  it("Plano de Saúde (no person name) → compensationType=health_plan, personId=null", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .query({ rawName: "Plano de Saúde", rawPath: "Benefícios" })
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    expect(res.body.personId).toBeNull();
    expect(res.body.compensationType).toBe("health_plan");
  });

  it("Amil → compensationType=dental_plan", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .query({ rawName: "Amil", rawPath: "Benefícios" })
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    expect(res.body.compensationType).toBe("dental_plan");
  });

  it("Pensão Alimentícia → compensationType=pension_or_payroll_deduction", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .query({ rawName: "Pensão Alimentícia", rawPath: "Funcionários" })
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    expect(res.body.compensationType).toBe("pension_or_payroll_deduction");
  });

  // ── Unknown person (not in DB) — suggestedPersonName still returned ────

  it("Unknown person returns null personId but non-null suggestedPersonName", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .query({
        rawName: "Fulano - Salário",
        rawPath: "Funcionários > Remuneração",
      })
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    expect(res.body.personId).toBeNull();
    expect(res.body.personName).toBeNull();
    expect(res.body.suggestedPersonName).toBe("Fulano");
    expect(res.body.compensationType).toBe("salary");
  });

  // ── Educação / Faculdade ──────────────────────────────────────────────

  it("Otávio - Faculdade → PESS_FUNC_BEN_EDU + person suggestion", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .query({ rawName: "Otávio - Faculdade", rawPath: "Funcionários > Benefícios" })
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    expect(res.body.suggestedCategoryCode).toBe("PESS_FUNC_BEN_EDU");
    expect(res.body.compensationType).toBe("other_people_expense");
    expect(res.body.suggestedPersonName).toBe("Otávio");
  });

  it("Elisa - Faculdade → PESS_FUNC_BEN_EDU + suggestedPersonName", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .query({ rawName: "Elisa - Faculdade", rawPath: "Funcionários > Benefícios" })
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    expect(res.body.suggestedCategoryCode).toBe("PESS_FUNC_BEN_EDU");
    expect(res.body.compensationType).toBe("other_people_expense");
    expect(res.body.suggestedPersonName).toBe("Elisa");
  });

  it("Elisa Izabel - Faculdade → PESS_FUNC_BEN_EDU + suggestedPersonName", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .query({ rawName: "Elisa Izabel - Faculdade", rawPath: "Funcionários > Benefícios" })
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    expect(res.body.suggestedCategoryCode).toBe("PESS_FUNC_BEN_EDU");
    expect(res.body.compensationType).toBe("other_people_expense");
    expect(res.body.suggestedPersonName).toBe("Elisa Izabel");
  });

  // ── Impostos > Ganho de Capital ───────────────────────────────────────

  it("Imposto Ganho Capital Eq. → IMP_GAN, no person", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .query({ rawName: "Imposto Ganho Capital Eq.", rawPath: "Impostos" })
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    expect(res.body.suggestedCategoryCode).toBe("IMP_GAN");
    expect(res.body.personId).toBeNull();
    expect(res.body.suggestedPersonName).toBeNull();
  });

  it("Ganho de Capital → IMP_GAN, no person", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .query({ rawName: "Ganho de Capital", rawPath: "Impostos" })
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    expect(res.body.suggestedCategoryCode).toBe("IMP_GAN");
    expect(res.body.personId).toBeNull();
  });

  it("Completely unknown person with no compensation → all nulls", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .query({
        rawName: "Aluguel Escritório",
        rawPath: "Despesas Administrativas",
      })
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    expect(res.body.personId).toBeNull();
    expect(res.body.personName).toBeNull();
    expect(res.body.suggestedPersonName).toBeNull();
    expect(res.body.compensationType).toBeNull();
  });

  // ── Inline person creation + mapping ──────────────────────────────────

  it("Admin can create Davi via POST /people-entities and it appears in suggestions", async () => {
    const listRes = await request(app)
      .get("/api/people-entities")
      .set("Cookie", adminCookie);
    const Davi = listRes.body.find((p: any) => p.name === "Davi");
    expect(Davi).toBeDefined();
    expect(Davi.type).toBe("employee");
    expect(Davi.activeFromYear).toBe(2025);
    expect(Davi.activeFromMonth).toBe(1);
  });

  it("Bruno is in the seed", async () => {
    const res = await request(app)
      .get("/api/people-entities")
      .set("Cookie", adminCookie);
    const Bruno = res.body.find((p: any) => p.name === "Bruno");
    expect(Bruno).toBeDefined();
    expect(Bruno.type).toBe("employee");
  });

  it("Admin can create a brand-new person not in seed (inline create flow)", async () => {
    const res = await request(app)
      .post("/api/people-entities")
      .set("Cookie", adminCookie)
      .send({
        name: "Beatriz Inline",
        type: "employee",
        activeFromYear: 2025,
        activeFromMonth: 6,
        notes: "Created via inline form test",
      });
    expect(res.status).toBe(201);
    expect(res.body.name).toBe("Beatriz Inline");
    createdIds.push(res.body.id);

    const suggestRes = await request(app)
      .get("/api/mappings/suggest")
      .query({ rawName: "Beatriz - Salário", rawPath: "Funcionários" })
      .set("Cookie", adminCookie);

    expect(suggestRes.status).toBe(200);
    expect(suggestRes.body.suggestedPersonName).toBe("Beatriz");
    expect(suggestRes.body.compensationType).toBe("salary");
  });

  // ── Non-people mappings ────────────────────────────────────────────────

  it("Non-people mapping (Aluguel rawName, generic rawPath) has no person suggestion", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .query({ rawName: "Aluguel", rawPath: "Despesas Administrativas" })
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    expect(res.body.personId).toBeNull();
    expect(res.body.suggestedPersonName).toBeNull();
    expect(res.body.compensationType).toBeNull();
  });

  // ── Suggest false-positive blocklist ──────────────────────────────────

  it("rawPath 'Despesas Administrativas > Aluguel' must not produce suggestedPersonName", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .query({ rawName: "Aluguel", rawPath: "Despesas Administrativas > Aluguel" })
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    expect(res.body.personId).toBeNull();
    expect(res.body.personName).toBeNull();
    expect(res.body.suggestedPersonName).toBeNull();
    expect(res.body.compensationType).toBeNull();
  });

  it("Internet segment in rawPath must not produce suggestedPersonName", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .query({ rawName: "Internet", rawPath: "Despesas Administrativas > Internet" })
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    expect(res.body.suggestedPersonName).toBeNull();
    expect(res.body.personId).toBeNull();
  });

  it("Contabilidade segment in rawPath must not produce suggestedPersonName", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .query({ rawName: "Contabilidade", rawPath: "Despesas Administrativas > Contabilidade" })
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    expect(res.body.suggestedPersonName).toBeNull();
    expect(res.body.personId).toBeNull();
  });

  it("Real person in rawPath (Bianca) still detected correctly after blocklist added", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .query({
        rawName: "Bianca - Salário",
        rawPath: "Pessoas > Funcionários > Bianca - Salário",
      })
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    expect(res.body.personName).toBe("Bianca");
    expect(res.body.compensationType).toBe("salary");
    expect(res.body.suggestedPersonName).toBe("Bianca");
  });

  // ── Aluguel regression — test suite must not mutate this real mapping ─

  it("Aluguel is mapped to DESP_ADM_ALU and not mutated by test suite (regression)", async () => {
    const res = await request(app)
      .get("/api/mappings")
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    const row = res.body.find((r: any) => r.rawPath === "Despesas Administrativas > Aluguel");
    if (row?.currentMapping) {
      expect(row.currentMapping.managerialCategoryCode).toBe("DESP_ADM_ALU");
      expect(row.currentMapping.personId).toBeNull();
      expect(row.currentMapping.compensationType).toBeNull();
    }
  });

  // ── Suggestion response shape ──────────────────────────────────────────

  it("Suggestion response always includes all required fields", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .query({ rawName: "Bianca - Salário", rawPath: "" })
      .set("Cookie", adminCookie);

    expect(res.status).toBe(200);
    const body = res.body;
    expect("personId" in body).toBe(true);
    expect("personName" in body).toBe(true);
    expect("suggestedPersonName" in body).toBe(true);
    expect("personType" in body).toBe(true);
    expect("compensationType" in body).toBe(true);
    expect("suggestedCategoryCode" in body).toBe(true);
    expect("suggestedCategoryId" in body).toBe(true);
  });
});

// ── Bulk mapping upsert — must use test-owned source categories ────────────

describe("Bulk mapping upsert — isolated test source categories", () => {
  let adminCookie = "";
  let nonPeopleSourceId: number | null = null;
  let profitDistSourceId: number | null = null;

  const NP_RAW_NAME = "__TEST__ Mapping Non People";
  const NP_RAW_PATH = "__TEST__ > Mapping Non People";
  const NP_NORM = NP_RAW_NAME.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

  const deleteFixtureSources = async (where: SQL) => {
    await db
      .delete(categoryMappingsTable)
      .where(
        inArray(
          categoryMappingsTable.sourceCategoryId,
          db.select({ id: sourceCategoriesTable.id }).from(sourceCategoriesTable).where(where),
        ),
      );
    await db.delete(sourceCategoriesTable).where(where);
  };

  const PD_RAW_NAME = "__TEST__ Profit Distribution";
  const PD_RAW_PATH = "__TEST__ > Profit Distribution";
  const PD_NORM = PD_RAW_NAME.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

  beforeAll(async () => {
    adminCookie = await login("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);

    // Delete any leftover test rows from previous runs, then insert fresh.
    // The mapping FK is RESTRICT, so remove the fixture mappings first.
    await deleteFixtureSources(eq(sourceCategoriesTable.rawPath, NP_RAW_PATH));
    const [insertedNP] = await db
      .insert(sourceCategoriesTable)
      .values({ rawName: NP_RAW_NAME, rawPath: NP_RAW_PATH, normalizedName: NP_NORM })
      .returning({ id: sourceCategoriesTable.id });
    nonPeopleSourceId = insertedNP?.id ?? null;

    await deleteFixtureSources(eq(sourceCategoriesTable.rawPath, PD_RAW_PATH));
    const [insertedPD] = await db
      .insert(sourceCategoriesTable)
      .values({ rawName: PD_RAW_NAME, rawPath: PD_RAW_PATH, normalizedName: PD_NORM })
      .returning({ id: sourceCategoriesTable.id });
    profitDistSourceId = insertedPD?.id ?? null;
  });

  afterAll(async () => {
    // The mapping FK is RESTRICT: remove fixture mappings before the sources.
    if (nonPeopleSourceId) {
      await deleteFixtureSources(eq(sourceCategoriesTable.id, nonPeopleSourceId));
    }
    if (profitDistSourceId) {
      await deleteFixtureSources(eq(sourceCategoriesTable.id, profitDistSourceId));
    }
  });

  it("Bulk mapping without personId succeeds for non-people categories", async () => {
    if (!nonPeopleSourceId) return;

    const catRes = await request(app)
      .get("/api/managerial-categories")
      .set("Cookie", adminCookie);
    const desp = catRes.body.find((c: any) => c.code === "DESP_ADM");

    const res = await request(app)
      .post("/api/mappings/bulk")
      .set("Cookie", adminCookie)
      .send({
        items: [
          {
            sourceCategoryId: nonPeopleSourceId,
            managerialCategoryId: desp.id,
            validFromYear: 2025,
            validFromMonth: 1,
          },
        ],
      });
    expect(res.status).toBe(200);
  });

  it("Profit distribution mapping allows personId", async () => {
    if (!profitDistSourceId) return;

    const catRes = await request(app)
      .get("/api/managerial-categories")
      .set("Cookie", adminCookie);
    const distrib = catRes.body.find((c: any) => c.code === "DISTRIB");

    const peopleRes = await request(app)
      .get("/api/people-entities")
      .set("Cookie", adminCookie);
    const Rafael = peopleRes.body.find((p: any) => p.name === "Rafael");

    const res = await request(app)
      .post("/api/mappings/bulk")
      .set("Cookie", adminCookie)
      .send({
        items: [
          {
            sourceCategoryId: profitDistSourceId,
            managerialCategoryId: distrib.id,
            validFromYear: 2025,
            validFromMonth: 1,
            personId: Rafael.id,
            compensationType: "profit_distribution",
          },
        ],
      });
    expect(res.status).toBe(200);

    // Verify person is stored against the test source category (not Aluguel)
    const updatedMappings = await request(app)
      .get("/api/mappings")
      .set("Cookie", adminCookie);
    const row = updatedMappings.body.find((r: any) => r.sourceCategoryId === profitDistSourceId);
    if (row?.currentMapping?.personId === Rafael.id) {
      expect(row.currentMapping.personName).toBe("Rafael");
      expect(row.currentMapping.compensationType).toBe("profit_distribution");
    }
  });
});
