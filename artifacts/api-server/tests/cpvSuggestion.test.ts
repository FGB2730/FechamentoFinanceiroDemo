/**
 * Tests for CPV supplier suggestion logic (inferCpvSupplier) and the
 * full suggestion endpoint with Conta Azul-style rawPath values.
 */
import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import app from "../src/app";
import { inferCpvSupplier } from "../src/lib/peopleSuggest";

// ---------------------------------------------------------------------------
// Unit tests — inferCpvSupplier (pure function, no DB)
// ---------------------------------------------------------------------------

describe("inferCpvSupplier — unit", () => {
  const cases: [string, string | null][] = [
    // Standard Conta Azul path pattern
    ["Despesas de Produtos Vendidos > Fornecedor > Filtros Horizonte", "CPV_FORN_ABS"],
    ["Despesas de Produtos Vendidos > Fornecedor > Ar Limpo Componentes", "CPV_FORN_IGE"],
    ["Despesas de Produtos Vendidos > Fornecedor > Metalúrgica Vale Azul", "CPV_FORN_LIN"],
    ["Despesas de Produtos Vendidos > Fornecedor > Clima Técnico Distribuidora", "CPV_FORN_MUL"],
    ["Despesas de Produtos Vendidos > Fornecedor > Elemento Puro Suprimentos", "CPV_FORN_SOL"],
    ["Despesas de Produtos Vendidos > Fornecedor > Ventus Equipamentos", "CPV_FORN_SPE"],
    ["Despesas de Produtos Vendidos > Fornecedor > Exaustores Aurora", "CPV_FORN_WR"],
    ["Despesas de Produtos Vendidos > Fornecedor > Casa do Filtro Azul", "CPV_FORN_DIS"],
    ["Despesas de Produtos Vendidos > Fornecedor > Filtros Serra Verde", "CPV_FORN_MP"],
    ["Despesas de Produtos Vendidos > Fornecedor > Filtra Mais", "CPV_FORN_FLT"],
    ["Despesas de Produtos Vendidos > Fornecedor > Outros Fornecedores", "CPV_FORN_OUT"],

    // With › separator
    ["Despesas de Produtos Vendidos › Fornecedor › Filtros Horizonte", "CPV_FORN_ABS"],
    ["Despesas de Produtos Vendidos › Fornecedor › Ventus Equipamentos", "CPV_FORN_SPE"],

    // Fallback: Fornecedor context but unknown supplier → CPV_FORN parent
    ["Despesas de Produtos Vendidos > Fornecedor > Novo Fornecedor XYZ", "CPV_FORN"],

    // No match — not a product/CPV context
    ["Despesas Administrativas > Outros", null],
    ["Salários > Funcionários", null],
    ["Fornecedor de Serviços > Manutenção", null], // has fornecedor but not produto/cpv/custo

    // CPV keyword in path (alternative naming)
    ["CPV > Fornecedor > Ventus Equipamentos", "CPV_FORN_SPE"],
    ["Custo de Produtos Vendidos > Fornecedor > Clima Técnico Distribuidora", "CPV_FORN_MUL"],
  ];

  for (const [rawPath, expected] of cases) {
    it(`"${rawPath.slice(0, 60)}" → ${expected ?? "null"}`, () => {
      expect(inferCpvSupplier(rawPath)).toBe(expected);
    });
  }
});

// ---------------------------------------------------------------------------
// Integration tests — /api/mappings/suggest endpoint
// ---------------------------------------------------------------------------

const ADMIN_PASSWORD = process.env["ADMIN_PASSWORD"] ?? "";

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

