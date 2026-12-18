import { describe, it, expect } from "vitest";
import {
  computeEffectivePrincipal,
  sumEventsInMonth,
  computeMonthYield,
  type InvestmentEventLike,
} from "../src/domain/investments";

// Acceptance fixture (1 synthetic product):
//   Jan: opening aporte 65.000, gross 65.000 -> yield 0;   principal 65.000
//   Feb: no event,             gross 65.300 -> yield 300;  principal 65.000
//   Mar: aporte 10.000,        gross 75.400 -> yield 100;  principal 75.000
//   Apr: resgate 5.000,        gross 70.550 -> yield 150;  principal 70.000
const events: InvestmentEventLike[] = [
  { year: 2025, month: 1, kind: "aporte", amount: "65000.00" },
  { year: 2025, month: 3, kind: "aporte", amount: "10000.00" },
  { year: 2025, month: 4, kind: "resgate", amount: "5000.00" },
];

describe("computeEffectivePrincipal", () => {
  it("reproduces the opening principal in the first month", () => {
    expect(computeEffectivePrincipal(events, 2025, 1)).toBe("65000.00");
  });
  it("carries the principal forward through months with no events", () => {
    expect(computeEffectivePrincipal(events, 2025, 2)).toBe("65000.00");
  });
  it("adds an aporte from its competência forward", () => {
    expect(computeEffectivePrincipal(events, 2025, 3)).toBe("75000.00");
  });
  it("subtracts a resgate from its competência forward", () => {
    expect(computeEffectivePrincipal(events, 2025, 4)).toBe("70000.00");
  });
  it("is 0 before any event exists", () => {
    expect(computeEffectivePrincipal(events, 2024, 12)).toBe("0.00");
  });
  it("nets aporte and resgate in the same month", () => {
    const sameMonth: InvestmentEventLike[] = [
      { year: 2025, month: 5, kind: "aporte", amount: "10000.00" },
      { year: 2025, month: 5, kind: "resgate", amount: "4000.00" },
    ];
    expect(computeEffectivePrincipal(sameMonth, 2025, 5)).toBe("6000.00");
  });
});

describe("sumEventsInMonth", () => {
  it("sums aportes only for the requested month", () => {
    expect(sumEventsInMonth(events, 2025, 3, "aporte")).toBe("10000.00");
    expect(sumEventsInMonth(events, 2025, 2, "aporte")).toBe("0.00");
  });
  it("sums resgates only for the requested month", () => {
    expect(sumEventsInMonth(events, 2025, 4, "resgate")).toBe("5000.00");
    expect(sumEventsInMonth(events, 2025, 3, "resgate")).toBe("0.00");
  });
});

describe("computeMonthYield", () => {
  it("is 0 in the opening month (gross == opening aporte)", () => {
    expect(
      computeMonthYield({ grossCurrent: "65000.00", grossPrevious: null, aportes: "65000.00", resgates: "0.00" }),
    ).toBe("0.00");
  });
  it("is the pure gross delta when there is no movement", () => {
    expect(
      computeMonthYield({ grossCurrent: "65300.00", grossPrevious: "65000.00", aportes: "0.00", resgates: "0.00" }),
    ).toBe("300.00");
  });
  it("excludes an aporte from the yield", () => {
    expect(
      computeMonthYield({ grossCurrent: "75400.00", grossPrevious: "65300.00", aportes: "10000.00", resgates: "0.00" }),
    ).toBe("100.00");
  });
  it("adds back a resgate to the yield", () => {
    expect(
      computeMonthYield({ grossCurrent: "70550.00", grossPrevious: "75400.00", aportes: "0.00", resgates: "5000.00" }),
    ).toBe("150.00");
  });
  it("treats a missing previous month as gross 0", () => {
    expect(
      computeMonthYield({ grossCurrent: "1000.00", grossPrevious: null, aportes: "1000.00", resgates: "0.00" }),
    ).toBe("0.00");
  });
  it("preserves a negative yield (never clamps)", () => {
    expect(
      computeMonthYield({ grossCurrent: "64000.00", grossPrevious: "65000.00", aportes: "0.00", resgates: "0.00" }),
    ).toBe("-1000.00");
  });
  it("handles aporte and resgate in the same month", () => {
    // prev 100, +50 aporte, -20 resgate, gross ends 135 -> yield 135 - 100 - 50 + 20 = 5
    expect(
      computeMonthYield({ grossCurrent: "135.00", grossPrevious: "100.00", aportes: "50.00", resgates: "20.00" }),
    ).toBe("5.00");
  });
});
