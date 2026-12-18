import * as XLSX from "xlsx";
import { parseBrMoney } from "./brMoney";
import { parseBrDate, parseBrDateOrSerial } from "./brDate";
import type { ReceivableStatus } from "@workspace/db";

export interface ParsedReceivableRow {
  clientName: string;
  clientCnpj: string | null;
  referenceCode: string | null;
  competenceDate: string | null;
  dueDate: string | null;
  predictedDate: string | null;
  description: string | null;
  status: ReceivableStatus;
  rawStatus: string | null;
  originalAmount: string;
  openAmount: string;
  paymentMethod: string | null;
  bankAccount: string | null;
  invoiceNumber: string | null;
  category: string | null;
}

export interface ParsedReceivables {
  rows: ParsedReceivableRow[];
  warnings: string[];
  detectedColumns: Record<string, string>; // canonical -> raw header
  sheetName: string;
}

/**
 * Maps canonical field name → list of accepted header aliases (case-insensitive,
 * accent-insensitive). Order matters: the first match wins per column.
 */
const HEADER_ALIASES: Record<keyof ParsedReceivableRow, string[]> = {
  clientName: ["nome do cliente", "cliente", "razao social", "fornecedor cliente"],
  clientCnpj: ["cnpj", "cnpj cpf", "cpf cnpj", "documento", "cpf"],
  referenceCode: [
    "codigo de referencia",
    "codigo",
    "referencia",
    "ref",
    "identificador do cliente",
    "id",
  ],
  competenceDate: ["data de competencia", "competencia", "data competencia"],
  dueDate: ["data de vencimento", "vencimento", "data vencimento"],
  predictedDate: ["data prevista", "previsao de pagamento", "data de previsao", "previsao"],
  description: ["descricao", "historico", "detalhes", "observacao", "observacoes"],
  status: ["situacao", "status"],
  rawStatus: [], // populated as a copy of status raw cell
  // Order matters: more specific Conta Azul headers come first so they win
  // over the generic "valor" fallback used by older / simpler exports.
  originalAmount: [
    "valor original da parcela r",
    "valor original da parcela",
    "valor original",
    "valor bruto",
    "valor total",
    "valor",
    "total",
  ],
  // For the real Conta Azul export, the canonical "in-flight open balance"
  // (what the company is still owed including fees/discount forecasts) is
  // "Valor total da parcela em aberto (R$)". The simpler
  // "Valor da parcela em aberto (R$)" is the principal-only variant — used as
  // fallback. Older exports use generic "Valor em aberto" / "Saldo".
  openAmount: [
    "valor total da parcela em aberto r",
    "valor total da parcela em aberto",
    "valor da parcela em aberto r",
    "valor da parcela em aberto",
    "valor em aberto",
    "saldo em aberto",
    "saldo",
    "valor a receber",
    "a receber",
    "em aberto",
  ],
  paymentMethod: [
    "forma de recebimento",
    "forma de pagamento",
    "meio de pagamento",
    "forma pagamento",
  ],
  bankAccount: ["conta bancaria", "conta", "conta de recebimento", "banco"],
  invoiceNumber: ["nota fiscal", "nf", "numero da nota", "numero da nf", "numero nota"],
  category: [
    "categoria 1",
    "categoria",
    "categoria financeira",
    "centro de custo",
    "categoria 2",
  ],
};

/** REQUIRED columns. If any of these is missing the file is rejected. */
const REQUIRED_COLUMNS: Array<keyof ParsedReceivableRow> = [
  "clientName",
  "dueDate",
  "originalAmount",
];

function normalize(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function classifyStatus(raw: string | null): ReceivableStatus {
  if (!raw) return "em_aberto";
  const n = normalize(raw);
  if (n.includes("pago") || n.includes("recebido") || n.includes("liquidado")) return "pago";
  if (n.includes("atras") || n.includes("vencid")) return "atrasado";
  return "em_aberto";
}

function pickHeaderRow(rows: unknown[][]): { headerIndex: number; headers: string[] } {
  // Find the first row that contains at least 4 non-empty string cells AND
  // matches at least one known header alias. Conta Azul exports often have
  // banner rows above the actual table.
  const aliasSet = new Set<string>();
  for (const aliases of Object.values(HEADER_ALIASES)) for (const a of aliases) aliasSet.add(a);

  for (let i = 0; i < Math.min(rows.length, 25); i++) {
    const row = rows[i] ?? [];
    const cells = row.map((c) => (c == null ? "" : String(c)));
    const nonEmpty = cells.filter((c) => c.trim() !== "").length;
    if (nonEmpty < 2) continue;
    const normalized = cells.map(normalize);
    const matches = normalized.filter((n) => aliasSet.has(n)).length;
    if (matches >= 1) return { headerIndex: i, headers: cells };
  }
  // Fallback: assume first non-empty row is the header.
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] ?? [];
    const cells = row.map((c) => (c == null ? "" : String(c)));
    if (cells.filter((c) => c.trim() !== "").length >= 2) {
      return { headerIndex: i, headers: cells };
    }
  }
  throw new Error(
    "Não foi possível encontrar a linha de cabeçalho na planilha. Verifique se o arquivo é uma exportação de contas a receber do Conta Azul.",
  );
}

