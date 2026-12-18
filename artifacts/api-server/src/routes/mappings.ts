import { Router, type IRouter } from "express";
import { and, asc, desc, eq, ilike, inArray, isNull, lte, or, sql } from "drizzle-orm";
import {
  db,
  sourceCategoriesTable,
  categoryMappingsTable,
  managerialCategoriesTable,
  cashflowEntriesTable,
  peopleEntitiesTable,
} from "@workspace/db";
import {
  ListMappingsQueryParams,
  ListMappingsResponse,
  BulkUpsertMappingsBody,
  BulkUpsertMappingsResponse,
} from "@workspace/api-zod";
import { requireAdmin } from "../middlewares/auth";
import { suggestMapping } from "../lib/peopleSuggest";
import { findConfirmedSourceCategoryIds } from "../lib/cashflowImport";
import { z } from "zod";

const router: IRouter = Router();

function activeMappingFilter(year: number, month: number) {
  const startKey = year * 100 + month;
  return and(
    lte(
      sql`${categoryMappingsTable.validFromYear} * 100 + ${categoryMappingsTable.validFromMonth}`,
      startKey,
    ),
    or(
      isNull(categoryMappingsTable.validToYear),
      sql`${categoryMappingsTable.validToYear} * 100 + ${categoryMappingsTable.validToMonth} >= ${startKey}`,
    ),
  );
}

