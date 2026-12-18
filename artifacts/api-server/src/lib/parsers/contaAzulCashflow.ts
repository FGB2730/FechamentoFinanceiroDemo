import iconv from "iconv-lite";
import { parseCsv } from "./csv";
import { parseBrMoney, sumDecimalStrings } from "./brMoney";
import { parseMonthHeader, type YearMonth } from "./monthHeader";

export interface ParsedCategoryAmount {
  year: number;
  month: number;
  /** Decimal as string with dot separator and 2 fractional digits, e.g. "1234.56" or "-1234.56". */
  amount: string;
}

export interface ParsedCategoryRow {
  rawName: string;
  rawPath: string;
  normalizedName: string;
  amounts: ParsedCategoryAmount[];
}

export interface ParsedMonthlyTotal {
  year: number;
  month: number;
  /** Sum of inflows for the month. From "Total de Recebimentos" when present, else summed from leaves. */
  inflow: string;
  /** Sum of outflows (negative). From "Total de Pagamentos" when present, else summed from leaves. */
  outflow: string;
  /** Net = inflow + outflow. From "Geração de Caixa do Período" when present, else computed. */
  net: string;
  /** Closing balance. From "Saldo Final de Caixa". */
  saldoFinalCaixa: string | null;
  /** Opening balance. From "Saldo do Mês Anterior" or "Saldo Inicial de Caixa". */
  saldoInicialCaixa: string | null;
  /** True when the month had real movement (inflow or outflow non-zero). */
  hasMovement: boolean;
}

export interface ParsedCashflow {
  /** Months where there was actual movement (inflow or outflow != 0). */
  coveredPeriods: YearMonth[];
  /** Months present in the CSV header that had no movement (e.g. future months with carry-over balance). */
  excludedPeriods: YearMonth[];
  categories: ParsedCategoryRow[];
  monthlyTotals: ParsedMonthlyTotal[];
  warnings: string[];
}

/** Build the canonical raw_path used to deduplicate source categories. */
export function buildRawPath(parents: string[], name: string): string {
  return [...parents.map((p) => p.trim()), name.trim()].filter(Boolean).join(" > ");
}

/** Lowercase + strip diacritics + collapse whitespace. */
export function normalizeName(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

// ---------------------------------------------------------------------------
// Conta Azul "control" / summary row recognition.
// These rows MUST NOT be emitted as source categories and MUST NOT be summed
// into monthly totals.  They are either (a) the explicit control/total values
// we use directly for the monthly totals, or (b) carry-over balance lines, or
// (c) duplicate transfer summaries that are already represented by the
// individual "Transferência entre Bancos" leaf rows.
// ---------------------------------------------------------------------------
const SALDO_INICIAL_RX =
  /^(saldo\s+do\s+m[êe]s\s+anterior|saldo\s+inicial(?:\s+de\s+caixa)?)\b/i;
const SALDO_FINAL_RX = /^saldo\s+final(?:\s+de\s+caixa)?\b/i;
const TOTAL_RECEBIMENTOS_RX = /^total\s+de\s+recebimentos\b/i;
const TOTAL_PAGAMENTOS_RX = /^total\s+de\s+pagamentos\b/i;
const TOTAL_TRANSFERENCIAS_RX = /^total\s+de\s+transfer/i;
const TRANSF_RESUMO_RX = /^transfer[êe]ncia\s+de\s+(entrada|sa[íi]da)\b/i;
const GERACAO_RX = /^gera[çc][ãa]o\s+de\s+caixa\s+do\s+per[íi]odo\b/i;
const TOTAL_GENERIC_RX = /^(total|totais|sub-?total)\b/i;

function isSaldoInicial(name: string): boolean {
  return SALDO_INICIAL_RX.test(name);
}
function isSaldoFinal(name: string): boolean {
  return SALDO_FINAL_RX.test(name);
}
function isControlRow(name: string): boolean {
  return (
    TOTAL_RECEBIMENTOS_RX.test(name) ||
    TOTAL_PAGAMENTOS_RX.test(name) ||
    TOTAL_TRANSFERENCIAS_RX.test(name) ||
    TRANSF_RESUMO_RX.test(name) ||
    GERACAO_RX.test(name) ||
    TOTAL_GENERIC_RX.test(name) ||
    isSaldoInicial(name) ||
    isSaldoFinal(name)
  );
}

/** Counts leading spaces (or tab as 4 spaces). Used as a fallback hierarchy signal. */
function leadingIndent(s: string): number {
  let n = 0;
  for (const c of s) {
    if (c === " ") n += 1;
    else if (c === "\t") n += 4;
    else break;
  }
  return n;
}

interface RawRow {
  index: number;
  /** Raw category cell as it appeared, including indentation. */
  cellRaw: string;
  /** Trimmed name. */
  name: string;
  /** Indent value used as a fallback hierarchy signal. */
  indent: number;
  /** Cells after the category column, aligned to the month columns. */
  monthCells: string[];
}

function decode(buffer: Buffer): string {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return buffer.slice(3).toString("utf8");
  }
  try {
    const utf8 = buffer.toString("utf8");
    if (!utf8.includes("\ufffd")) return utf8;
  } catch {
    // ignore
  }
  return iconv.decode(buffer, "win1252");
}

