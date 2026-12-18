import { describe, expect, it } from "vitest";
import { selectCashflowMappingForPeriod } from "../src/lib/cashflowMapping";

function mapping(overrides: Partial<{
  id: number;
  managerialCategoryId: number;
  validFromYear: number;
  validFromMonth: number;
  validToYear: number | null;
  validToMonth: number | null;
  mappedAt: Date;
}> = {}) {
  return {
    id: 1,
    managerialCategoryId: 10,
    validFromYear: 2026,
    validFromMonth: 1,
    validToYear: null,
    validToMonth: null,
    mappedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

describe("selectCashflowMappingForPeriod", () => {
  it("prefers the latest validFrom that covers the competence", () => {
    const selected = selectCashflowMappingForPeriod(
      [
        mapping({ id: 1, managerialCategoryId: 10 }),
        mapping({
          id: 2,
          managerialCategoryId: 20,
          validFromMonth: 4,
        }),
      ],
      2026,
      7,
    );
    expect(selected?.managerialCategoryId).toBe(20);
  });

  it("uses mappedAt and then the lowest id as deterministic tie-breakers", () => {
    const latest = mapping({
      id: 3,
      managerialCategoryId: 30,
      mappedAt: new Date("2026-02-01T00:00:00Z"),
    });
    expect(
      selectCashflowMappingForPeriod(
        [
          mapping({ id: 1, managerialCategoryId: 10 }),
          latest,
        ],
        2026,
        7,
      )?.managerialCategoryId,
    ).toBe(30);

    expect(
      selectCashflowMappingForPeriod(
        [
          mapping({ id: 8, managerialCategoryId: 80 }),
          mapping({ id: 4, managerialCategoryId: 40 }),
        ],
        2026,
        7,
      )?.managerialCategoryId,
    ).toBe(40);
  });

  it("ignores mappings outside their validity window", () => {
    const selected = selectCashflowMappingForPeriod(
      [
        mapping({
          id: 1,
          validFromYear: 2025,
          validToYear: 2026,
          validToMonth: 6,
        }),
      ],
      2026,
      7,
    );
    expect(selected).toBeNull();
  });
});