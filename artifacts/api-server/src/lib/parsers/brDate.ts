/**
 * Parses a Brazilian date string (dd/mm/yyyy or dd-mm-yyyy or yyyy-mm-dd)
 * into an ISO date string ("YYYY-MM-DD") suitable for a Postgres `date`
 * column. Returns null when the input is blank/dash so callers can skip it.
 * Throws if the input is non-empty but not a recognizable date.
 *
 * Also accepts an Excel serial date number (origin 1899-12-30, sheetjs
 * default) when called with parseBrDateOrSerial.
 */
export function parseBrDate(input: string | null | undefined): string | null {
  if (input == null) return null;
  const s = String(input).trim();
  if (s === "" || s === "-" || s === "—" || s === "–") return null;

  // ISO already
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return validateAndFormat(Number(m[1]), Number(m[2]), Number(m[3]), input);

  // Brazilian dd/mm/yyyy or dd-mm-yyyy or dd.mm.yyyy
  m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/.exec(s);
  if (m) {
    let year = Number(m[3]);
    if (year < 100) year += year < 70 ? 2000 : 1900;
    return validateAndFormat(year, Number(m[2]), Number(m[1]), input);
  }

  throw new Error(`Não foi possível interpretar a data: "${input}"`);
}

/** Accepts strings (parseBrDate) or an Excel serial number (origin 1899-12-30). */
export function parseBrDateOrSerial(
  input: string | number | null | undefined,
): string | null {
  if (input == null) return null;
  if (typeof input === "number" && Number.isFinite(input)) {
    return excelSerialToIso(input);
  }
  return parseBrDate(typeof input === "string" ? input : String(input));
}

function excelSerialToIso(serial: number): string {
  // Excel epoch (Windows): 1899-12-30 (accounts for 1900 leap-year bug).
  const epoch = Date.UTC(1899, 11, 30);
  const ms = epoch + Math.round(serial) * 86400000;
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const mo = d.getUTCMonth() + 1;
  const da = d.getUTCDate();
  return `${y.toString().padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(da).padStart(2, "0")}`;
}

function validateAndFormat(y: number, mo: number, d: number, raw: unknown): string {
  if (
    !Number.isInteger(y) ||
    !Number.isInteger(mo) ||
    !Number.isInteger(d) ||
    y < 1900 ||
    y > 2100 ||
    mo < 1 ||
    mo > 12 ||
    d < 1 ||
    d > 31
  ) {
    throw new Error(`Data fora do intervalo aceitável: "${String(raw)}"`);
  }
  // Calendar-correctness check (e.g. 31/02 → invalid).
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (
    probe.getUTCFullYear() !== y ||
    probe.getUTCMonth() !== mo - 1 ||
    probe.getUTCDate() !== d
  ) {
    throw new Error(`Data inválida: "${String(raw)}"`);
  }
  return `${y.toString().padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Compares two ISO dates lexicographically (safe because zero-padded). */
export function compareIsoDates(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Returns YYYY-MM-DD for the given Date in UTC. */
export function isoDateUTC(d: Date): string {
  const y = d.getUTCFullYear();
  const mo = d.getUTCMonth() + 1;
  const da = d.getUTCDate();
  return `${y.toString().padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(da).padStart(2, "0")}`;
}