function buildColumnMap(headers: string[]): {
  byField: Record<string, number>;
  detected: Record<string, string>;
} {
  const normalizedHeaders = headers.map((h) => normalize(h));
  const byField: Record<string, number> = {};
  const detected: Record<string, string> = {};
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    if (field === "rawStatus") continue;
    for (const alias of aliases) {
      const idx = normalizedHeaders.indexOf(alias);
      if (idx >= 0) {
        byField[field] = idx;
        detected[field] = headers[idx]!;
        break;
      }
    }
  }
  return { byField, detected };
}

function cellAt(row: unknown[], index: number | undefined): unknown {
  if (index == null) return null;
  const v = row[index];
  return v == null || v === "" ? null : v;
}

function asString(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
}

export function parseContaAzulReceivables(opts: {
  buffer: Buffer | Uint8Array;
  filename: string;
}): ParsedReceivables {
  const { buffer, filename } = opts;
  const lower = filename.toLowerCase();
  if (!lower.endsWith(".xls") && !lower.endsWith(".xlsx")) {
    throw new Error("Apenas arquivos .xls ou .xlsx são aceitos para contas a receber.");
  }

  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(buffer, { type: "buffer", cellDates: false, raw: true });
  } catch (err) {
    throw new Error(
      `Falha ao abrir a planilha (${(err as Error).message}). Verifique se o arquivo não está corrompido.`,
    );
  }
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) throw new Error("A planilha não contém abas.");
  const sheet = workbook.Sheets[sheetName]!;
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: null,
    blankrows: false,
  });

  if (matrix.length === 0) throw new Error("A planilha está vazia.");

  const { headerIndex, headers } = pickHeaderRow(matrix);
  const { byField, detected } = buildColumnMap(headers);

  // Validate required columns
  const missing = REQUIRED_COLUMNS.filter((c) => byField[c] == null);
  if (missing.length) {
    const missingPt = missing
      .map((m) => HEADER_ALIASES[m]?.[0] ?? m)
      .join(", ");
    throw new Error(
      `Colunas obrigatórias ausentes na planilha: ${missingPt}. Verifique se exportou o relatório completo de contas a receber do Conta Azul.`,
    );
  }

  const warnings: string[] = [];
  const rows: ParsedReceivableRow[] = [];
  let skipped = 0;

  for (let i = headerIndex + 1; i < matrix.length; i++) {
    const row = matrix[i] ?? [];
    const clientNameRaw = asString(cellAt(row, byField.clientName));
    if (!clientNameRaw) {
      skipped += 1;
      continue;
    }
    let originalAmount: string;
    let openAmount: string;
    let dueDate: string | null;
    let competenceDate: string | null = null;
    let predictedDate: string | null = null;
    try {
      const origRaw = cellAt(row, byField.originalAmount);
      const parsedOrig = parseBrMoney(typeof origRaw === "number" ? String(origRaw) : (origRaw as string | null));
      if (parsedOrig == null) {
        skipped += 1;
        warnings.push(`Linha ${i + 1}: valor original ausente — linha ignorada.`);
        continue;
      }
      originalAmount = parsedOrig;

      const openIdx = byField.openAmount;
      const openRaw = openIdx != null ? cellAt(row, openIdx) : null;
      const parsedOpen = openRaw != null
        ? parseBrMoney(typeof openRaw === "number" ? String(openRaw) : (openRaw as string | null))
        : null;
      openAmount = parsedOpen ?? originalAmount;

      const dueRaw = cellAt(row, byField.dueDate);
      dueDate = parseBrDateOrSerial(dueRaw as string | number | null);

      if (byField.competenceDate != null) {
        const c = cellAt(row, byField.competenceDate);
        competenceDate = parseBrDateOrSerial(c as string | number | null);
      }
      if (byField.predictedDate != null) {
        const p = cellAt(row, byField.predictedDate);
        predictedDate = parseBrDateOrSerial(p as string | number | null);
      }
    } catch (err) {
      skipped += 1;
      warnings.push(`Linha ${i + 1}: ${(err as Error).message} — linha ignorada.`);
      continue;
    }

    const rawStatus = asString(cellAt(row, byField.status));

    rows.push({
      clientName: clientNameRaw,
      clientCnpj: asString(cellAt(row, byField.clientCnpj)),
      referenceCode: asString(cellAt(row, byField.referenceCode)),
      competenceDate,
      dueDate,
      predictedDate,
      description: asString(cellAt(row, byField.description)),
      status: classifyStatus(rawStatus),
      rawStatus,
      originalAmount,
      openAmount,
      paymentMethod: asString(cellAt(row, byField.paymentMethod)),
      bankAccount: asString(cellAt(row, byField.bankAccount)),
      invoiceNumber: asString(cellAt(row, byField.invoiceNumber)),
      category: asString(cellAt(row, byField.category)),
    });
  }

  if (skipped > 0) {
    warnings.unshift(`${skipped} linha(s) ignorada(s) por falta de dados obrigatórios.`);
  }
  if (rows.length === 0) {
    throw new Error("Nenhuma linha válida foi encontrada após o cabeçalho. Verifique o arquivo.");
  }

  return { rows, warnings, detectedColumns: detected, sheetName };
}

// Re-export for tests/consumers
export { parseBrDate };
