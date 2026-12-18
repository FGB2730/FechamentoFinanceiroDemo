export interface CashflowMappingDefinition {
  id: number;
  managerialCategoryId: number;
  validFromYear: number;
  validFromMonth: number;
  validToYear: number | null;
  validToMonth: number | null;
  mappedAt: Date;
}

export function isCashflowMappingValidFor(
  mapping: CashflowMappingDefinition,
  year: number,
  month: number,
): boolean {
  const period = year * 100 + month;
  const start = mapping.validFromYear * 100 + mapping.validFromMonth;
  const end =
    mapping.validToYear == null || mapping.validToMonth == null
      ? Number.POSITIVE_INFINITY
      : mapping.validToYear * 100 + mapping.validToMonth;
  return start <= period && period <= end;
}

/**
 * Resolve overlapping mappings identically in preview, confirmation and the
 * persisted report: latest validity start, then latest mapping timestamp, then
 * the lowest ID as a stable final tie-breaker.
 */
export function selectCashflowMappingForPeriod<
  TMapping extends CashflowMappingDefinition,
>(
  mappings: TMapping[],
  year: number,
  month: number,
): TMapping | null {
  const valid = mappings
    .filter((mapping) => isCashflowMappingValidFor(mapping, year, month))
    .sort((left, right) => {
      const startDifference =
        right.validFromYear * 100 +
        right.validFromMonth -
        (left.validFromYear * 100 + left.validFromMonth);
      if (startDifference !== 0) return startDifference;
      const mappedAtDifference =
        right.mappedAt.getTime() - left.mappedAt.getTime();
      if (mappedAtDifference !== 0) return mappedAtDifference;
      return left.id - right.id;
    });
  return valid[0] ?? null;
}