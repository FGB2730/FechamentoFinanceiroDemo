import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import iconv from "iconv-lite";
import {
  parseContaAzulCashflow,
  buildRawPath,
  normalizeName,
} from "../src/lib/parsers/contaAzulCashflow";

// ---------------------------------------------------------------------------
// Synthetic indented sample (legacy backward-compat path).
// ---------------------------------------------------------------------------
const SAMPLE = [
  "Categoria;JAN/2025;FEV/2025;MAR/2025",
  "Saldo Inicial de Caixa;1.000,00;2.000,00;3.000,00",
  "Receitas;5.000,00;6.000,00;7.000,00",
  "  Vendas;3.000,00;4.000,00;5.000,00",
  "    Produto A;1.000,00;2.000,00;2.500,00",
  "    Produto B;2.000,00;2.000,00;2.500,00",
  "  Serviços;2.000,00;2.000,00;2.000,00",
  "Despesas;-3.000,00;-2.000,00;-1.500,00",
  "  Aluguel;-1.500,00;-1.500,00;-1.500,00",
  "  Folha;-1.500,00;-500,00;0,00",
  "Total;2.000,00;4.000,00;5.500,00",
  "Saldo Final de Caixa;3.000,00;6.000,00;11.500,00",
].join("\r\n");

function bufferOf(s: string, encoding: "win1252" | "utf8" = "win1252"): Buffer {
  return encoding === "utf8" ? Buffer.from(s, "utf8") : iconv.encode(s, "win1252");
}

describe("buildRawPath / normalizeName", () => {
  it("joins parents with ' > ' and trims", () => {
    expect(buildRawPath(["Receitas", " Vendas "], "Produto A")).toBe(
      "Receitas > Vendas > Produto A",
    );
    expect(buildRawPath([], "Solo")).toBe("Solo");
  });
  it("normalizes diacritics and case", () => {
    expect(normalizeName("Serviços")).toBe("servicos");
    expect(normalizeName("  ALUGUEL  ")).toBe("aluguel");
  });
});

describe("parseContaAzulCashflow — synthetic indented sample", () => {
  it("detects month columns and treats months with movement as covered", () => {
    const r = parseContaAzulCashflow({ buffer: bufferOf(SAMPLE) });
    expect(r.coveredPeriods).toEqual([
      { year: 2025, month: 1 },
      { year: 2025, month: 2 },
      { year: 2025, month: 3 },
    ]);
    expect(r.excludedPeriods).toEqual([]);
  });

  it("emits only leaf categories with hierarchical raw_path and skips Total/Saldo", () => {
    const r = parseContaAzulCashflow({ buffer: bufferOf(SAMPLE) });
    const paths = r.categories.map((c) => c.rawPath).sort();
    expect(paths).toEqual(
      [
        "Receitas > Vendas > Produto A",
        "Receitas > Vendas > Produto B",
        "Receitas > Serviços",
        "Despesas > Aluguel",
        "Despesas > Folha",
      ].sort(),
    );
  });

  it("computes monthly totals from leaves when no Total de Recebimentos/Pagamentos rows are present", () => {
    const r = parseContaAzulCashflow({ buffer: bufferOf(SAMPLE) });
    const jan = r.monthlyTotals.find((t) => t.month === 1)!;
    expect(jan.inflow).toBe("5000.00");
    expect(jan.outflow).toBe("-3000.00");
    expect(jan.net).toBe("2000.00");
    expect(jan.saldoFinalCaixa).toBe("3000.00");
    expect(jan.saldoInicialCaixa).toBe("1000.00");
    expect(jan.hasMovement).toBe(true);
  });

  it("skips zero-valued cells when emitting amounts", () => {
    const r = parseContaAzulCashflow({ buffer: bufferOf(SAMPLE) });
    const folha = r.categories.find((c) => c.rawPath.endsWith("Folha"))!;
    expect(folha.amounts.length).toBe(2);
    expect(folha.amounts.map((a) => a.month)).toEqual([1, 2]);
  });

  it("handles UTF-8 input as well as Windows-1252", () => {
    const r = parseContaAzulCashflow({ buffer: bufferOf(SAMPLE, "utf8") });
    const servicos = r.categories.find((c) => c.rawName === "Serviços");
    expect(servicos).toBeDefined();
  });

  it("walks all ancestors when building rawPath for deeply nested rows", () => {
    const deep = [
      "Categoria;JAN/2025",
      "Receitas;100,00",
      "  Vendas;100,00",
      "    Linha A;50,00",
      "      Sublinha A1;30,00",
      "        Folha SKU-1;30,00",
    ].join("\r\n");
    const r = parseContaAzulCashflow({ buffer: bufferOf(deep) });
    expect(r.categories.map((c) => c.rawPath)).toEqual([
      "Receitas > Vendas > Linha A > Sublinha A1 > Folha SKU-1",
    ]);
  });

  it("throws a clear pt-BR error when the file has no month-header row", () => {
    expect(() =>
      parseContaAzulCashflow({ buffer: bufferOf("foo;bar\n1;2", "utf8") }),
    ).toThrow(/cabeçalho/i);
  });
});

