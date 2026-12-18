/**
 * Detects month/year column headers used by Conta Azul cash-flow exports.
 *
 * Accepts (case-insensitive, with or without slash):
 *   "JAN/2025", "jan/25", "Jan 2025", "janeiro/2025", "JAN.2025", "jan-25"
 * Returns null for non-month cells (e.g. "Total", "Categoria", "").
 *
 * Years given as 2 digits are interpreted as 20xx.
 */
const PT_MONTHS: Record<string, number> = {
  jan: 1,
  janeiro: 1,
  fev: 2,
  fevereiro: 2,
  mar: 3,
  marco: 3,
  abr: 4,
  abril: 4,
  mai: 5,
  maio: 5,
  jun: 6,
  junho: 6,
  jul: 7,
  julho: 7,
  ago: 8,
  agosto: 8,
  set: 9,
  setembro: 9,
  out: 10,
  outubro: 10,
  nov: 11,
  novembro: 11,
  dez: 12,
  dezembro: 12,
};

export interface YearMonth {
  year: number;
  month: number;
}

function stripDiacritics(s: string): string {
  return s.normalize("NFD").replace(/\p{Diacritic}/gu, "");
}

export function parseMonthHeader(raw: string | null | undefined): YearMonth | null {
  if (raw == null) return null;
  const cleaned = stripDiacritics(String(raw)).trim().toLowerCase();
  if (!cleaned) return null;

  // Match "<month><sep><year>" — sep is /, ., -, space, or none
  const m = cleaned.match(
    /^(jan|janeiro|fev|fevereiro|mar|marco|abr|abril|mai|maio|jun|junho|jul|julho|ago|agosto|set|setembro|out|outubro|nov|novembro|dez|dezembro)[\s./\-_]*([0-9]{2,4})$/,
  );
  if (!m) return null;

  const month = PT_MONTHS[m[1]!]!;
  let year = parseInt(m[2]!, 10);
  if (year < 100) year += 2000;
  if (year < 2000 || year > 2100 || month < 1 || month > 12) return null;
  return { year, month };
}