function detectHeaderRow(
  rows: string[][],
): { headerIndex: number; categoryColIndex: number; monthColumns: { colIndex: number; ym: YearMonth }[] } | null {
  for (let r = 0; r < rows.length; r++) {
    const cells = rows[r]!;
    const matches: { colIndex: number; ym: YearMonth }[] = [];
    for (let c = 0; c < cells.length; c++) {
      const ym = parseMonthHeader(cells[c]);
      if (ym) matches.push({ colIndex: c, ym });
    }
    if (matches.length >= 1) {
      let categoryColIndex = 0;
      for (let c = 0; c < cells.length; c++) {
        const value = (cells[c] ?? "").trim();
        if (!value) continue;
        if (parseMonthHeader(cells[c])) break;
        categoryColIndex = c;
        break;
      }
      matches.sort((a, b) => a.colIndex - b.colIndex);
      return { headerIndex: r, categoryColIndex, monthColumns: matches };
    }
  }
  return null;
}

function buildRawRows(
  rows: string[][],
  headerIndex: number,
  categoryColIndex: number,
  monthColumns: { colIndex: number; ym: YearMonth }[],
): RawRow[] {
  const out: RawRow[] = [];
  for (let r = headerIndex + 1; r < rows.length; r++) {
    const row = rows[r]!;
    const rawCell = row[categoryColIndex] ?? "";
    const name = rawCell.trim();
    if (!name) continue;
    const monthCells = monthColumns.map((mc) => row[mc.colIndex] ?? "");
    out.push({
      index: r,
      cellRaw: rawCell,
      name,
      indent: leadingIndent(rawCell),
      monthCells,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Hierarchy / parent detection
// ---------------------------------------------------------------------------

interface SpanNode {
  rowIdx: number; // index into the rows[] passed to classify
  parents: string[]; // breadcrumb of ancestor names (excluding self)
  isLeaf: boolean;
}

function rowAmountsAsNumbers(r: RawRow, warnings: string[]): number[] {
  return r.monthCells.map((cell, i) => {
    try {
      const s = parseBrMoney(cell);
      return s == null ? 0 : parseFloat(s);
    } catch (e) {
      warnings.push(`Linha "${r.name}" coluna ${i + 1}: ${(e as Error).message}`);
      return 0;
    }
  });
}

function approxEquals(a: number[], b: number[], tol = 0.05): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > tol) return false;
  return true;
}

/**
 * Within a "section" (a contiguous list of non-control category rows), detect
 * parent/child relationships purely by value-equality:
 *   row R is a parent if there is a contiguous run of subsequent rows whose
 *   per-month sum (taking *each row's own value*, not its descendants') equals
 *   R's per-month value across every month.
 *
 * The classifier is recursive: candidate children are themselves classified,
 * which means a parent's children may themselves be parents (e.g. "Despesas
 * de Produtos Vendidos" → "Fornecedor" + "Ventus Equipamentos", and "Fornecedor" itself
 * groups 5 supplier leaves).  Memoized on (start,end) for tractable runtime.
 */
interface StructNode {
  rowIdx: number;
  children: StructNode[];
}

function buildStructure(amounts: number[][]): StructNode[] {
  const memo = new Map<string, StructNode[]>();
  function go(start: number, end: number): StructNode[] {
    const key = `${start}|${end}`;
    const hit = memo.get(key);
    if (hit) return hit;
    const result: StructNode[] = [];
    let i = start;
    while (i < end) {
      const me = amounts[i]!;
      const meIsZero = me.every((v) => Math.abs(v) < 0.005);
      let bestK = 0;
      let bestChildren: StructNode[] = [];
      // Prefer the LARGEST k that matches.  Some parents have a "shortcut"
      // shorter-k match because one of their immediate children equals a
      // partial sum (e.g. Despesas com Pessoas = Encargos + Remuneração both
      // by themselves and via [Encargos] + [Remuneração + 24 grandchildren]).
      // The longest match is the structurally-correct one because it pulls
      // in every descendant row.  We refuse to match an all-zero parent —
      // otherwise a zero-valued row would greedily swallow every following
      // zero-valued sibling.
      if (!meIsZero) {
        for (let k = 1; i + k < end; k++) {
          const candidate = go(i + 1, i + 1 + k);
          // Sum *top-level* row values only; any sub-parent already aggregates
          // its own kids, so summing only direct children avoids double-count.
          const sum = new Array(me.length).fill(0);
          for (const c of candidate) {
            const v = amounts[c.rowIdx]!;
            for (let m = 0; m < v.length; m++) sum[m] += v[m];
          }
          if (approxEquals(sum, me)) {
            bestK = k;
            bestChildren = candidate;
            // keep going — we want the LARGEST matching k.
          }
        }
      }
      result.push({ rowIdx: i, children: bestChildren });
      i += 1 + bestK;
    }
    memo.set(key, result);
    return result;
  }
  return go(0, amounts.length);
}

function classifyByValueMatch(rows: RawRow[], amounts: number[][]): SpanNode[] {
  const tree = buildStructure(amounts);
  const out: SpanNode[] = [];
  function walk(nodes: StructNode[], parents: string[]) {
    for (const n of nodes) {
      if (n.children.length > 0) {
        out.push({ rowIdx: n.rowIdx, parents, isLeaf: false });
        walk(n.children, [...parents, rows[n.rowIdx]!.name]);
      } else {
        out.push({ rowIdx: n.rowIdx, parents, isLeaf: true });
      }
    }
  }
  walk(tree, []);
  return out;
}

/**
 * Indent-based fallback: a row is a leaf if no following row before the next
 * sibling-or-shallower row has a strictly greater indent.  Walks all
 * ancestors when building rawPath.
 */
function classifyByIndent(rows: RawRow[]): SpanNode[] {
  const out: SpanNode[] = [];
  for (let i = 0; i < rows.length; i++) {
    const me = rows[i]!;
    let leaf = true;
    for (let j = i + 1; j < rows.length; j++) {
      const r = rows[j]!;
      if (r.indent > me.indent) {
        leaf = false;
        break;
      }
      if (r.indent <= me.indent) break;
    }
    const parents: string[] = [];
    let needLessThan = me.indent;
    for (let j = i - 1; j >= 0; j--) {
      const r = rows[j]!;
      if (r.indent < needLessThan) {
        parents.unshift(r.name);
        needLessThan = r.indent;
        if (needLessThan === 0) break;
      }
    }
    out.push({ rowIdx: i, parents, isLeaf: leaf });
  }
  return out;
}

export interface ParseInput {
  buffer: Buffer;
  filename?: string;
}

export function parseContaAzulCashflow(input: ParseInput): ParsedCashflow {
  const warnings: string[] = [];

  const text = decode(input.buffer);
  const sep = (text.split("\n", 1)[0] ?? "").includes(";") ? ";" : ",";
  const csv = parseCsv(text, sep);

  const headerInfo = detectHeaderRow(csv);
  if (!headerInfo) {
    throw new Error(
      "Não foi possível encontrar uma linha de cabeçalho com colunas de mês (ex.: JAN/2025).",
    );
  }
  const { headerIndex, categoryColIndex, monthColumns } = headerInfo;

  const rawRows = buildRawRows(csv, headerIndex, categoryColIndex, monthColumns);
  const ymKey = (ym: YearMonth) => `${ym.year}-${ym.month}`;

  // -------------------------------------------------------------------------
  // 1) Pull control rows out by exact-name matching.
  // -------------------------------------------------------------------------
  const controlValues = (rx: RegExp): Map<string, string> => {
    const map = new Map<string, string>();
    for (const r of rawRows) {
      if (!rx.test(r.name)) continue;
      for (let mi = 0; mi < monthColumns.length; mi++) {
        const cell = r.monthCells[mi];
        try {
          const v = parseBrMoney(cell);
          if (v != null) map.set(ymKey(monthColumns[mi]!.ym), v);
        } catch (e) {
          warnings.push(`Linha "${r.name}" coluna ${mi + 1}: ${(e as Error).message}`);
        }
      }
      // first match wins (CSV typically has only one)
      break;
    }
    return map;
  };

  const totalRecebimentos = controlValues(TOTAL_RECEBIMENTOS_RX);
  const totalPagamentos = controlValues(TOTAL_PAGAMENTOS_RX);
  const geracaoPeriodo = controlValues(GERACAO_RX);
  const saldoInicial = controlValues(SALDO_INICIAL_RX);
  const saldoFinal = controlValues(SALDO_FINAL_RX);

  // Only trust the explicit control rows when BOTH sides are present —
  // otherwise a renamed/missing row would silently zero one half of the
  // statement.  When only one is present we fall back to leaf aggregation.
  const hasExplicitTotals =
    totalRecebimentos.size > 0 && totalPagamentos.size > 0;

  // -------------------------------------------------------------------------
  // 2) Build category sections (everything except control rows).
  // -------------------------------------------------------------------------
  const categoryRows = rawRows.filter((r) => !isControlRow(r.name));
  const hasIndentedRows = categoryRows.some((r) => r.indent > 0);

  let spans: SpanNode[];
  if (hasIndentedRows) {
    spans = classifyByIndent(categoryRows);
  } else {
    const amounts = categoryRows.map((r) => rowAmountsAsNumbers(r, warnings));
    spans = classifyByValueMatch(categoryRows, amounts);
  }

  // -------------------------------------------------------------------------
  // 3) Emit only leaf categories (parents are skipped to avoid double counts).
  // -------------------------------------------------------------------------
  const categoriesMap = new Map<string, ParsedCategoryRow>();
  for (const span of spans) {
    if (!span.isLeaf) continue;
    const r = categoryRows[span.rowIdx]!;
    const rawPath = buildRawPath(span.parents, r.name);
    const normalized = normalizeName(r.name);
    const key = `${rawPath}|${normalized}`;
    const entry = categoriesMap.get(key) ?? {
      rawName: r.name,
      rawPath,
      normalizedName: normalized,
      amounts: [] as ParsedCategoryAmount[],
    };
    for (let mi = 0; mi < monthColumns.length; mi++) {
      let amount: string | null = null;
      try {
        amount = parseBrMoney(r.monthCells[mi]);
      } catch (e) {
        warnings.push(`Linha "${r.name}" coluna ${mi + 1}: ${(e as Error).message}`);
        continue;
      }
      if (amount == null || amount === "0.00") continue;
      const ym = monthColumns[mi]!.ym;
      entry.amounts.push({ year: ym.year, month: ym.month, amount });
    }
    if (entry.amounts.length > 0) categoriesMap.set(key, entry);
  }
  const categories = [...categoriesMap.values()];

  // -------------------------------------------------------------------------
  // 4) Build monthly totals.
  //    Prefer the explicit control rows; fall back to category aggregation.
  // -------------------------------------------------------------------------
  const totalsMap = new Map<string, ParsedMonthlyTotal>();
  for (const ym of monthColumns.map((c) => c.ym)) {
    totalsMap.set(ymKey(ym), {
      year: ym.year,
      month: ym.month,
      inflow: "0.00",
      outflow: "0.00",
      net: "0.00",
      saldoFinalCaixa: saldoFinal.get(ymKey(ym)) ?? null,
      saldoInicialCaixa: saldoInicial.get(ymKey(ym)) ?? null,
      hasMovement: false,
    });
  }

  if (hasExplicitTotals) {
    for (const t of totalsMap.values()) {
      const k = ymKey({ year: t.year, month: t.month });
      t.inflow = totalRecebimentos.get(k) ?? "0.00";
      t.outflow = totalPagamentos.get(k) ?? "0.00";
      const explicitNet = geracaoPeriodo.get(k);
      t.net = explicitNet ?? sumDecimalStrings([t.inflow, t.outflow]);
    }
  } else {
    for (const cat of categories) {
      for (const a of cat.amounts) {
        const slot = totalsMap.get(`${a.year}-${a.month}`);
        if (!slot) continue;
        if (a.amount.startsWith("-")) {
          slot.outflow = sumDecimalStrings([slot.outflow, a.amount]);
        } else {
          slot.inflow = sumDecimalStrings([slot.inflow, a.amount]);
        }
      }
    }
    for (const t of totalsMap.values()) {
      t.net = sumDecimalStrings([t.inflow, t.outflow]);
    }
  }

  for (const t of totalsMap.values()) {
    t.hasMovement = t.inflow !== "0.00" || t.outflow !== "0.00";
  }

  // -------------------------------------------------------------------------
  // 5) Covered vs excluded periods + warnings.
  // -------------------------------------------------------------------------
  const coveredPeriods: YearMonth[] = [];
  const excludedPeriods: YearMonth[] = [];
  for (const c of monthColumns) {
    const t = totalsMap.get(ymKey(c.ym))!;
    if (t.hasMovement) coveredPeriods.push(c.ym);
    else excludedPeriods.push(c.ym);
  }
  const lastMovementColumn = monthColumns.reduce(
    (last, column, index) => (totalsMap.get(ymKey(column.ym))!.hasMovement ? index : last),
    -1,
  );
  for (const ym of excludedPeriods) {
    const columnIndex = monthColumns.findIndex(
      (column) => column.ym.year === ym.year && column.ym.month === ym.month,
    );
    if (columnIndex > lastMovementColumn) continue;
    const t = totalsMap.get(ymKey(ym))!;
    if (t.saldoFinalCaixa && t.saldoFinalCaixa !== "0.00") {
      warnings.push(
        `Mês ${String(ym.month).padStart(2, "0")}/${ym.year}: sem movimentação, mas o saldo final (R$ ${t.saldoFinalCaixa}) está sendo carregado.`,
      );
    }
  }

  // Business rule: rows whose name matches "Receita(s) a Identificar" keep
  // their original source category in the import (auditability), but raise a
  // data-quality warning so the operator knows the managerial mapping should
  // default to Vendas.  We only warn when the row carries movement in a
  // covered month — empty "Receita a Identificar" rows are silently ignored.
  const RECEITA_IDENTIFICAR_RX = /^receitas?\s+a\s+identificar\b/i;
  const coveredKeys = new Set(coveredPeriods.map(ymKey));
  for (const cat of categories) {
    if (!RECEITA_IDENTIFICAR_RX.test(cat.rawName)) continue;
    const movementInCovered = cat.amounts.some(
      (a) => coveredKeys.has(`${a.year}-${a.month}`) && a.amount !== "0.00",
    );
    if (movementInCovered) {
      warnings.push(
        `Há valores em "${cat.rawName}". Para fins gerenciais, o sistema sugerirá classificar como Vendas. Recomenda-se corrigir a classificação no Conta Azul antes do fechamento definitivo.`,
      );
    }
  }

  return {
    coveredPeriods,
    excludedPeriods,
    categories,
    monthlyTotals: [...totalsMap.values()],
    warnings,
  };
}
