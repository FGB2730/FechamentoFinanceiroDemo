import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx";
import { parseContaAzulReceivables } from "../src/lib/parsers/contaAzulReceivables";

function buildXlsx(rows: (string | number | null)[][]): Buffer {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, "Contas a Receber");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

function buildXls(rows: (string | number | null)[][]): Buffer {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, "Contas a Receber");
  return XLSX.write(wb, { type: "buffer", bookType: "biff8" }) as Buffer;
}

describe("parseContaAzulReceivables", () => {
  it("parses a typical Conta Azul export", () => {
    const buf = buildXlsx([
      ["Relatório de Contas a Receber"],
      [],
      [
        "Cliente",
        "CNPJ",
        "Vencimento",
        "Valor",
        "Valor em aberto",
        "Situação",
        "Forma de pagamento",
        "Conta bancária",
        "Nota Fiscal",
        "Categoria",
      ],
      [
        "ACME LTDA",
        "12.345.678/0001-99",
        "15/06/2026",
        "1.234,56",
        "1.234,56",
        "Em aberto",
        "Boleto",
        "Itaú 1234",
        "NF-001",
        "Receita Operacional",
      ],
      [
        "Beta SA",
        null,
        "01/05/2026",
        "5000,00",
        "5000,00",
        "Atrasado",
        "Pix",
        "Banco Alfa 5678",
        "NF-002",
        null,
      ],
      [
        "Gamma ME",
        null,
        "30/04/2026",
        "750,00",
        "0,00",
        "Pago",
        null,
        null,
        null,
        null,
      ],
    ]);
    const out = parseContaAzulReceivables({ buffer: buf, filename: "rel.xlsx" });
    expect(out.rows).toHaveLength(3);
    expect(out.rows[0]).toMatchObject({
      clientName: "ACME LTDA",
      clientCnpj: "12.345.678/0001-99",
      dueDate: "2026-06-15",
      originalAmount: "1234.56",
      openAmount: "1234.56",
      status: "em_aberto",
      paymentMethod: "Boleto",
      bankAccount: "Itaú 1234",
      invoiceNumber: "NF-001",
      category: "Receita Operacional",
    });
    expect(out.rows[1]?.status).toBe("atrasado");
    expect(out.rows[2]?.status).toBe("pago");
    expect(out.detectedColumns.clientName).toBe("Cliente");
    expect(out.detectedColumns.dueDate).toBe("Vencimento");
  });

  it("rejects when required columns are missing", () => {
    const buf = buildXlsx([
      ["Cliente", "Forma de pagamento"],
      ["X", "Boleto"],
    ]);
    expect(() =>
      parseContaAzulReceivables({ buffer: buf, filename: "x.xlsx" }),
    ).toThrowError(/Colunas obrigatórias ausentes/i);
  });

  it("rejects non-xls/xlsx files", () => {
    expect(() =>
      parseContaAzulReceivables({ buffer: Buffer.from("hi"), filename: "x.csv" }),
    ).toThrowError(/\.xls ou \.xlsx/i);
  });

  it("warns on bad rows but keeps valid ones", () => {
    const buf = buildXlsx([
      ["Cliente", "Vencimento", "Valor"],
      ["OK", "10/06/2026", "100,00"],
      ["BAD", "not-a-date", "200,00"],
      ["", "10/07/2026", "50,00"], // missing client → skipped
    ]);
    const out = parseContaAzulReceivables({ buffer: buf, filename: "x.xlsx" });
    expect(out.rows.map((r) => r.clientName)).toEqual(["OK"]);
    expect(out.warnings.some((w) => /BAD|ignorada/i.test(w))).toBe(true);
  });

  it("parses Excel serial date cells (no string formatting)", () => {
    // 46188 = 2026-06-15 in Excel-1900 epoch (1899-12-30).
    const buf = buildXlsx([
      ["Cliente", "Vencimento", "Valor"],
      ["ACME", 46188, "1500,00"],
    ]);
    const out = parseContaAzulReceivables({ buffer: buf, filename: "x.xlsx" });
    expect(out.rows[0]?.dueDate).toBe("2026-06-15");
  });

  it("parses legacy .xls (BIFF8) format", () => {
    const buf = buildXls([
      ["Cliente", "Vencimento", "Valor"],
      ["LegacyCo", "10/05/2026", "200,00"],
    ]);
    const out = parseContaAzulReceivables({ buffer: buf, filename: "x.xls" });
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]?.clientName).toBe("LegacyCo");
    expect(out.rows[0]?.originalAmount).toBe("200.00");
  });

  it("parses the real Conta Azul header set (32-col export)", () => {
    // Mirrors the real export: principal-only "Valor da parcela em aberto"
    // and total "Valor total da parcela em aberto" coexist; total wins.
    const buf = buildXlsx([
      [
        "Identificador do cliente",
        "Nome do cliente",
        "Código de referência",
        "Data de competência",
        "Data de vencimento",
        "Data prevista",
        "Descrição",
        "Origem do lançamento",
        "Situação",
        "Valor original da parcela (R$)",
        "Forma de recebimento",
        "Valor da parcela em aberto (R$)",
        "Valor total da parcela em aberto (R$)",
        "Conta bancária",
        "Nota fiscal",
        "Categoria 1",
        "Valor na Categoria 1",
      ],
      [
        "ID-1",
        "INSTITUTO DE QUIMICA",
        "REF-001",
        "01/05/2026",
        "15/05/2026",
        "15/05/2026",
        "Mensalidade",
        "Manual",
        "Em aberto",
        "27000,00",
        "Boleto bancário",
        "27000,00",
        "27010,00",
        "Banco Alfa",
        "NF-100",
        "Receita Operacional",
        "27010,00",
      ],
    ]);
    const out = parseContaAzulReceivables({ buffer: buf, filename: "real.xlsx" });
    expect(out.rows).toHaveLength(1);
    const r = out.rows[0]!;
    expect(r.clientName).toBe("INSTITUTO DE QUIMICA");
    expect(r.referenceCode).toBe("REF-001");
    expect(r.originalAmount).toBe("27000.00");
    expect(r.openAmount).toBe("27010.00"); // "Valor total da parcela em aberto" wins
    expect(r.dueDate).toBe("2026-05-15");
    expect(r.competenceDate).toBe("2026-05-01");
    expect(r.paymentMethod).toBe("Boleto bancário");
    expect(r.bankAccount).toBe("Banco Alfa");
    expect(r.invoiceNumber).toBe("NF-100");
    expect(r.category).toBe("Receita Operacional");
    expect(out.detectedColumns.openAmount).toBe("Valor total da parcela em aberto (R$)");
    expect(out.detectedColumns.originalAmount).toBe("Valor original da parcela (R$)");
    expect(out.detectedColumns.paymentMethod).toBe("Forma de recebimento");
  });

  it("falls back open=original when no 'Valor em aberto' column", () => {
    const buf = buildXlsx([
      ["Cliente", "Vencimento", "Valor"],
      ["ACME", "15/06/2026", "300,00"],
    ]);
    const out = parseContaAzulReceivables({ buffer: buf, filename: "x.xlsx" });
    expect(out.rows[0]?.openAmount).toBe("300.00");
  });
});
