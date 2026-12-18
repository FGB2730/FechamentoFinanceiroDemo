import { describe, it, expect } from "vitest";
import { matchesReceivableSearch } from "./receivablesSearch";

const row = {
  clientName: "Empresa São João Ltda",
  invoiceNumber: "NF-00123",
  referenceCode: "REF-456",
  openAmount: "1.234,56",
};

const rowNoNF = {
  clientName: "Outra Empresa",
  invoiceNumber: null,
  referenceCode: null,
};

describe("matchesReceivableSearch", () => {
  it("empty query matches all rows", () => {
    expect(matchesReceivableSearch(row, "")).toBe(true);
    expect(matchesReceivableSearch(row, "   ")).toBe(true);
    expect(matchesReceivableSearch(rowNoNF, "")).toBe(true);
  });

  it("matches by invoice number (exact substring)", () => {
    expect(matchesReceivableSearch(row, "NF-00123")).toBe(true);
    expect(matchesReceivableSearch(row, "00123")).toBe(true);
    expect(matchesReceivableSearch(row, "nf-00123")).toBe(true); // case-insensitive
  });

  it("matches by referenceCode when invoiceNumber is null", () => {
    const r = { clientName: "Cliente X", invoiceNumber: null, referenceCode: "REF-789" };
    expect(matchesReceivableSearch(r, "REF-789")).toBe(true);
    expect(matchesReceivableSearch(r, "789")).toBe(true);
  });

  it("matches by client name", () => {
    expect(matchesReceivableSearch(row, "Empresa")).toBe(true);
    expect(matchesReceivableSearch(row, "empresa")).toBe(true); // case-insensitive
  });

  it("matches by client name with accent stripping", () => {
    // "São João" → "sao joao"
    expect(matchesReceivableSearch(row, "sao joao")).toBe(true);
    expect(matchesReceivableSearch(row, "Sao Joao")).toBe(true);
    expect(matchesReceivableSearch(row, "João")).toBe(true);
  });

  it("does NOT match a term that appears only in the description", () => {
    // The row has no description field; the predicate never reads it
    expect(matchesReceivableSearch(row, "consultoria")).toBe(false);
    expect(matchesReceivableSearch(row, "serviços prestados")).toBe(false);
  });

  it("returns false when query matches neither NF nor client", () => {
    expect(matchesReceivableSearch(row, "XYZ-99999")).toBe(false);
    expect(matchesReceivableSearch(rowNoNF, "NF-00123")).toBe(false);
  });

  it("is case-insensitive for invoice numbers", () => {
    expect(matchesReceivableSearch(row, "nf-00123")).toBe(true);
    expect(matchesReceivableSearch(row, "NF-00123")).toBe(true);
    expect(matchesReceivableSearch(row, "Nf-00123")).toBe(true);
  });

  it("partial NF match works", () => {
    expect(matchesReceivableSearch(row, "001")).toBe(true);
    expect(matchesReceivableSearch(row, "999")).toBe(false);
  });

  it("matches by open amount using Brazilian currency formatting", () => {
    expect(matchesReceivableSearch(row, "1234,56")).toBe(true);
    expect(matchesReceivableSearch(row, "R$ 1.234,56")).toBe(true);
    expect(matchesReceivableSearch(row, "999,99")).toBe(false);
  });

  it("matches open-amount comparisons and ranges", () => {
    expect(matchesReceivableSearch(row, "> 1000")).toBe(true);
    expect(matchesReceivableSearch(row, "< 1000")).toBe(false);
    expect(matchesReceivableSearch(row, "1000-1500")).toBe(true);
    expect(matchesReceivableSearch(row, "1500-2000")).toBe(false);
  });

  it("still matches numeric invoice terms as text", () => {
    expect(matchesReceivableSearch(row, "00123")).toBe(true);
  });
});
