/**
 * Parses a Brazilian money string into a number-as-string with dot decimal separator.
 *
 * Accepts the most common Conta Azul shapes:
 *   "1.234,56", "1234,56", "1234", "1.234", "(1.234,56)" → negative,
 *   "-1.234,56", "R$ 1.234,56", "1.234,56-" (trailing minus), "", "-", "0,00".
 *
 * Returns null when the input is blank/dash so callers can skip it explicitly.
 * Throws if the string is non-empty but not a recognizable number.
 */
export function parseBrMoney(input: string | null | undefined): string | null {
  if (input == null) return null;
  let s = String(input).trim();
  if (s === "" || s === "-" || s === "—" || s === "–") return null;

  // Strip currency symbols and non-breaking spaces
  s = s.replace(/\u00a0/g, " ");
  s = s.replace(/R\$\s*/gi, "").trim();

  // Detect parentheses-as-negative
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  // Trailing minus
  if (s.endsWith("-")) {
    negative = true;
    s = s.slice(0, -1).trim();
  }
  // Leading minus
  if (s.startsWith("-")) {
    negative = !negative;
    s = s.slice(1).trim();
  }
  if (s.startsWith("+")) s = s.slice(1).trim();

  if (s === "") return null;

  // Brazilian: dot is thousands, comma is decimal.
  // If there is at least one comma, treat the comma as decimal and remove all dots.
  let normalized: string;
  if (s.includes(",")) {
    if ((s.match(/,/g) ?? []).length > 1) {
      throw new Error(`Não foi possível interpretar o valor monetário: "${input}"`);
    }
    normalized = s.replace(/\./g, "").replace(",", ".");
  } else {
    // No comma. The string is a plain integer or a US-style decimal — assume thousands dots only when the dot is followed by 3 digits.
    if (/^\d+\.\d{3}$/.test(s)) {
      normalized = s.replace(/\./g, "");
    } else {
      normalized = s;
    }
  }

  if (!/^\d+(\.\d+)?$/.test(normalized)) {
    throw new Error(`Não foi possível interpretar o valor monetário: "${input}"`);
  }

  const sign = negative ? "-" : "";
  // Force exactly 2 decimals so callers can compare/sum reliably.
  const num = Number(normalized);
  if (!Number.isFinite(num)) {
    throw new Error(`Valor monetário fora do intervalo: "${input}"`);
  }
  return `${sign}${num.toFixed(2)}`;
}

/** Sums an array of decimal-as-strings (each formatted with parseBrMoney). */
export function sumDecimalStrings(values: (string | null)[]): string {
  let cents = 0n;
  for (const v of values) {
    if (v == null) continue;
    const negative = v.startsWith("-");
    const body = negative ? v.slice(1) : v;
    const [intPart, fracPart = ""] = body.split(".");
    const padded = (fracPart + "00").slice(0, 2);
    const asCents = BigInt(intPart || "0") * 100n + BigInt(padded || "0");
    cents += negative ? -asCents : asCents;
  }
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const intStr = (abs / 100n).toString();
  const fracStr = (abs % 100n).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${intStr}.${fracStr}`;
}
