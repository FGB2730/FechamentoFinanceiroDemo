import { and, asc, desc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import {
  db,
  sourceCategoriesTable,
  categoryMappingsTable,
  managerialCategoriesTable,
  cashflowEntriesTable,
  importsTable,
} from "@workspace/db";
import type { ParsedCashflow, YearMonth } from "./parsers";
import { selectCashflowMappingForPeriod } from "./cashflowMapping";

/**
 * A source category never used by a confirmed import (no cashflow entry, current
 * or historical, belonging to an import with status "success"). Derived on
 * every read; never persisted. It may already be mapped: only fullyCovered=false
 * blocks confirmation.
 */
export interface PreviewCategoryNew {
  sourceCategoryId: number;
  rawName: string;
  rawPath: string;
  sampleAmount: string;
  fullyCovered: boolean;
}
export interface PreviewCategoryMapped {
  sourceCategoryId: number;
  rawName: string;
  rawPath: string;
  managerialCategoryId: number;
  managerialCategoryName: string;
  managerialCategoryCode: string;
  sampleAmount: string;
}
export interface PreviewCategoryUnmapped {
  sourceCategoryId: number;
  rawName: string;
  rawPath: string;
  sampleAmount: string;
}
export interface PreviewClassification {
  /** Source categories matched by (rawPath, normalizedName); created on-demand for previously-unseen ones. */
  knownByKey: Map<string, { id: number; rawName: string; rawPath: string }>;
  newCategories: PreviewCategoryNew[];
  mappedCategories: PreviewCategoryMapped[];
  unmappedCategories: PreviewCategoryUnmapped[];
  /**
   * Parsed categories without a source row. Only possible when
   * mutateSourceCategories=false (resume/confirm); callers must fail closed.
   */
  missingSourceCategories: { rawName: string; rawPath: string }[];
  /** Internal lookup used by preview/confirm financial projections. */
  managerialCategoryBySourcePeriod: Map<string, number>;
}

const ymKey = (ym: YearMonth) => `${ym.year}-${ym.month}`;
const catKey = (rawPath: string, normalizedName: string) => `${rawPath}|${normalizedName}`;
export const sourcePeriodKey = (sourceCategoryId: number, year: number, month: number) =>
  `${sourceCategoryId}|${year}-${month}`;

export type CashflowImportExecutor = Pick<
  typeof db,
  "select" | "selectDistinct" | "insert" | "update"
>;

/**
 * Source category IDs (from `ids`) that have at least one cashflow entry —
 * current or historical — belonging to an import with status "success".
 * A source NOT in this set is "new". Shared by preview classification and the
 * mappings listing so both use the same derived definition.
 */
export async function findConfirmedSourceCategoryIds(
  executor: Pick<typeof db, "selectDistinct">,
  ids: number[],
): Promise<Set<number>> {
  if (ids.length === 0) return new Set();
  const rows = await executor
    .selectDistinct({ id: cashflowEntriesTable.sourceCategoryId })
    .from(cashflowEntriesTable)
    .innerJoin(importsTable, eq(importsTable.id, cashflowEntriesTable.importId))
    .where(
      and(
        eq(importsTable.status, "success"),
        inArray(cashflowEntriesTable.sourceCategoryId, ids),
      ),
    );
  return new Set(rows.map((r) => r.id));
}

export interface ClassifyCashflowOptions {
  /** Preview creates/touches source categories; confirm only reads the locked snapshot. */
  mutateSourceCategories?: boolean;
}

/** Returns the latest mapping that covers any of the given periods. */
function buildAnyPeriodMappingFilter(periods: YearMonth[]) {
  if (periods.length === 0) return undefined;
  const orParts = periods.map((p) => {
    const key = p.year * 100 + p.month;
    return and(
      lte(
        sql`${categoryMappingsTable.validFromYear} * 100 + ${categoryMappingsTable.validFromMonth}`,
        key,
      ),
      or(
        isNull(categoryMappingsTable.validToYear),
        sql`${categoryMappingsTable.validToYear} * 100 + ${categoryMappingsTable.validToMonth} >= ${key}`,
      ),
    );
  });
  return or(...orParts);
}

/**
 * Take a parsed cashflow and:
 *   - upsert source_categories (so the user can map them) — only when
 *     mutateSourceCategories is true (upload preview)
 *   - classify categories into new (never used by a confirmed import) /
 *     mapped / unmapped
 * Does NOT insert any cashflow_entries — that happens on confirm.
 */
export async function classifyParsedCashflow(
  parsed: ParsedCashflow,
  executor: CashflowImportExecutor = db,
  options: ClassifyCashflowOptions = {},
): Promise<PreviewClassification> {
  const mutateSourceCategories = options.mutateSourceCategories ?? true;
  // 1) Determine which source categories already exist
  const allKeys = parsed.categories.map((c) =>
    catKey(c.rawPath, c.normalizedName),
  );

  const existingRows = parsed.categories.length
    ? await executor
        .select()
        .from(sourceCategoriesTable)
        .where(
          or(
            ...parsed.categories.map((c) =>
              and(
                eq(sourceCategoriesTable.rawPath, c.rawPath),
                eq(sourceCategoriesTable.normalizedName, c.normalizedName),
              ),
            ),
          ),
        )
    : [];

  const existingByKey = new Map<string, (typeof existingRows)[number]>();
  for (const r of existingRows) {
    existingByKey.set(catKey(r.rawPath, r.normalizedName), r);
  }

  // 2) Insert previously-unseen categories so they are addressable for mapping
  const toInsert: { rawName: string; rawPath: string; normalizedName: string }[] = [];
  for (const c of parsed.categories) {
    const k = catKey(c.rawPath, c.normalizedName);
    if (!existingByKey.has(k)) {
      toInsert.push({
        rawName: c.rawName,
        rawPath: c.rawPath,
        normalizedName: c.normalizedName,
      });
    }
  }

  if (toInsert.length && mutateSourceCategories) {
    const inserted = await executor
      .insert(sourceCategoriesTable)
      .values(toInsert)
      .onConflictDoUpdate({
        target: [sourceCategoriesTable.rawPath, sourceCategoriesTable.normalizedName],
        set: { lastSeenAt: new Date() },
      })
      .returning();
    for (const r of inserted) existingByKey.set(catKey(r.rawPath, r.normalizedName), r);
  }

  // touch lastSeenAt on the previously-existing ones too
  if (existingRows.length && mutateSourceCategories) {
    await executor
      .update(sourceCategoriesTable)
      .set({ lastSeenAt: new Date() })
      .where(
        inArray(
          sourceCategoriesTable.id,
          existingRows.map((r) => r.id),
        ),
      );
  }

  // Build knownByKey from refreshed map
  const knownByKey = new Map<string, { id: number; rawName: string; rawPath: string }>();
  for (const [k, r] of existingByKey.entries()) {
    knownByKey.set(k, { id: r.id, rawName: r.rawName, rawPath: r.rawPath });
  }

  // 3) Load all candidate mappings for involved source categories.
  //    A category is considered "mapped" only if there is an active mapping
  //    covering EVERY (sourceCategoryId, year, month) where it has an amount.
  //    Selection is deterministic: prefer the most recent validFrom, then
  //    most recent mappedAt.
  const sourceIds = [...knownByKey.values()].map((v) => v.id);
  const mappingRows =
    sourceIds.length === 0
      ? []
      : await executor
          .select({
            sourceCategoryId: categoryMappingsTable.sourceCategoryId,
            managerialCategoryId: managerialCategoriesTable.id,
            managerialCategoryCode: managerialCategoriesTable.code,
            managerialCategoryName: managerialCategoriesTable.namePt,
            validFromYear: categoryMappingsTable.validFromYear,
            validFromMonth: categoryMappingsTable.validFromMonth,
            validToYear: categoryMappingsTable.validToYear,
            validToMonth: categoryMappingsTable.validToMonth,
            mappedAt: categoryMappingsTable.mappedAt,
            id: categoryMappingsTable.id,
          })
          .from(categoryMappingsTable)
          .innerJoin(
            managerialCategoriesTable,
            eq(managerialCategoriesTable.id, categoryMappingsTable.managerialCategoryId),
          )
          .where(
            and(
              inArray(categoryMappingsTable.sourceCategoryId, sourceIds),
              buildAnyPeriodMappingFilter(parsed.coveredPeriods) ?? sql`true`,
            ),
          )
          .orderBy(
            desc(categoryMappingsTable.validFromYear),
            desc(categoryMappingsTable.validFromMonth),
            desc(categoryMappingsTable.mappedAt),
            asc(categoryMappingsTable.id),
          );

  const mappingsBySource = new Map<number, (typeof mappingRows)[number][]>();
  for (const m of mappingRows) {
    const arr = mappingsBySource.get(m.sourceCategoryId) ?? [];
    arr.push(m);
    mappingsBySource.set(m.sourceCategoryId, arr);
  }

  function pickMappingFor(
    sourceCategoryId: number,
    ym: YearMonth,
  ): (typeof mappingRows)[number] | null {
    const list = mappingsBySource.get(sourceCategoryId);
    if (!list?.length) return null;
    return selectCashflowMappingForPeriod(list, ym.year, ym.month);
  }

  // 4) Build classification arrays — a category is "mapped" only if every
  //    period it appears in is covered by some mapping.
  const newCategories: PreviewCategoryNew[] = [];
  const mappedCategories: PreviewCategoryMapped[] = [];
  const unmappedCategories: PreviewCategoryUnmapped[] = [];
  const managerialCategoryBySourcePeriod = new Map<string, number>();

  const missingSourceCategories: { rawName: string; rawPath: string }[] = [];
  const confirmedIds = await findConfirmedSourceCategoryIds(executor, sourceIds);

  // Each category lands in EXACTLY one bucket so the UI can concatenate the
  // three arrays without double-counting:
  //   - new:      never used by a confirmed import (may already be mapped;
  //               fullyCovered tells whether it still blocks confirmation)
  //   - mapped:   used before and has a mapping covering every period
  //   - unmapped: used before but still missing coverage for some period
  for (const c of parsed.categories) {
    const k = catKey(c.rawPath, c.normalizedName);
    const known = knownByKey.get(k);
    const sample = c.amounts[0]?.amount ?? "0.00";
    if (!known) {
      missingSourceCategories.push({ rawName: c.rawName, rawPath: c.rawPath });
      continue;
    }

    let firstMapping: (typeof mappingRows)[number] | null = null;
    let allCovered = c.amounts.length > 0;
    for (const a of c.amounts) {
      const m = pickMappingFor(known.id, { year: a.year, month: a.month });
      if (!m) {
        allCovered = false;
        break;
      }
      if (firstMapping === null) firstMapping = m;
      managerialCategoryBySourcePeriod.set(
        sourcePeriodKey(known.id, a.year, a.month),
        m.managerialCategoryId,
      );
    }

    const fullyCovered = allCovered && firstMapping !== null;
    if (!confirmedIds.has(known.id)) {
      newCategories.push({
        sourceCategoryId: known.id,
        rawName: c.rawName,
        rawPath: c.rawPath,
        sampleAmount: sample,
        fullyCovered,
      });
    } else if (fullyCovered && firstMapping) {
      mappedCategories.push({
        sourceCategoryId: known.id,
        rawName: c.rawName,
        rawPath: c.rawPath,
        managerialCategoryId: firstMapping.managerialCategoryId,
        managerialCategoryName: firstMapping.managerialCategoryName,
        managerialCategoryCode: firstMapping.managerialCategoryCode,
        sampleAmount: sample,
      });
    } else {
      unmappedCategories.push({
        sourceCategoryId: known.id,
        rawName: c.rawName,
        rawPath: c.rawPath,
        sampleAmount: sample,
      });
    }
  }

  return {
    knownByKey,
    newCategories,
    mappedCategories,
    unmappedCategories,
    missingSourceCategories,
    managerialCategoryBySourcePeriod,
  };
}
