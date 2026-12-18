import { describe, it, expect } from "vitest";
import {
  extractPersonNameFromRawName,
  extractPersonNameFromRawPath,
  inferCompensationType,
} from "../src/lib/peopleSuggest";

describe("extractPersonNameFromRawName", () => {
  it("detects single first name followed by dash", () => {
    expect(extractPersonNameFromRawName("Bianca - Salário")).toBe("Bianca");
  });

  it("detects name with double space before dash", () => {
    expect(extractPersonNameFromRawName("Elisa  - Alimentação/Transporte")).toBe("Elisa");
  });

  it("detects accented name", () => {
    expect(extractPersonNameFromRawName("Otávio - Pro Labore")).toBe("Otávio");
  });

  it("returns null when no dash pattern found", () => {
    expect(extractPersonNameFromRawName("Aluguel Escritório")).toBeNull();
  });

  it("returns null for category labels that start with uppercase but are not names", () => {
    expect(extractPersonNameFromRawName("Simples Nacional")).toBeNull();
  });

  it("handles multi-word names (first + last)", () => {
    const result = extractPersonNameFromRawName("Ana Paula - Comissão");
    expect(result).toBe("Ana Paula");
  });

  it("detects Marina before dash", () => {
    expect(extractPersonNameFromRawName("Marina - Pró-labore")).toBe("Marina");
  });
});

describe("extractPersonNameFromRawPath", () => {
  it("extracts name from middle path segment", () => {
    const result = extractPersonNameFromRawPath(
      "Despesas com Pessoas › Marina › Amil/Plano de Saúde",
    );
    expect(result).toBe("Marina");
  });

  it("returns null when all segments have lowercase joining words (not name-shaped)", () => {
    // "Despesas com Pessoal" and "Impostos sobre Folha" both contain lowercase
    // joining words, so they fail the capitalised-name regex.
    const result = extractPersonNameFromRawPath(
      "Despesas com Pessoal > Impostos sobre Folha",
    );
    expect(result).toBeNull();
  });

  it("uses › separator", () => {
    const result = extractPersonNameFromRawPath("Pessoas > Bianca > Salário");
    expect(result).toBe("Bianca");
  });
});

describe("inferCompensationType", () => {
  it("matches salary keywords", () => {
    const result = inferCompensationType("Bianca - Salario", "Pessoas > Funcionarios > Bianca");
    expect(result?.compensationType).toBe("salary");
    expect(result?.categoryCode).toBe("PESS_FUNC_SAL");
  });

  it("matches alimentacao/transporte", () => {
    const result = inferCompensationType("Elisa - Alimentacao/Transporte", "");
    expect(result?.compensationType).toBe("benefit_food_transport");
    expect(result?.categoryCode).toBe("PESS_FUNC_BEN_ALT");
  });

  it("matches plano de saude", () => {
    const result = inferCompensationType("Marina - Plano de Saude", "");
    expect(result?.compensationType).toBe("health_plan");
    expect(result?.categoryCode).toBe("PESS_FUNC_BEN_SAU");
  });

  it("matches amil/odontologico", () => {
    const result = inferCompensationType("Rafael - Amil", "");
    expect(result?.compensationType).toBe("dental_plan");
    expect(result?.categoryCode).toBe("PESS_FUNC_BEN_ODO");
  });

  it("matches comissao", () => {
    const result = inferCompensationType("Camila - Comissao", "");
    expect(result?.compensationType).toBe("commission");
    expect(result?.categoryCode).toBe("PESS_FUNC_COM");
  });

  it("matches encargo/encargos", () => {
    const result = inferCompensationType("Encargos Folha", "");
    expect(result?.compensationType).toBe("payroll_charges");
    expect(result?.categoryCode).toBe("PESS_FUNC_ENC");
  });

  it("matches pro labore variations", () => {
    const r1 = inferCompensationType("Pro Labore", "");
    expect(r1?.compensationType).toBe("pro_labore");

    const r2 = inferCompensationType("Pró-labore Rafael", "");
    expect(r2?.compensationType).toBe("pro_labore");
  });

  it("matches distribuicao de lucros", () => {
    const result = inferCompensationType("Distribuicao de Lucros", "");
    expect(result?.compensationType).toBe("profit_distribution");
    expect(result?.categoryCode).toBe("DISTRIB");
  });

  it("returns null for non-people categories", () => {
    const result = inferCompensationType("Aluguel Escritorio", "Despesas Administrativas");
    expect(result).toBeNull();
  });

  it("returns null for travel expenses", () => {
    const result = inferCompensationType("Uber Paulistao", "Viagens");
    expect(result).toBeNull();
  });

  it("normalizes diacritics for matching", () => {
    const result = inferCompensationType("Otávio - Salário", "Pessoas > Funcionários");
    expect(result?.compensationType).toBe("salary");
  });
});
