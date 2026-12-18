/**
 * Pure helpers for category combobox search — no React, no DOM, testable in Node.
 */

export interface CatForSearch {
  id: number;
  namePt: string;
  code: string;
  parentId: number | null;
  sortOrder: number;
}

/** Strips accents and lowercases — mirrors the server-side norm() function. */
export function normSearch(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/**
 * Builds a Map<categoryId, fullPath> for every category.
 * Full path example: "Custo de Produtos Vendidos › Fornecedores › Ventus Equipamentos"
 */
export function buildCategoryPaths(categories: CatForSearch[]): Map<number, string> {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const cache = new Map<number, string>();

  function getPath(id: number): string {
    if (cache.has(id)) return cache.get(id)!;
    const cat = byId.get(id);
    if (!cat) return "";
    const path = cat.parentId
      ? `${getPath(cat.parentId)} › ${cat.namePt}`
      : cat.namePt;
    cache.set(id, path);
    return path;
  }

  for (const c of categories) getPath(c.id);
  return cache;
}

/**
 * Returns true when the category matches the search query.
 * Matches against: namePt, code, full hierarchical path.
 */
export function matchesCategorySearch(
  query: string,
  cat: CatForSearch,
  path: string,
): boolean {
  if (!query.trim()) return true;
  const q = normSearch(query);
  return (
    normSearch(cat.namePt).includes(q) ||
    normSearch(cat.code).includes(q) ||
    normSearch(path).includes(q)
  );
}
