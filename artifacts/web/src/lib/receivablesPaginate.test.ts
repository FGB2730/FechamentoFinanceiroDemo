import { describe, it, expect } from "vitest";
import { paginateRows } from "./receivablesPaginate";

// Minimal row shape for testing
type Row = { id: number; value: string };

function makeRows(n: number): Row[] {
  return Array.from({ length: n }, (_, i) => ({ id: i + 1, value: `row-${i + 1}` }));
}

describe("paginateRows", () => {
  // ── Empty input ──────────────────────────────────────────────────────────
  it("empty filtered result → zero totalPages, empty pageRows, no crash", () => {
    const r = paginateRows([], 1, 20);
    expect(r.pageRows).toHaveLength(0);
    expect(r.totalPages).toBe(0);
    expect(r.startIndex).toBe(0);
    expect(r.endIndex).toBe(0);
  });

  // ── Page 1 / 2 / last ────────────────────────────────────────────────────
  it("page 1: returns first N rows", () => {
    const rows = makeRows(47);
    const r = paginateRows(rows, 1, 20);
    expect(r.pageRows).toHaveLength(20);
    expect(r.pageRows[0].id).toBe(1);
    expect(r.pageRows[19].id).toBe(20);
    expect(r.startIndex).toBe(1);
    expect(r.endIndex).toBe(20);
    expect(r.totalPages).toBe(3);
  });

  it("page 2: returns correct middle slice", () => {
    const rows = makeRows(47);
    const r = paginateRows(rows, 2, 20);
    expect(r.pageRows).toHaveLength(20);
    expect(r.pageRows[0].id).toBe(21);
    expect(r.pageRows[19].id).toBe(40);
    expect(r.startIndex).toBe(21);
    expect(r.endIndex).toBe(40);
  });

  it("last page: may be partial", () => {
    const rows = makeRows(47);
    const r = paginateRows(rows, 3, 20);
    expect(r.pageRows).toHaveLength(7); // 47 - 40 = 7
    expect(r.pageRows[0].id).toBe(41);
    expect(r.pageRows[6].id).toBe(47);
    expect(r.startIndex).toBe(41);
    expect(r.endIndex).toBe(47);
  });

  // ── Filter-then-paginate correctness ─────────────────────────────────────
  it("a matching row beyond page 1 is still reachable when filtering first", () => {
    // 50 rows; only row #45 matches a fictional filter
    const allRows = makeRows(50);
    const filtered = allRows.filter((r) => r.id === 45);

    // With page size 10: filtered has 1 row → page 1 shows it
    const r = paginateRows(filtered, 1, 10);
    expect(r.pageRows).toHaveLength(1);
    expect(r.pageRows[0].id).toBe(45);
  });

  it("applying filter BEFORE paginateRows finds rows that would be on page 5 with no filter", () => {
    // 100 rows, page size 10, match row id > 90 (would be on page 10 without filter)
    const allRows = makeRows(100);
    const filtered = allRows.filter((r) => r.id > 90); // 10 rows: 91-100
    const r = paginateRows(filtered, 1, 10);
    expect(r.pageRows).toHaveLength(10);
    expect(r.pageRows[0].id).toBe(91);
  });

  // ── Page size change ──────────────────────────────────────────────────────
  it("page size change re-slices correctly", () => {
    const rows = makeRows(47);
    const r10 = paginateRows(rows, 1, 10);
    expect(r10.totalPages).toBe(5);
    expect(r10.pageRows).toHaveLength(10);

    const r50 = paginateRows(rows, 1, 50);
    expect(r50.totalPages).toBe(1);
    expect(r50.pageRows).toHaveLength(47);
  });

  // ── Out-of-range page clamp ───────────────────────────────────────────────
  it("out-of-range page clamps to last valid page", () => {
    const rows = makeRows(47);
    const r = paginateRows(rows, 999, 20);
    expect(r.currentPage).toBe(3);
    expect(r.pageRows[0].id).toBe(41); // page 3 starts at row 41
  });

  it("page 0 or negative clamps to page 1", () => {
    const rows = makeRows(10);
    const r = paginateRows(rows, 0, 5);
    expect(r.currentPage).toBe(1);
    expect(r.pageRows[0].id).toBe(1);
  });

  // ── Exact-fit (no partial last page) ─────────────────────────────────────
  it("exact-fit: 20 rows, page size 10 → 2 full pages", () => {
    const rows = makeRows(20);
    expect(paginateRows(rows, 1, 10).pageRows).toHaveLength(10);
    expect(paginateRows(rows, 2, 10).pageRows).toHaveLength(10);
    expect(paginateRows(rows, 2, 10).totalPages).toBe(2);
  });
});