router.get("/mappings", requireAdmin, async (req, res): Promise<void> => {
  const parsed = ListMappingsQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Parâmetros inválidos" });
    return;
  }
  const { status, search } = parsed.data;
  const today = new Date();
  const refYear = today.getFullYear();
  const refMonth = today.getMonth() + 1;

  const conds = [];
  if (search && search.trim().length > 0) {
    const term = `%${search.trim().replace(/[%_]/g, "\\$&")}%`;
    conds.push(
      or(
        ilike(sourceCategoriesTable.rawPath, term),
        ilike(sourceCategoriesTable.rawName, term),
      ),
    );
  }

  const baseRows = await db
    .select({
      sourceCategoryId: sourceCategoriesTable.id,
      rawName: sourceCategoriesTable.rawName,
      rawPath: sourceCategoriesTable.rawPath,
      normalizedName: sourceCategoriesTable.normalizedName,
      firstSeenAt: sourceCategoriesTable.firstSeenAt,
      lastSeenAt: sourceCategoriesTable.lastSeenAt,
    })
    .from(sourceCategoriesTable)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(asc(sourceCategoriesTable.rawPath), asc(sourceCategoriesTable.rawName))
    .limit(500);

  if (baseRows.length === 0) {
    res.json([]);
    return;
  }

  const ids = baseRows.map((r) => r.sourceCategoryId);

  const mappingRows = await db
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
      personId: categoryMappingsTable.personId,
      personName: peopleEntitiesTable.name,
      compensationType: categoryMappingsTable.compensationType,
    })
    .from(categoryMappingsTable)
    .innerJoin(
      managerialCategoriesTable,
      eq(managerialCategoriesTable.id, categoryMappingsTable.managerialCategoryId),
    )
    .leftJoin(
      peopleEntitiesTable,
      eq(peopleEntitiesTable.id, categoryMappingsTable.personId),
    )
    .where(
      and(
        sql`${categoryMappingsTable.sourceCategoryId} = ANY (${sql.raw(`ARRAY[${ids.join(",")}]::int[]`)})`,
        activeMappingFilter(refYear, refMonth),
      ),
    )
    .orderBy(desc(categoryMappingsTable.mappedAt));

  const latestMappingPerSource = new Map<number, (typeof mappingRows)[number]>();
  for (const m of mappingRows) {
    if (!latestMappingPerSource.has(m.sourceCategoryId)) {
      latestMappingPerSource.set(m.sourceCategoryId, m);
    }
  }

  // Display-only: earliest future start, latest saved mapping at the same start.
  // Keep the current-period query and resolution above unchanged.
  const futureRows = await db
    .select({
      sourceCategoryId: categoryMappingsTable.sourceCategoryId,
      managerialCategoryCode: managerialCategoriesTable.code,
      managerialCategoryName: managerialCategoriesTable.namePt,
      validFromYear: categoryMappingsTable.validFromYear,
      validFromMonth: categoryMappingsTable.validFromMonth,
    })
    .from(categoryMappingsTable)
    .innerJoin(managerialCategoriesTable, eq(managerialCategoriesTable.id, categoryMappingsTable.managerialCategoryId))
    .where(and(
      inArray(categoryMappingsTable.sourceCategoryId, ids),
      sql`(${categoryMappingsTable.validFromYear} * 12 + ${categoryMappingsTable.validFromMonth}) > ${refYear * 12 + refMonth}`,
    ))
    .orderBy(asc(categoryMappingsTable.validFromYear), asc(categoryMappingsTable.validFromMonth), desc(categoryMappingsTable.mappedAt), asc(categoryMappingsTable.id));
  const nextMappingPerSource = new Map<number, (typeof futureRows)[number]>();
  for (const row of futureRows) {
    if (!nextMappingPerSource.has(row.sourceCategoryId)) {
      nextMappingPerSource.set(row.sourceCategoryId, row);
    }
  }

  const sampleRows = await db
    .select({
      sourceCategoryId: cashflowEntriesTable.sourceCategoryId,
      year: cashflowEntriesTable.year,
      month: cashflowEntriesTable.month,
      amount: cashflowEntriesTable.amount,
    })
    .from(cashflowEntriesTable)
    .where(
      and(
        eq(cashflowEntriesTable.isCurrent, true),
        sql`${cashflowEntriesTable.sourceCategoryId} = ANY (${sql.raw(`ARRAY[${ids.join(",")}]::int[]`)})`,
      ),
    )
    .orderBy(desc(cashflowEntriesTable.year), desc(cashflowEntriesTable.month));

  const samplesPerSource = new Map<
    number,
    { year: number; month: number; amount: string }[]
  >();
  for (const s of sampleRows) {
    const arr = samplesPerSource.get(s.sourceCategoryId) ?? [];
    if (arr.length < 3) {
      arr.push({ year: s.year, month: s.month, amount: s.amount });
      samplesPerSource.set(s.sourceCategoryId, arr);
    }
  }

  // "New" = never used by a confirmed (success) import; derived, not stored.
  const confirmedIds = await findConfirmedSourceCategoryIds(db, ids);

  const result = baseRows.map((r) => {
    const m = latestMappingPerSource.get(r.sourceCategoryId) ?? null;
    return {
      sourceCategoryId: r.sourceCategoryId,
      rawName: r.rawName,
      rawPath: r.rawPath,
      normalizedName: r.normalizedName,
      firstSeenAt: r.firstSeenAt,
      lastSeenAt: r.lastSeenAt,
      isNew: !confirmedIds.has(r.sourceCategoryId),
      nextMapping: m ? null : nextMappingPerSource.get(r.sourceCategoryId) ?? null,
      currentMapping: m
        ? {
            managerialCategoryId: m.managerialCategoryId,
            managerialCategoryCode: m.managerialCategoryCode,
            managerialCategoryName: m.managerialCategoryName,
            validFromYear: m.validFromYear,
            validFromMonth: m.validFromMonth,
            validToYear: m.validToYear,
            validToMonth: m.validToMonth,
            personId: m.personId ?? null,
            personName: m.personName ?? null,
            compensationType: m.compensationType ?? null,
          }
        : null,
      sampleAmounts: samplesPerSource.get(r.sourceCategoryId) ?? [],
    };
  });

  const filtered =
    status === "mapped"
      ? result.filter((r) => r.currentMapping !== null)
      : status === "unmapped"
        ? // New categories are awaiting their first import, not "unmapped".
          result.filter((r) => r.currentMapping === null && !r.isNew)
        : result;

  res.json(ListMappingsResponse.parse(filtered));
});

