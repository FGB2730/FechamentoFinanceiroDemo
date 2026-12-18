import { describe, it, expect } from "vitest";
import { parseCsv } from "../src/lib/parsers/csv";

describe("parseCsv", () => {
  it("parses semicolon-separated rows with quoted fields and embedded separators", () => {
    const txt = `a;b;c\r\n1;"hello;world";"line\nbreak"\r\n  spaced  ;empty;;trailing`;
    const rows = parseCsv(txt, ";");
    expect(rows).toEqual([
      ["a", "b", "c"],
      ["1", "hello;world", "line\nbreak"],
      ["  spaced  ", "empty", "", "trailing"],
    ]);
  });

  it("preserves leading whitespace (used for hierarchy detection)", () => {
    const rows = parseCsv("Receitas;100\n  Vendas;80\n    Produto A;30", ";");
    expect(rows[1]![0]).toBe("  Vendas");
    expect(rows[2]![0]).toBe("    Produto A");
  });

  it("handles BOM and empty trailing line", () => {
    const txt = "\ufeffa;b\n1;2\n";
    expect(parseCsv(txt, ";")).toEqual([["a", "b"], ["1", "2"]]);
  });

  it("supports escaped quotes inside quoted fields", () => {
    const rows = parseCsv(`name\n"He said ""hi"""`, ";");
    expect(rows).toEqual([["name"], [`He said "hi"`]]);
  });
});
