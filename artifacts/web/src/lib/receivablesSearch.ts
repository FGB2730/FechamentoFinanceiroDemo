/**
 * Pure search predicate for the receivables table.
 *
 * Matches by invoice number (NF / referenceCode), client name, or open amount.
 * Description is intentionally excluded — it added noise for operators
 * whose primary lookup key is the NF.
 *
 * Normalisation: lower-case + NFD decomposition so accented characters
 * (e.g. "José" matches "jose") work without a library.
 */
export function normalizeSearch(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export interface ReceivableSearchFields {
  clientName: string;
  invoiceNumber?: string | null;
  referenceCode?: string | null;
  openAmount?: string | null;
}

type AmountFilter =
  | { kind: "exact"; value: number }
  | { kind: "greaterThan"; value: number; strict: boolean }
  | { kind: "lessThan"; value: number; strict: boolean }
  | { kind: "range"; min: number; max: number };

function parseBrazilianAmount(value: string): number | null {
  const normalized = value
    .replace(/^R\$\s*/i, "")
    .replace(/\s/g, "")
    .trim();
  if (!/^\d[\d.,]*$/.test(normalized)) return null;

  const hasComma = normalized.includes(",");
  const parts = normalized.split(hasComma ? "," : ".");
  const decimalSeparator =
    hasComma || (parts.length === 2 && parts[1].length <= 2) ? (hasComma ? "," : ".") : null;

  const numberText =
    decimalSeparator === ","
      ? `${parts.slice(0, -1).join("").replace(/\./g, "")}.${parts.at(-1)}`
      : decimalSeparator === "."
        ? `${parts[0].replace(/\./g, "")}.${parts[1]}`
        : normalized.replace(/[.,]/g, "");
  const amount = Number(numberText);
  return Number.isFinite(amount) ? amount : null;
}

function parseAmountFilter(query: string): AmountFilter | null {
  const value = query.trim();
  const comparison = /^(>=|<=|>|<)\s*(R\$\s*)?([\d.,]+)$/i.exec(value);
  if (comparison) {
    const amount = parseBrazilianAmount(comparison[3]);
    if (amount == null) return null;
    return comparison[1] === ">" || comparison[1] === ">="
      ? { kind: "greaterThan", value: amount, strict: comparison[1] === ">" }
      : { kind: "lessThan", value: amount, strict: comparison[1] === "<" };
  }

  const range = /^(R\$\s*)?([\d.,]+)\s*-\s*(R\$\s*)?([\d.,]+)$/i.exec(value);
  if (range) {
    const min = parseBrazilianAmount(range[2]);
    const max = parseBrazilianAmount(range[4]);
    if (min == null || max == null) return null;
    return { kind: "range", min: Math.min(min, max), max: Math.max(min, max) };
  }

  const exact = parseBrazilianAmount(value);
  return exact == null ? null : { kind: "exact", value: exact };
}

function matchesAmount(amountText: string | null | undefined, filter: AmountFilter | null): boolean {
  if (!filter || amountText == null) return false;
  const amount = parseBrazilianAmount(amountText);
  if (amount == null) return false;
  if (filter.kind === "exact") return amount === filter.value;
  if (filter.kind === "greaterThan") {
    return filter.strict ? amount > filter.value : amount >= filter.value;
  }
  if (filter.kind === "lessThan") {
    return filter.strict ? amount < filter.value : amount <= filter.value;
  }
  return amount >= filter.min && amount <= filter.max;
}

/**
 * Returns true if the row matches the query, or if the query is blank.
 *
 * @param row   - fields used in matching
 * @param query - raw search string from the input
 */
export function matchesReceivableSearch(
  row: ReceivableSearchFields,
  query: string,
): boolean {
  const q = query.trim();
  if (!q) return true;
  const needle = normalizeSearch(q);
  const nf = normalizeSearch(row.invoiceNumber ?? row.referenceCode ?? "");
  const client = normalizeSearch(row.clientName);
  const textMatches = client.includes(needle) || nf.includes(needle);
  return textMatches || matchesAmount(row.openAmount, parseAmountFilter(q));
}