router.post("/mappings/bulk", requireAdmin, async (req, res): Promise<void> => {
  const parsed = BulkUpsertMappingsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Mapeamentos inválidos" });
    return;
  }
  const userId = req.currentUser!.id;
  let created = 0;
  let updated = 0;

  try {
    await db.transaction(async (tx) => {
      // Plain existence pre-check (no row lock on source_categories: locking the
      // source before category_mappings would invert the cancel lock order).
      const requestedSourceIds = [...new Set(parsed.data.items.map((i) => i.sourceCategoryId))];
      if (requestedSourceIds.length) {
        const existingSources = await tx
          .select({ id: sourceCategoriesTable.id })
          .from(sourceCategoriesTable)
          .where(inArray(sourceCategoriesTable.id, requestedSourceIds));
        if (existingSources.length !== requestedSourceIds.length) {
          throw new MissingSourceCategoryError();
        }
      }
      for (const item of parsed.data.items) {
        const existing = await tx
          .select()
          .from(categoryMappingsTable)
          .where(
            and(
              eq(categoryMappingsTable.sourceCategoryId, item.sourceCategoryId),
              eq(categoryMappingsTable.validFromYear, item.validFromYear),
              eq(categoryMappingsTable.validFromMonth, item.validFromMonth),
            ),
          );
        if (existing.length > 0) {
          await tx
            .update(categoryMappingsTable)
            .set({
              managerialCategoryId: item.managerialCategoryId,
              validToYear: item.validToYear ?? null,
              validToMonth: item.validToMonth ?? null,
              notes: item.notes ?? null,
              mappedBy: userId,
              mappedAt: new Date(),
              personId: (item as any).personId ?? null,
              compensationType: (item as any).compensationType ?? null,
            })
            .where(eq(categoryMappingsTable.id, existing[0]!.id));
          updated += 1;
        } else {
          await tx.insert(categoryMappingsTable).values({
            sourceCategoryId: item.sourceCategoryId,
            managerialCategoryId: item.managerialCategoryId,
            validFromYear: item.validFromYear,
            validFromMonth: item.validFromMonth,
            validToYear: item.validToYear ?? null,
            validToMonth: item.validToMonth ?? null,
            notes: item.notes ?? null,
            mappedBy: userId,
            personId: (item as any).personId ?? null,
            compensationType: (item as any).compensationType ?? null,
          });
          created += 1;
        }
      }
    });
  } catch (err) {
    if (err instanceof MissingSourceCategoryError || isMappingSourceFkViolation(err)) {
      res.status(409).json({ error: MISSING_SOURCE_CATEGORY_MESSAGE });
      return;
    }
    throw err;
  }

  res.json(BulkUpsertMappingsResponse.parse({ created, updated }));
});

const MISSING_SOURCE_CATEGORY_MESSAGE =
  "Uma das categorias de origem selecionadas não existe mais (a prévia que a registrou pode ter sido cancelada). Nenhum mapeamento foi salvo. Atualize a página e tente novamente.";

const MAPPING_SOURCE_FK = "category_mappings_source_category_id_source_categories_id_fk";

class MissingSourceCategoryError extends Error {}

/** True only for a FK violation of category_mappings → source_categories, possibly wrapped by the driver. */
function isMappingSourceFkViolation(err: unknown): boolean {
  let current: unknown = err;
  for (let depth = 0; current && depth < 5; depth += 1) {
    const e = current as {
      code?: unknown;
      constraint?: unknown;
      cause?: unknown;
    };
    if (e.code === "23503" && e.constraint === MAPPING_SOURCE_FK) return true;
    current = e.cause;
  }
  return false;
}

const SuggestQueryParams = z.object({
  rawName: z.string().min(1),
  rawPath: z.string().default(""),
});

router.get("/mappings/suggest", requireAdmin, async (req, res): Promise<void> => {
  const parsed = SuggestQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "rawName é obrigatório" });
    return;
  }
  const { rawName, rawPath } = parsed.data;

  const suggestion = await suggestMapping(rawName, rawPath);

  // Resolve suggested category ID from code if available
  let suggestedCategoryId: number | null = null;
  if (suggestion.suggestedCategoryCode) {
    const [cat] = await db
      .select({ id: managerialCategoriesTable.id })
      .from(managerialCategoriesTable)
      .where(eq(managerialCategoriesTable.code, suggestion.suggestedCategoryCode));
    suggestedCategoryId = cat?.id ?? null;
  }

  res.json({
    personId: suggestion.personId,
    personName: suggestion.personName,
    suggestedPersonName: suggestion.suggestedPersonName,
    personType: suggestion.personType,
    compensationType: suggestion.compensationType,
    suggestedCategoryCode: suggestion.suggestedCategoryCode,
    suggestedCategoryId,
  });
});

export default router;
