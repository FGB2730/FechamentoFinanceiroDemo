import { describe, it, expect } from "vitest";
import {
  computeMonthReturn,
  computePortfolioMonthReturn,
  computeYtdReturn,
} from "../src/domain/investments";

describe("computeMonthReturn", () => {
  it("normal case: yield ÷ (previous gross + aportes)", () => {
    // 300 ÷ 65000 = 0.004615…
    const r = computeMonthReturn({ monthYield: "300.00", grossPrevious: "65000.00", aportes: "0.00" });
    expect(r).toBeCloseTo(300 / 65000, 10);
  });

  it("no previous month position → null (never 0)", () => {
    expect(computeMonthReturn({ monthYield: "300.00", grossPrevious: null, aportes: "0.00" })).toBeNull();
  });

  it("denominator zero → null", () => {
    expect(computeMonthReturn({ monthYield: "10.00", grossPrevious: "0.00", aportes: "0.00" })).toBeNull();
  });

  it("denominator negative → null", () => {
    expect(computeMonthReturn({ monthYield: "10.00", grossPrevious: "-500.00", aportes: "0.00" })).toBeNull();
  });

  it("negative yield → negative return, not clamped", () => {
    const r = computeMonthReturn({ monthYield: "-150.00", grossPrevious: "10000.00", aportes: "0.00" });
    expect(r).toBeCloseTo(-0.015, 10);
  });

  it("month with an aporte: denominator includes the aporte", () => {
    // 100 ÷ (65300 + 10000)
    const r = computeMonthReturn({ monthYield: "100.00", grossPrevious: "65300.00", aportes: "10000.00" });
    expect(r).toBeCloseTo(100 / 75300, 10);
  });

  it("month with a resgate: denominator is previous gross only (resgate not subtracted)", () => {
    // Resgates affect the yield numerator upstream, not the return denominator.
    const r = computeMonthReturn({ monthYield: "150.00", grossPrevious: "75400.00", aportes: "0.00" });
    expect(r).toBeCloseTo(150 / 75400, 10);
  });
});

describe("computePortfolioMonthReturn", () => {
  it("uses aggregated numerator ÷ aggregated denominator, not an average of returns", () => {
    // Product A: 100 / 10000 (1%), Product B: 100 / 90000 (0.111%)
    // Aggregate: 200 / 100000 = 0.2% — the naive average would be 0.5556%.
    const r = computePortfolioMonthReturn([
      { monthYield: "100.00", grossPrevious: "10000.00", aportes: "0.00" },
      { monthYield: "100.00", grossPrevious: "90000.00", aportes: "0.00" },
    ]);
    expect(r).toBeCloseTo(0.002, 10);
    expect(r).not.toBeCloseTo((0.01 + 100 / 90000) / 2, 5);
  });

  it("skips products with no previous gross or non-positive denominator", () => {
    const r = computePortfolioMonthReturn([
      { monthYield: "100.00", grossPrevious: "10000.00", aportes: "0.00" },
      { monthYield: "999.00", grossPrevious: null, aportes: "0.00" },
      { monthYield: "999.00", grossPrevious: "0.00", aportes: "0.00" },
    ]);
    expect(r).toBeCloseTo(0.01, 10);
  });

  it("null when nothing contributes", () => {
    expect(computePortfolioMonthReturn([])).toBeNull();
    expect(computePortfolioMonthReturn([{ monthYield: "5.00", grossPrevious: null, aportes: "0.00" }])).toBeNull();
  });
});

describe("computeYtdReturn", () => {
  it("compounds across several months: (1+r₁)(1+r₂)…−1", () => {
    const r = computeYtdReturn([0.01, 0.02, 0.03]);
    expect(r).toBeCloseTo(1.01 * 1.02 * 1.03 - 1, 12);
  });

  it("differs from the simple sum when compounding matters", () => {
    const r = computeYtdReturn([0.1, 0.1]);
    expect(r).toBeCloseTo(0.21, 12);
    expect(r).not.toBe(0.2); // simple sum would be 0.2
  });

  it("skips null months (not treated as zero) and keeps compounding", () => {
    expect(computeYtdReturn([null, 0.01, null, 0.02])).toBeCloseTo(1.01 * 1.02 - 1, 12);
  });

  it("all-null → null", () => {
    expect(computeYtdReturn([null, null, null])).toBeNull();
    expect(computeYtdReturn([])).toBeNull();
  });

  it("mixes positive and negative months", () => {
    const r = computeYtdReturn([0.05, -0.03]);
    expect(r).toBeCloseTo(1.05 * 0.97 - 1, 12);
    expect(r).toBeLessThan(0.05);
  });
});
