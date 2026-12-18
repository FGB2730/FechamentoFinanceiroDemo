import { describe, it, expect } from "vitest";
import { parseBrMoney, sumDecimalStrings } from "../src/lib/parsers/brMoney";

describe("parseBrMoney", () => {
  it("parses common Brazilian shapes", () => {
    expect(parseBrMoney("1.234,56")).toBe("1234.56");
    expect(parseBrMoney("1234,56")).toBe("1234.56");
    expect(parseBrMoney("0,00")).toBe("0.00");
    expect(parseBrMoney("R$ 1.234,56")).toBe("1234.56");
    expect(parseBrMoney("12")).toBe("12.00");
    expect(parseBrMoney("1.234")).toBe("1234.00"); // thousands
  });

  it("treats parentheses and trailing minus as negative", () => {
    expect(parseBrMoney("(1.234,56)")).toBe("-1234.56");
    expect(parseBrMoney("1.234,56-")).toBe("-1234.56");
    expect(parseBrMoney("-1.234,56")).toBe("-1234.56");
  });

  it("returns null for blank / dash / nullish", () => {
    expect(parseBrMoney("")).toBeNull();
    expect(parseBrMoney("   ")).toBeNull();
    expect(parseBrMoney("-")).toBeNull();
    expect(parseBrMoney(null)).toBeNull();
    expect(parseBrMoney(undefined)).toBeNull();
  });

  it("throws for unparseable strings", () => {
    expect(() => parseBrMoney("abc")).toThrow();
    expect(() => parseBrMoney("1,2,3")).toThrow();
  });
});

describe("sumDecimalStrings", () => {
  it("sums positives, negatives and nulls without floating point drift", () => {
    expect(sumDecimalStrings(["1234.56", "0.44", null, "-100.00"])).toBe("1135.00");
    expect(sumDecimalStrings(["0.10", "0.20"])).toBe("0.30");
    expect(sumDecimalStrings([])).toBe("0.00");
    expect(sumDecimalStrings(["-0.01", "0.01"])).toBe("0.00");
  });
});
