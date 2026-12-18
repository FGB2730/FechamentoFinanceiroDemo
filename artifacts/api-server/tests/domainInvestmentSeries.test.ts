import { describe, it, expect } from "vitest";
import { aggregateSeriesMonth, monthRange, type SeriesProductMonth } from "../src/domain/investments";

const item = (o: Partial<SeriesProductMonth>): SeriesProductMonth => ({
  position: { grossValue: "10000.00", irProvision: "0.00" },
  grossPrevious: null,
  aportes: "0.00",
  resgates: "0.00",
  effectivePrincipal: "10000.00",
  ...o,
});

describe("monthRange", () => {
  it("single month when from equals to", () => {
    expect(monthRange({ year: 2026, month: 5 }, { year: 2026, month: 5 })).toEqual([
      { year: 2026, month: 5 },
    ]);
  });

  it("is chronological within a year", () => {
    expect(monthRange({ year: 2026, month: 2 }, { year: 2026, month: 5 })).toEqual([
      { year: 2026, month: 2 },
      { year: 2026, month: 3 },
      { year: 2026, month: 4 },
      { year: 2026, month: 5 },
    ]);
  });

  it("crosses the year boundary", () => {
    expect(monthRange({ year: 2025, month: 11 }, { year: 2026, month: 2 })).toEqual([
      { year: 2025, month: 11 },
      { year: 2025, month: 12 },
      { year: 2026, month: 1 },
      { year: 2026, month: 2 },
    ]);
  });

  it("empty when from is after to", () => {
    expect(monthRange({ year: 2026, month: 6 }, { year: 2026, month: 5 })).toEqual([]);
  });
});

describe("aggregateSeriesMonth — gaps", () => {
  it("no items at all → gap entry with every monetary field null", () => {
    const e = aggregateSeriesMonth(2026, 4, []);
    expect(e).toEqual({
      year: 2026,
      month: 4,
      isBaseMonth: false,
      grossTotal: null,
      netTotal: null,
      effectivePrincipalTotal: null,
      monthYieldTotal: null,
      monthReturn: null,
    });
  });

  it("active products but none with a recorded position → gap (never carried forward)", () => {
    const e = aggregateSeriesMonth(2026, 4, [
      item({ position: null, effectivePrincipal: "10000.00" }),
      item({ position: null, effectivePrincipal: "5000.00" }),
    ]);
    expect(e.netTotal).toBeNull();
    expect(e.grossTotal).toBeNull();
    // Principal is nulled too: a gap must read as a discontinuity in BOTH
    // lines, not a flat principal line hovering over missing data.
    expect(e.effectivePrincipalTotal).toBeNull();
    expect(e.monthYieldTotal).toBeNull();
    expect(e.monthReturn).toBeNull();
  });
});

describe("aggregateSeriesMonth — aggregation", () => {
  it("sums gross, net, principal and yield across products", () => {
    const e = aggregateSeriesMonth(2026, 3, [
      item({
        position: { grossValue: "50500.00", irProvision: "100.00" },
        grossPrevious: "50000.00",
        effectivePrincipal: "50000.00",
      }),
      item({
        position: { grossValue: "30150.00", irProvision: "50.00" },
        grossPrevious: "30000.00",
        effectivePrincipal: "30000.00",
      }),
    ]);
    expect(e.grossTotal).toBe("80650.00");
    expect(e.netTotal).toBe("80500.00"); // 80650 − 150 IR
    expect(e.effectivePrincipalTotal).toBe("80000.00");
    expect(e.monthYieldTotal).toBe("650.00"); // 500 + 150
    expect(e.monthReturn).toBeCloseTo(650 / 80000, 10);
  });

  it("effective principal includes products WITHOUT a position (matches the top-level total)", () => {
    const e = aggregateSeriesMonth(2026, 3, [
      item({
        position: { grossValue: "10000.00", irProvision: "0.00" },
        grossPrevious: "10000.00",
        effectivePrincipal: "10000.00",
      }),
      // Active, principal from events, but no position recorded this month.
      item({ position: null, effectivePrincipal: "4000.00" }),
    ]);
    expect(e.effectivePrincipalTotal).toBe("14000.00");
    // …while gross/net only count the product that actually has a position.
    expect(e.grossTotal).toBe("10000.00");
    expect(e.netTotal).toBe("10000.00");
  });

  it("negative monthYieldTotal is passed through unclamped", () => {
    // Resgate month: gross drops below previous, resgate adds back into yield.
    const e = aggregateSeriesMonth(2026, 4, [
      item({
        position: { grossValue: "7100.00", irProvision: "10.00" },
        grossPrevious: "10200.00",
        resgates: "3000.00",
        effectivePrincipal: "7000.00",
      }),
    ]);
    // 7100 − 10200 − 0 + 3000 = −100
    expect(e.monthYieldTotal).toBe("-100.00");
    expect(Number(e.monthYieldTotal)).toBeLessThan(0);
    expect(e.monthReturn).toBeCloseTo(-100 / 10200, 10);
  });

  it("monthReturn is null (never 0) when no product has a previous-month gross", () => {
    const e = aggregateSeriesMonth(2026, 1, [
      item({
        position: { grossValue: "10000.00", irProvision: "0.00" },
        grossPrevious: null,
        aportes: "10000.00",
        effectivePrincipal: "10000.00",
      }),
    ]);
    expect(e.monthReturn).toBeNull();
    expect(e.monthYieldTotal).toBe("0.00"); // 10000 − 0 − 10000 + 0
  });

  it("aportes enter the return denominator, resgates do not", () => {
    const e = aggregateSeriesMonth(2026, 3, [
      item({
        position: { grossValue: "60600.00", irProvision: "100.00" },
        grossPrevious: "50500.00",
        aportes: "10000.00",
        effectivePrincipal: "60000.00",
      }),
    ]);
    expect(e.monthYieldTotal).toBe("100.00"); // 60600 − 50500 − 10000
    expect(e.monthReturn).toBeCloseTo(100 / 60500, 10);
  });

  it("portfolio return is Σyields ÷ Σdenominators, not an average of per-product returns", () => {
    const e = aggregateSeriesMonth(2026, 3, [
      item({ position: { grossValue: "10100.00", irProvision: "0.00" }, grossPrevious: "10000.00", effectivePrincipal: "10000.00" }),
      item({ position: { grossValue: "90000.00", irProvision: "0.00" }, grossPrevious: "90000.00", effectivePrincipal: "90000.00" }),
    ]);
    // Σyield = 100; Σdenom = 100000 → 0.001. A naive average would be 0.005.
    expect(e.monthReturn).toBeCloseTo(100 / 100000, 10);
  });
});
