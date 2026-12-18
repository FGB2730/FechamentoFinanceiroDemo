import { and, eq, inArray, or } from "drizzle-orm";
import {
  cashflowEntriesTable,
  categoryMappingsTable,
  db,
  managerialCategoriesTable,
  periodsTable,
  sourceCategoriesTable,
  type PeriodState,
} from "@workspace/db";
import type { ParsedCashflow, YearMonth } from "./parsers";
import {
  computeCashflowMetrics,
  type CashflowCategoryNode,
  type CashflowMetricInputEntry,
} from "./cashflowReport";
import {
  selectCashflowMappingForPeriod,
  type CashflowMappingDefinition,
} from "./cashflowMapping";
import {
  sourcePeriodKey,
  type PreviewClassification,
} from "./cashflowImport";

export type CashflowImportImpactExecutor = Pick<typeof db, "select">;

export interface CashflowAuthoritativeRange {
  year: number;
  startMonth: number;
  endMonth: number;
}

export type CashflowImportDeltaKind =
  | "managerial_category"
  | "inflows"
  | "outflows"
  | "operating_result"
  | "cash_generation";

export interface CashflowImportDelta {
  kind: CashflowImportDeltaKind;
  code: string;
  label: string;
  currentValue: string;
  incomingValue: string;
  delta: string;
}

export type CashflowPeriodComparison =
  | "unchanged"
  | "changed"
  | "pending_mapping"
  | "anomaly";

export interface CashflowPeriodImpact {
  year: number;
  month: number;
  state: PeriodState;
  comparison: CashflowPeriodComparison;
  willReplace: boolean;
  hasMaterialChange: boolean;
  deltas: CashflowImportDelta[];
  warning: string | null;
  valueAtRisk: string | null;
}

export interface CashflowImportAnalysis {
  authoritativeRange: CashflowAuthoritativeRange;
  authoritativePeriods: YearMonth[];
  replacementPeriods: YearMonth[];
  headerPaddingPeriods: YearMonth[];
  periodImpacts: CashflowPeriodImpact[];
  blockedPeriods: Array<{ year: number; month: number; state: "published" }>;
  confirmationBlocked: boolean;
  blockingMessage: string | null;
}

const ymKey = (year: number, month: number) => `${year}-${month}`;
const toCents = (value: string | number): number => Math.round(Number(value) * 100);
const fromCents = (value: number): string => (value / 100).toFixed(2);

function periodPredicate(periods: YearMonth[]) {
  if (periods.length === 0) return undefined;
  return or(
    ...periods.map((period) =>
      and(
        eq(cashflowEntriesTable.year, period.year),
        eq(cashflowEntriesTable.month, period.month),
      ),
    ),
  );
}

export function determineAuthoritativeRange(
  parsed: ParsedCashflow,
): CashflowAuthoritativeRange {
  const years = [...new Set(parsed.monthlyTotals.map((total) => total.year))];
  if (years.length !== 1) {
    throw new Error("O arquivo deve conter competências de um único ano.");
  }
  const movementMonths = parsed.monthlyTotals
    .filter((total) => total.hasMovement)
    .map((total) => total.month);
  if (movementMonths.length === 0) {
    throw new Error("O arquivo não contém nenhuma competência com movimentação.");
  }
  return {
    year: years[0]!,
    startMonth: 1,
    endMonth: Math.max(...movementMonths),
  };
}

export function filterHeaderPaddingWarnings(
  warnings: string[],
  headerPaddingPeriods: YearMonth[],
): string[] {
  const ignoredPrefixes = new Set(
    headerPaddingPeriods.map(
      (period) =>
        `Mês ${String(period.month).padStart(2, "0")}/${period.year}: sem movimentação,`,
    ),
  );
  return warnings.filter(
    (warning) => ![...ignoredPrefixes].some((prefix) => warning.startsWith(prefix)),
  );
}

function flattenCategories(nodes: CashflowCategoryNode[]): CashflowCategoryNode[] {
  return nodes.flatMap((node) => [node, ...flattenCategories(node.children)]);
}

function makeDelta(
  kind: CashflowImportDeltaKind,
  code: string,
  label: string,
  currentValue: number,
  incomingValue: number,
): CashflowImportDelta | null {
  const currentCents = toCents(currentValue);
  const incomingCents = toCents(incomingValue);
  const deltaCents = incomingCents - currentCents;
  if (Math.abs(deltaCents) <= 1) return null;
  return {
    kind,
    code,
    label,
    currentValue: fromCents(currentCents),
    incomingValue: fromCents(incomingCents),
    delta: fromCents(deltaCents),
  };
}

