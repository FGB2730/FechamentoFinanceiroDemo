import { describe, expect, it } from "vitest";
import { buildCategoryPaths, matchesCategorySearch } from "./categorySearch";

const categories = [
  { id: 5, code: "CAPEX", namePt: "CAPEX / Imobilizado", parentId: null, sortOrder: 80 },
  { id: 62, code: "CAPEX_VEIC", namePt: "Veículos", parentId: 5, sortOrder: 85 },
  { id: 900, code: "CAPEX_IMOV", namePt: "Imóveis / Sede", parentId: 5, sortOrder: 86 },
  { id: 901, code: "CAPEX_IMOV_TER", namePt: "Terreno", parentId: 900, sortOrder: 87 },
  { id: 902, code: "CAPEX_IMOV_OBR", namePt: "Construção / Obras da Sede", parentId: 900, sortOrder: 88 },
  { id: 63, code: "CAPEX_OUT", namePt: "Outros (CAPEX)", parentId: 5, sortOrder: 89 },
];

describe("category paths for the Mapping screen", () => {
  const paths = buildCategoryPaths(categories);

  it("shows the full CAPEX path for the real-estate leaves", () => {
    expect(paths.get(901)).toBe("CAPEX / Imobilizado › Imóveis / Sede › Terreno");
    expect(paths.get(902)).toBe(
      "CAPEX / Imobilizado › Imóveis / Sede › Construção / Obras da Sede",
    );
  });

  it("finds the leaves by name, accent-insensitive path and code", () => {
    const find = (query: string) =>
      categories
        .filter((c) => matchesCategorySearch(query, c, paths.get(c.id) ?? ""))
        .map((c) => c.code);

    expect(find("terreno")).toEqual(["CAPEX_IMOV_TER"]);
    expect(find("imoveis")).toEqual(["CAPEX_IMOV", "CAPEX_IMOV_TER", "CAPEX_IMOV_OBR"]);
    expect(find("obras da sede")).toEqual(["CAPEX_IMOV_OBR"]);
    expect(find("CAPEX_IMOV_TER")).toEqual(["CAPEX_IMOV_TER"]);
  });
});
