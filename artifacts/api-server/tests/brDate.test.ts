import { describe, it, expect } from "vitest";
import { parseBrDateOrSerial } from "../src/lib/parsers/brDate";

describe("parseBrDateOrSerial", () => {
  it("parses dd/mm/yyyy", () => {
    expect(parseBrDateOrSerial("15/06/2026")).toBe("2026-06-15");
    expect(parseBrDateOrSerial("01/01/2026")).toBe("2026-01-01");
  });
  it("parses Excel serial (1899-12-30 epoch)", () => {
    // 1 = 1899-12-31, 60 = 1900-02-28 (Excel skips the 1900 leap bug only past Feb 28)
    expect(parseBrDateOrSerial(46188)).toBe("2026-06-15");
  });
  it("accepts ISO yyyy-mm-dd", () => {
    expect(parseBrDateOrSerial("2026-06-15")).toBe("2026-06-15");
  });
  it("returns null for blank/null and throws on garbage", () => {
    expect(parseBrDateOrSerial("")).toBeNull();
    expect(parseBrDateOrSerial(null)).toBeNull();
    expect(parseBrDateOrSerial("-")).toBeNull();
    expect(() => parseBrDateOrSerial("not-a-date")).toThrow();
  });
});