function compareMetrics(
  currentEntries: CashflowMetricInputEntry[],
  incomingEntries: CashflowMetricInputEntry[],
  managerialCategories: Parameters<typeof computeCashflowMetrics>[1],
): CashflowImportDelta[] {
  const current = computeCashflowMetrics(currentEntries, managerialCategories);
  const incoming = computeCashflowMetrics(incomingEntries, managerialCategories);
  const deltas: CashflowImportDelta[] = [];
  const push = (delta: CashflowImportDelta | null) => {
    if (delta) deltas.push(delta);
  };

  push(makeDelta("inflows", "ENTRADAS", "Entradas", current.totals.entradas, incoming.totals.entradas));
  push(makeDelta("outflows", "SAIDAS", "Saídas", current.totals.saidas, incoming.totals.saidas));
  push(
    makeDelta(
      "operating_result",
      "RESULTADO_OPERACIONAL",
      "Resultado Operacional",
      current.operatingSummary.resultadoOperacional,
      incoming.operatingSummary.resultadoOperacional,
    ),
  );
  push(
    makeDelta(
      "cash_generation",
      "GERACAO_CAIXA",
      "Geração de Caixa",
      current.totals.resultado,
      incoming.totals.resultado,
    ),
  );

  const currentByCode = new Map(
    flattenCategories(current.categories).map((category) => [category.code, category]),
  );
  for (const category of flattenCategories(incoming.categories)) {
    push(
      makeDelta(
        "managerial_category",
        category.code,
        category.name,
        currentByCode.get(category.code)?.amount ?? 0,
        category.amount,
      ),
    );
  }
  return deltas;
}

function formatMonth(year: number, month: number): string {
  const monthName = new Intl.DateTimeFormat("pt-BR", { month: "short" })
    .format(new Date(Date.UTC(year, month - 1, 1)))
    .replace(".", "");
  return `${monthName.charAt(0).toUpperCase()}${monthName.slice(1)}/${year}`;
}

