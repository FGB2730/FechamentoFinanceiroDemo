import { describe, it, expect } from "vitest";
import {
  normSearch,
  buildCategoryPaths,
  matchesCategorySearch,
  type CatForSearch,
} from "../src/lib/categorySearch";

// ---------------------------------------------------------------------------
// Sample category tree (mirrors real DB structure)
// ---------------------------------------------------------------------------

const cats: CatForSearch[] = [
  { id: 1,  namePt: "Custo de Produtos Vendidos", code: "CPV",          parentId: null, sortOrder: 40  },
  { id: 2,  namePt: "Fornecedores",               code: "CPV_FORN",     parentId: 1,    sortOrder: 41  },
  { id: 3,  namePt: "Ventus Equipamentos",        code: "CPV_FORN_SPE", parentId: 2,    sortOrder: 416 },
  { id: 4,  namePt: "Outros CPV",                 code: "CPV_OUT",      parentId: 1,    sortOrder: 43  },
  { id: 5,  namePt: "Distribuição de Lucros",     code: "DISTRIB",      parentId: null, sortOrder: 30  },
  { id: 6,  namePt: "Pessoas",                    code: "PESS",         parentId: null, sortOrder: 60  },
  { id: 7,  namePt: "Funcionários",               code: "PESS_FUNC",    parentId: 6,    sortOrder: 61  },
  { id: 8,  namePt: "Salários",                   code: "PESS_FUNC_SAL",parentId: 7,    sortOrder: 62  },
  { id: 9,  namePt: "Outras Despesas",            code: "DESP_OUT",     parentId: null, sortOrder: 199 },
  { id: 10, namePt: "Uniformes",                  code: "DESP_OUT_UNI", parentId: 9,    sortOrder: 200 },
  { id: 11, namePt: "Filtros Horizonte",                   code: "CPV_FORN_ABS", parentId: 2,    sortOrder: 411 },
];

// ---------------------------------------------------------------------------
// normSearch
// ---------------------------------------------------------------------------

describe("normSearch", () => {
  it("strips accents", () => {
    expect(normSearch("Distribuição")).toBe("distribuicao");
    expect(normSearch("Salário")).toBe("salario");
    expect(normSearch("Sócios")).toBe("socios");
  });

  it("lowercases", () => {
    expect(normSearch("VENTUS")).toBe("ventus");
    expect(normSearch("CPV_FORN")).toBe("cpv_forn");
  });

  it("handles combined accents + uppercase", () => {
    expect(normSearch("DISTRIBUIÇÃO")).toBe("distribuicao");
  });
});

// ---------------------------------------------------------------------------
// buildCategoryPaths
// ---------------------------------------------------------------------------

describe("buildCategoryPaths", () => {
  const paths = buildCategoryPaths(cats);

  it("root category path equals its own name", () => {
    expect(paths.get(1)).toBe("Custo de Produtos Vendidos");
    expect(paths.get(5)).toBe("Distribuição de Lucros");
  });

  it("level-1 child builds correct path", () => {
    expect(paths.get(2)).toBe("Custo de Produtos Vendidos › Fornecedores");
  });

  it("level-2 child (Ventus Equipamentos) builds full path", () => {
    expect(paths.get(3)).toBe(
      "Custo de Produtos Vendidos › Fornecedores › Ventus Equipamentos",
    );
  });

  it("Salários builds 3-level path", () => {
    expect(paths.get(8)).toBe("Pessoas › Funcionários › Salários");
  });

  it("Uniformes builds correct 2-level path", () => {
    expect(paths.get(10)).toBe("Outras Despesas › Uniformes");
  });

  it("covers all categories in the input", () => {
    expect(paths.size).toBe(cats.length);
  });
});

// ---------------------------------------------------------------------------
// matchesCategorySearch
// ---------------------------------------------------------------------------

describe("matchesCategorySearch", () => {
  const paths = buildCategoryPaths(cats);
  const match = (query: string, id: number) =>
    matchesCategorySearch(query, cats.find((c) => c.id === id)!, paths.get(id) ?? "");

  // ── Empty query ────────────────────────────────────────────────────────

  it("empty query matches everything", () => {
    expect(match("", 3)).toBe(true);
    expect(match("", 5)).toBe(true);
  });

  // ── Match by name ──────────────────────────────────────────────────────

  it("matches Distribuição de Lucros by name (exact)", () => {
    expect(match("Distribuição de Lucros", 5)).toBe(true);
  });

  it("matches Distribuição de Lucros by partial name (lucros)", () => {
    expect(match("lucros", 5)).toBe(true);
  });

  it("matches Distribuição de Lucros with accent-stripped query (distribuicao)", () => {
    expect(match("distribuicao", 5)).toBe(true);
  });

  it("matches Ventus Equipamentos by name", () => {
    expect(match("ventus", 3)).toBe(true);
    expect(match("Ventus", 3)).toBe(true);
  });

  it("matches Salários by name with accent (salário)", () => {
    expect(match("salário", 8)).toBe(true);
  });

  it("matches Salários by stripped query (salario)", () => {
    expect(match("salario", 8)).toBe(true);
  });

  it("matches Uniformes by name", () => {
    expect(match("uniforme", 10)).toBe(true);
  });

  it("does NOT match unrelated category by name", () => {
    expect(match("faculdade", 3)).toBe(false);
  });

  // ── Match by code ──────────────────────────────────────────────────────

  it("matches Ventus Equipamentos by code (CPV_FORN_SPE)", () => {
    expect(match("CPV_FORN_SPE", 3)).toBe(true);
    expect(match("cpv_forn_spe", 3)).toBe(true);
  });

  it("matches Distribuição de Lucros by code (DISTRIB)", () => {
    expect(match("DISTRIB", 5)).toBe(true);
  });

  it("matches Filtros Horizonte by code fragment (forn_abs)", () => {
    expect(match("forn_abs", 11)).toBe(true);
  });

  // ── Match by full hierarchical path ──────────────────────────────────

  it("matches Ventus Equipamentos via ancestor path (fornecedor)", () => {
    expect(match("fornecedor", 3)).toBe(true);
  });

  it("matches Ventus Equipamentos via root path (custo de produtos)", () => {
    expect(match("custo de produtos", 3)).toBe(true);
  });

  it("matches Salários via full path (pessoas)", () => {
    expect(match("pessoas", 8)).toBe(true);
  });

  it("matches Uniformes via parent path (outras despesas)", () => {
    expect(match("outras despesas", 10)).toBe(true);
  });

  it("non-ancestor path does NOT match sibling", () => {
    // Searching "uniformes" should NOT match Ventus Equipamentos
    expect(match("uniforme", 3)).toBe(false);
  });

  // ── Case and accent insensitivity ─────────────────────────────────────

  it("is case-insensitive", () => {
    expect(match("SALÁRIO", 8)).toBe(true);
    expect(match("VENTUS", 3)).toBe(true);
  });

  it("matches with mixed accent/no-accent query", () => {
    expect(match("salarios", 8)).toBe(true);  // no accent still matches
  });
});