describe("GET /api/mappings/suggest — CPV supplier paths", () => {
  let adminCookie: string;

  beforeAll(async () => {
    adminCookie = await login("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
  });

  const supplierCases: [string, string, string][] = [
    ["Ventus - Componentes", "Despesas de Produtos Vendidos > Fornecedor > Ventus Equipamentos", "CPV_FORN_SPE"],
    ["Horizonte Nota", "Despesas de Produtos Vendidos > Fornecedor > Filtros Horizonte", "CPV_FORN_ABS"],
    ["Ar Limpo fatura", "Despesas de Produtos Vendidos > Fornecedor > Ar Limpo Componentes", "CPV_FORN_IGE"],
    ["Vale Azul nota", "Despesas de Produtos Vendidos > Fornecedor > Metalúrgica Vale Azul", "CPV_FORN_LIN"],
    ["Clima Técnico pag", "Despesas de Produtos Vendidos > Fornecedor > Clima Técnico Distribuidora", "CPV_FORN_MUL"],
    ["Elemento Puro fatura", "Despesas de Produtos Vendidos > Fornecedor > Elemento Puro Suprimentos", "CPV_FORN_SOL"],
    ["Exaustores Aurora pag", "Despesas de Produtos Vendidos > Fornecedor > Exaustores Aurora", "CPV_FORN_WR"],
    ["Filtro Azul nota", "Despesas de Produtos Vendidos > Fornecedor > Casa do Filtro Azul", "CPV_FORN_DIS"],
    ["Serra Verde pag", "Despesas de Produtos Vendidos > Fornecedor > Filtros Serra Verde", "CPV_FORN_MP"],
    ["Filtra Mais fatura", "Despesas de Produtos Vendidos > Fornecedor > Filtra Mais", "CPV_FORN_FLT"],
    ["Novo fornecedor", "Despesas de Produtos Vendidos > Fornecedor > Novo XYZ", "CPV_FORN"],
  ];

  for (const [rawName, rawPath, expectedCode] of supplierCases) {
    it(`rawPath "${rawPath.slice(-30)}" → suggestedCategoryCode=${expectedCode}`, async () => {
      const res = await request(app)
        .get("/api/mappings/suggest")
        .set("Cookie", adminCookie)
        .query({ rawName, rawPath });
      expect(res.status).toBe(200);
      expect(res.body.suggestedCategoryCode).toBe(expectedCode);
      // CPV is not a person-category
      expect(res.body.personId).toBeNull();
      expect(res.body.compensationType).toBeNull();
    });
  }

  it("non-CPV path does not produce a CPV suggestion", async () => {
    const res = await request(app)
      .get("/api/mappings/suggest")
      .set("Cookie", adminCookie)
      .query({ rawName: "Aluguel escritório", rawPath: "Despesas Administrativas > Aluguel" });
    expect(res.status).toBe(200);
    expect(res.body.suggestedCategoryCode).toBeNull(); // no keyword or CPV match
  });
});

// ---------------------------------------------------------------------------
// Hierarchy integrity — new CPV categories exist in DB
// ---------------------------------------------------------------------------

describe("GET /api/managerial-categories — CPV hierarchy", () => {
  let adminCookie: string;

  beforeAll(async () => {
    adminCookie = await login("demo-admin@atlas-exemplo.com.br", ADMIN_PASSWORD);
  });

  it("CPV_FORN_SPE (Ventus Equipamentos) exists under CPV_FORN (Fornecedores)", async () => {
    const res = await request(app)
      .get("/api/managerial-categories")
      .set("Cookie", adminCookie);
    expect(res.status).toBe(200);
    const all: any[] = res.body;

    const forn = all.find((c: any) => c.code === "CPV_FORN");
    const spe = all.find((c: any) => c.code === "CPV_FORN_SPE");
    expect(forn).toBeDefined();
    expect(spe).toBeDefined();
    expect(spe.parentId).toBe(forn.id);
  });

  it("all 11 CPV supplier sub-categories exist", async () => {
    const res = await request(app)
      .get("/api/managerial-categories")
      .set("Cookie", adminCookie);
    const all: any[] = res.body;
    const expectedCodes = [
      "CPV_FORN_ABS", "CPV_FORN_IGE", "CPV_FORN_LIN", "CPV_FORN_MUL",
      "CPV_FORN_SOL", "CPV_FORN_SPE", "CPV_FORN_WR",  "CPV_FORN_DIS",
      "CPV_FORN_MP",  "CPV_FORN_FLT", "CPV_FORN_OUT",
    ];
    for (const code of expectedCodes) {
      expect(all.find((c: any) => c.code === code), `missing ${code}`).toBeDefined();
    }
  });

  it("CPV_SPEED no longer exists in the DB after migration", async () => {
    const res = await request(app)
      .get("/api/managerial-categories")
      .set("Cookie", adminCookie);
    const all: any[] = res.body;
    expect(all.find((c: any) => c.code === "CPV_SPEED")).toBeUndefined();
  });
});