function formatSignedAmount(value: string): string {
  const number = Number(value);
  const sign = number < 0 ? "−" : "+";
  return `${sign}${Math.abs(number).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function buildBlockedImportMessage(impacts: CashflowPeriodImpact[]): string | null {
  const blocked = impacts.filter(
    (impact) => impact.state === "published" && impact.hasMaterialChange,
  );
  if (blocked.length === 0) return null;
  return blocked
    .map(
      (impact) =>
        `Este arquivo altera ${formatMonth(impact.year, impact.month)} (publicado): ${impact.deltas
          .map((delta) => `${delta.label} ${formatSignedAmount(delta.delta)}`)
          .join(" · ")}. Reabra a competência para confirmar.`,
    )
    .join(" ");
}

export async function computeCashflowImportAnalysis(
  parsed: ParsedCashflow,
  classification: PreviewClassification,
  executor: CashflowImportImpactExecutor = db,
): Promise<CashflowImportAnalysis> {
  const authoritativeRange = determineAuthoritativeRange(parsed);
  const authoritativePeriods = Array.from(
    { length: authoritativeRange.endMonth },
    (_, index) => ({ year: authoritativeRange.year, month: index + 1 }),
  );
  const totalsByPeriod = new Map(
    parsed.monthlyTotals.map((total) => [ymKey(total.year, total.month), total]),
  );
  const replacementPeriods = authoritativePeriods.filter(
    (period) => totalsByPeriod.get(ymKey(period.year, period.month))?.hasMovement === true,
  );
  const headerPaddingPeriods = parsed.monthlyTotals
    .filter(
      (total) =>
        total.year === authoritativeRange.year &&
        total.month > authoritativeRange.endMonth,
    )
    .map((total) => ({ year: total.year, month: total.month }));

  const predicate = periodPredicate(authoritativePeriods);
  const currentRows = predicate
    ? await executor
        .select({
          sourceCategoryId: cashflowEntriesTable.sourceCategoryId,
          year: cashflowEntriesTable.year,
          month: cashflowEntriesTable.month,
          amount: cashflowEntriesTable.amount,
          rawName: sourceCategoriesTable.rawName,
          rawPath: sourceCategoriesTable.rawPath,
        })
        .from(cashflowEntriesTable)
        .innerJoin(
          sourceCategoriesTable,
          eq(sourceCategoriesTable.id, cashflowEntriesTable.sourceCategoryId),
        )
        .where(and(eq(cashflowEntriesTable.isCurrent, true), predicate))
    : [];
  const periodRows = authoritativePeriods.length
    ? await executor
        .select({
          year: periodsTable.year,
          month: periodsTable.month,
          state: periodsTable.state,
        })
        .from(periodsTable)
        .where(
          or(
            ...authoritativePeriods.map((period) =>
              and(
                eq(periodsTable.year, period.year),
                eq(periodsTable.month, period.month),
              ),
            ),
          ),
        )
    : [];
  const managerialCategories = await executor
    .select()
    .from(managerialCategoriesTable)
    .orderBy(managerialCategoriesTable.sortOrder);

  const sourceIds = [
    ...new Set([
      ...currentRows.map((row) => row.sourceCategoryId),
      ...[...classification.knownByKey.values()].map((source) => source.id),
    ]),
  ];
  const mappingRows = sourceIds.length
    ? await executor
        .select({
          sourceCategoryId: categoryMappingsTable.sourceCategoryId,
          managerialCategoryId: categoryMappingsTable.managerialCategoryId,
          validFromYear: categoryMappingsTable.validFromYear,
          validFromMonth: categoryMappingsTable.validFromMonth,
          validToYear: categoryMappingsTable.validToYear,
          validToMonth: categoryMappingsTable.validToMonth,
          mappedAt: categoryMappingsTable.mappedAt,
          id: categoryMappingsTable.id,
        })
        .from(categoryMappingsTable)
        .where(inArray(categoryMappingsTable.sourceCategoryId, sourceIds))
    : [];
  const mappingsBySource = new Map<
    number,
    Array<CashflowMappingDefinition & { sourceCategoryId: number }>
  >();
  for (const mapping of mappingRows) {
    const list = mappingsBySource.get(mapping.sourceCategoryId) ?? [];
    list.push(mapping);
    mappingsBySource.set(mapping.sourceCategoryId, list);
  }
  const states = new Map(
    periodRows.map((period) => [
      ymKey(period.year, period.month),
      period.state,
    ]),
  );

  const periodImpacts: CashflowPeriodImpact[] = [];
  for (const period of authoritativePeriods) {
    const key = ymKey(period.year, period.month);
    const state = states.get(key) ?? "draft";
    const currentForPeriod = currentRows.filter(
      (row) => row.year === period.year && row.month === period.month,
    );
    const monthlyTotal = totalsByPeriod.get(key);

    if (!monthlyTotal?.hasMovement) {
      const valueAtRiskCents = currentForPeriod.reduce(
        (sum, row) => sum + Math.abs(toCents(row.amount)),
        0,
      );
      const warning =
        currentForPeriod.length > 0
          ? `${formatMonth(period.year, period.month)} está vazio dentro do intervalo autoritativo. ${currentForPeriod.length} lançamento(s), no valor absoluto de R$ ${Math.abs(valueAtRiskCents / 100).toLocaleString("pt-BR", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}, serão preservados.`
          : null;
      periodImpacts.push({
        ...period,
        state,
        comparison: warning ? "anomaly" : "unchanged",
        willReplace: false,
        hasMaterialChange: false,
        deltas: [],
        warning,
        valueAtRisk: warning ? fromCents(valueAtRiskCents) : null,
      });
      continue;
    }

    const currentMetricEntries: CashflowMetricInputEntry[] = currentForPeriod.map((row) => ({
      sourceCategoryId: row.sourceCategoryId,
      rawName: row.rawName,
      rawPath: row.rawPath,
      amount: row.amount,
      managerialCategoryId: selectCashflowMappingForPeriod(
        mappingsBySource.get(row.sourceCategoryId) ?? [],
        period.year,
        period.month,
      )?.managerialCategoryId ?? null,
    }));
    const incomingMetricEntries: CashflowMetricInputEntry[] = [];
    let pendingMapping = false;
    for (const category of parsed.categories) {
      const amount = category.amounts.find(
        (candidate) =>
          candidate.year === period.year && candidate.month === period.month,
      );
      if (!amount) continue;
      const source = classification.knownByKey.get(
        `${category.rawPath}|${category.normalizedName}`,
      );
      if (!source) {
        pendingMapping = true;
        continue;
      }
      const managerialCategoryId =
        classification.managerialCategoryBySourcePeriod.get(
          sourcePeriodKey(source.id, period.year, period.month),
        ) ?? null;
      if (managerialCategoryId == null) pendingMapping = true;
      incomingMetricEntries.push({
        sourceCategoryId: source.id,
        rawName: category.rawName,
        rawPath: category.rawPath,
        amount: amount.amount,
        managerialCategoryId,
      });
    }

    if (pendingMapping) {
      periodImpacts.push({
        ...period,
        state,
        comparison: "pending_mapping",
        willReplace: true,
        hasMaterialChange: false,
        deltas: [],
        warning: "Mapeie todas as categorias para calcular as alterações financeiras.",
        valueAtRisk: null,
      });
      continue;
    }

    const deltas = compareMetrics(
      currentMetricEntries,
      incomingMetricEntries,
      managerialCategories,
    );
    periodImpacts.push({
      ...period,
      state,
      comparison: deltas.length > 0 ? "changed" : "unchanged",
      willReplace: true,
      hasMaterialChange: deltas.length > 0,
      deltas,
      warning: null,
      valueAtRisk: null,
    });
  }

  const blockedPeriods = periodImpacts
    .filter((impact) => impact.state === "published" && impact.hasMaterialChange)
    .map((impact) => ({
      year: impact.year,
      month: impact.month,
      state: "published" as const,
    }));
  const blockingMessage = buildBlockedImportMessage(periodImpacts);
  return {
    authoritativeRange,
    authoritativePeriods,
    replacementPeriods,
    headerPaddingPeriods,
    periodImpacts,
    blockedPeriods,
    confirmationBlocked: blockedPeriods.length > 0,
    blockingMessage,
  };
}