/**
 * Minimal RFC-4180-ish CSV parser tuned for Conta Azul exports:
 * - Configurable separator (default ';')
 * - Double-quote string fields, with "" as escape for a literal quote
 * - Handles \r\n, \r and \n line endings
 * - Preserves leading whitespace inside fields (we use it for hierarchy detection)
 */
export function parseCsv(text: string, separator: string = ";"): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  const len = text.length;

  // Strip BOM if present
  if (len > 0 && text.charCodeAt(0) === 0xfeff) i = 1;

  while (i < len) {
    const c = text[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += c;
      i += 1;
      continue;
    }

    if (c === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (c === separator) {
      row.push(field);
      field = "";
      i += 1;
      continue;
    }
    if (c === "\r") {
      // swallow optional \n
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i += text[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    if (c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i += 1;
      continue;
    }
    field += c;
    i += 1;
  }
  // Flush trailing
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}
