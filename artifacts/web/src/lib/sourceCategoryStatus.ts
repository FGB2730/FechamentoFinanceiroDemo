/**
 * Helpers for "new" source categories: categories never used by a confirmed
 * import. The server derives `isNew` / `fullyCovered`; these helpers only
 * keep the counters and confirmation gate consistent across pages.
 */

export interface MappingCountRow {
  isNew: boolean;
  currentMapping: unknown | null;
}

/**
 * Counters for the Mapeamento header. New categories without a mapping are
 * awaiting their first import, so they are not counted as "Sem mapeamento";
 * the total always reflects the rows currently listed.
 */
export function countMappingRows(rows: readonly MappingCountRow[] | undefined) {
  let mapped = 0;
  let unmapped = 0;
  for (const row of rows ?? []) {
    if (row.currentMapping) mapped++;
    else if (!row.isNew) unmapped++;
  }
  return { mapped, unmapped, total: rows?.length ?? 0 };
}

/** Number of new categories that still block confirmation (not fully covered). */
export function countUncoveredNew(
  newCategories: readonly { fullyCovered: boolean }[] | undefined,
): number {
  return (newCategories ?? []).filter((c) => !c.fullyCovered).length;
}
