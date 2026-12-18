/**
 * Pure helpers for receivables concentration analytics.
 * No DOM / React dependencies — importable in unit tests without jsdom.
 */

/**
 * Percentage of one client's open amount relative to totalOpenAmount.
 * Denominator is always totalOpenAmount (the full-snapshot figure), NOT
 * the sum of the listed top-N clients — so percentages don't sum to 100%.
 * Zero-denominator guard returns "—", never NaN.
 */
export function clientPct(
  clientTotal: string | number,
  totalOpenAmount: string | number,
): string {
  const denom = Number(totalOpenAmount);
  if (denom === 0) return "—";
  return ((Number(clientTotal) / denom) * 100).toFixed(1) + "%";
}

/**
 * Concentration: sum of the top-N clients' amounts over totalOpenAmount.
 * Used for the "Top 10 = X% do total em aberto" summary line.
 * Handles fewer than 10 entries and the zero-denominator edge case.
 */
export function concentrationPct(
  topClientTotals: Array<string | number>,
  totalOpenAmount: string | number,
): string {
  const denom = Number(totalOpenAmount);
  if (denom === 0) return "—";
  const sum = topClientTotals.reduce<number>((acc, t) => acc + Number(t), 0);
  return ((sum / denom) * 100).toFixed(1) + "%";
}

/**
 * Generate separator labels for an N-card identity row.
 * First gap gets "=", every subsequent gap gets "+".
 * Returns an array of length (cardCount - 1).
 *
 * Example: cardSeparators(5) → ["=", "+", "+", "+"]
 * Generated from the array — never hard-coded for a specific card count.
 */
export function cardSeparators(cardCount: number): string[] {
  if (cardCount <= 1) return [];
  return Array.from({ length: cardCount - 1 }, (_, i) => (i === 0 ? "=" : "+"));
}