// ---------------------------------------------------------------------------
// Synthetic Conta Azul CSV (flat layout, no indentation). Validates that totals
// come from control rows ("Total de Recebimentos", etc.), that parent rows
// are not double-counted, and that empty future months are excluded.
// ---------------------------------------------------------------------------
describe("parseContaAzulCashflow — synthetic Conta Azul flat export", () => {
  const buf = readFileSync(join(__dirname, "fixtures/fluxo_caixa_demo.csv"));
  const r = parseContaAzulCashflow({ buffer: buf });

  it("derives covered periods from movement, not from carry-over balances", () => {
    expect(r.coveredPeriods).toEqual([
      { year: 2026, month: 1 },
      { year: 2026, month: 2 },
      { year: 2026, month: 3 },
      { year: 2026, month: 4 },
    ]);
    expect(r.excludedPeriods.map((p) => p.month)).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it("monthly totals match the explicit Conta Azul control rows", () => {
    const by = (m: number) => r.monthlyTotals.find((t) => t.month === m)!;

    expect(by(1)).toMatchObject({
      inflow: "212550.00",
      outflow: "-187875.00",
      net: "24675.00",
      saldoFinalCaixa: "69675.00",
      saldoInicialCaixa: "45000.00",
      hasMovement: true,
    });
    expect(by(2)).toMatchObject({
      inflow: "187720.00",
      outflow: "-161850.00",
      net: "25870.00",
      saldoFinalCaixa: "95545.00",
    });
    expect(by(3)).toMatchObject({
      inflow: "226000.00",
      outflow: "-220770.00",
      net: "5230.00",
      saldoFinalCaixa: "100775.00",
    });
    expect(by(4)).toMatchObject({
      inflow: "216940.00",
      outflow: "-185360.00",
      net: "31580.00",
      saldoFinalCaixa: "132355.00",
    });

    // May–Dec: zero movement, balance carried over.
    for (const m of [5, 6, 7, 8, 9, 10, 11, 12]) {
      const t = by(m);
      expect(t.hasMovement).toBe(false);
      expect(t.inflow).toBe("0.00");
      expect(t.outflow).toBe("0.00");
    }
  });

  it("detects parent/subtotal rows and emits only leaf categories", () => {
    const paths = new Set(r.categories.map((c) => c.rawPath));

    // Parent group rows must NOT appear as standalone categories.
    expect(paths.has("Despesas Administrativas")).toBe(false);
    expect(paths.has("Despesas com Pessoas")).toBe(false);
    expect(paths.has("Despesas de Produtos Vendidos")).toBe(false);
    expect(paths.has("Insvestimentos")).toBe(false);
    expect(paths.has("Recebimento de Vendas")).toBe(false);
    expect(paths.has("Outras Entradas")).toBe(false);
    expect(paths.has("Receitas Financeiras")).toBe(false);
    expect(paths.has("Fornecedor")).toBe(false);

    // Sub-parent rows must be classified as parents, not as leaves.
    expect(paths.has("Despesas com Pessoas > Remuneração Funcionários")).toBe(false);
    expect(paths.has("Despesas de Serviços > Viagens")).toBe(false);
    expect(paths.has("Investimentos Imobilizado > Veículos")).toBe(false);
    expect(paths.has("Investimentos Imobilizado > Equipamentos")).toBe(false);

    // Their children are emitted with the parent in the rawPath.
    expect(paths.has("Despesas Administrativas > Aluguel")).toBe(true);
    expect(paths.has("Despesas Administrativas > Internet")).toBe(true);
    expect(paths.has("Insvestimentos > Resgate Aplicação")).toBe(true);
    expect(paths.has("Recebimento de Vendas > Vendas")).toBe(true);
    expect(paths.has("Despesas de Produtos Vendidos > Fornecedor > Ar Limpo Componentes")).toBe(true);
    expect(paths.has("Despesas de Produtos Vendidos > Fornecedor > Exaustores Aurora")).toBe(true);
    expect(paths.has("Despesas de Produtos Vendidos > Ventus Equipamentos")).toBe(true);

    // Travel leaves keep the full Despesas de Serviços > Viagens > … path.
    for (const leaf of [
      "Alimentação",
      "Hospedagem",
      "Combustível",
      "Passagens Aéreas",
      "Sem Parar / Pedágio",
      "Taxi/ Uber",
      "Estacionamento",
      "Aluguel Carro",
    ]) {
      expect(paths.has(`Despesas de Serviços > Viagens > ${leaf}`)).toBe(true);
    }

    // People-expense leaves keep the full Pessoas > Remuneração Funcionários > … path.
    for (const leaf of [
      "Bianca - Salário",
      "Marina - Pro Labore",
      "Marina - Distribuição de Lucros",
      "Rafael - Distribuição de Lucros",
      "Plano de Saúde",
      "Odontológico",
    ]) {
      expect(paths.has(`Despesas com Pessoas > Remuneração Funcionários > ${leaf}`)).toBe(true);
    }

    // Vehicle leaves keep the full Investimentos Imobilizado > Veículos > … path.
    for (const leaf of [
      "Aquisição - Veículos",
      "Revisão/ Manutenção - Veículos",
      "Seguro - Veículos",
      "Infração",
    ]) {
      expect(paths.has(`Investimentos Imobilizado > Veículos > ${leaf}`)).toBe(true);
    }
  });

  it("emits exactly 37 mappable leaf categories for this synthetic file", () => {
    expect(r.categories).toHaveLength(37);
  });

  it("does not emit Receitas a Identificar when it has no movement in covered months", () => {
    const names = r.categories.map((c) => c.rawName.toLowerCase());
    expect(names.some((n) => /receitas?\s+a\s+identificar/.test(n))).toBe(false);
    expect(r.warnings.some((w) => /receitas?\s+a\s+identificar/i.test(w))).toBe(false);
  });

  it("normalizes Elisa's double-space rawName for deduplication", () => {
    const elisa = r.categories.find((c) => c.rawName.startsWith("Elisa") && c.rawName.includes("Alimenta"));
    expect(elisa).toBeDefined();
    expect(elisa!.rawName).toBe("Elisa  - Alimentação/Transporte");
    expect(elisa!.normalizedName).toBe("elisa - alimentacao/transporte");
  });

  it("excludes Conta Azul control / transfer-summary rows entirely", () => {
    const names = new Set(r.categories.map((c) => c.rawName));
    for (const banned of [
      "Total de Recebimentos",
      "Total de Pagamentos",
      "Geração de Caixa do Período",
      "Saldo do Mês Anterior",
      "Saldo Final de Caixa",
      "Total de Transferências",
      "Transferência de Entrada",
      "Transferência de Saída",
    ]) {
      expect(names.has(banned)).toBe(false);
    }
  });

  it("treats post-movement balance carry-over as header padding without warning", () => {
    expect(r.warnings.some((w) => /sem movimenta/i.test(w))).toBe(false);
  });
});
