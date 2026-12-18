import { describe, expect, it } from "vitest";
import { countMappingRows, countUncoveredNew } from "./sourceCategoryStatus";

const mapping = { managerialCategoryId: 1 };

describe("countMappingRows", () => {
  it("excludes new unmapped rows from 'Sem mapeamento' but keeps them in the total", () => {
    expect(
      countMappingRows([
        { isNew: false, currentMapping: null },
        { isNew: true, currentMapping: null },
        { isNew: true, currentMapping: mapping },
        { isNew: false, currentMapping: mapping },
      ]),
    ).toEqual({ mapped: 2, unmapped: 1, total: 4 });
  });

  it("handles an empty or missing list", () => {
    expect(countMappingRows(undefined)).toEqual({ mapped: 0, unmapped: 0, total: 0 });
    expect(countMappingRows([])).toEqual({ mapped: 0, unmapped: 0, total: 0 });
  });
});

describe("countUncoveredNew", () => {
  it("counts only new categories that are not fully covered", () => {
    expect(
      countUncoveredNew([{ fullyCovered: true }, { fullyCovered: false }, { fullyCovered: false }]),
    ).toBe(2);
    expect(countUncoveredNew([{ fullyCovered: true }])).toBe(0);
    expect(countUncoveredNew(undefined)).toBe(0);
  });
});
