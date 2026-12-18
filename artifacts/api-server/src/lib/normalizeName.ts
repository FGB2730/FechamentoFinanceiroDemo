/**
 * Normalises a person's display name for duplicate detection and matching.
 *
 * Rules applied in order:
 *  1. Trim leading/trailing whitespace
 *  2. Collapse multiple internal spaces to one
 *  3. Decompose Unicode (NFD) then strip combining diacritics  → removes accents
 *     e.g. "Otávio" → "Otavio", "Günter" → "Gunter"
 *  4. Lowercase
 *  5. Strip any remaining non-letter / non-digit / non-space characters
 *  6. Final trim
 *
 * Examples:
 *   normalizeName("Otávio")   === normalizeName("Otavio")  // true
 *   normalizeName("Elisa  ")   === normalizeName("Elisa")    // true
 *   normalizeName("Rafael")    === normalizeName("Rafael")   // true
 *   normalizeName("José")      === normalizeName("Jose")     // true
 */
export function normalizeName(name: string): string {
  return name
    .trim()
    .replace(/\s+/g, " ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, "")
    .trim();
}
