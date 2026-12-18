import { describe, it, expect } from "vitest";
import { parseMonthHeader } from "../src/lib/parsers/monthHeader";

describe("parseMonthHeader", () => {
  it("recognizes common Conta Azul shapes", () => {
    expect(parseMonthHeader("JAN/2025")).toEqual({ year: 2025, month: 1 });
    expect(parseMonthHeader("jan/25")).toEqual({ year: 2025, month: 1 });
    expect(parseMonthHeader("Jan 2025")).toEqual({ year: 2025, month: 1 });
    expect(parseMonthHeader("janeiro/2025")).toEqual({ year: 2025, month: 1 });
    expect(parseMonthHeader("DEZ/26")).toEqual({ year: 2026, month: 12 });
    expect(parseMonthHeader("Mar.2025")).toEqual({ year: 2025, month: 3 });
    expect(parseMonthHeader("ago-25")).toEqual({ year: 2025, month: 8 });
    expect(parseMonthHeader("MARÇO/2025")).toEqual({ year: 2025, month: 3 });
  });

  it("rejects non-month cells", () => {
    expect(parseMonthHeader("Categoria")).toBeNull();
    expect(parseMonthHeader("Total")).toBeNull();
    expect(parseMonthHeader("")).toBeNull();
    expect(parseMonthHeader(null)).toBeNull();
    expect(parseMonthHeader("13/2025")).toBeNull();
  });
});
