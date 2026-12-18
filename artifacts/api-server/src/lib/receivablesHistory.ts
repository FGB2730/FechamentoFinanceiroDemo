import { and, asc, desc, eq, gte, inArray, lt } from "drizzle-orm";
import {
  db,
  importsTable,
  manualReceivableAdjustmentsTable,
  receivableEntriesTable,
  type ReceivableStatus,
} from "@workspace/db";
import {
  closingPeriodFromReferenceDate,
  compareReceivablesPeriods,
  receivablesPeriodKey,
  type YearMonth,
} from "../domain/receivablesCompetence";
import { summarizeAging } from "./receivablesAging";

type ReceivablesImportCandidate = {
  id: number;
  rowCount: number;
  importedAt: Date;
  referenceDate: string | null;
};

export type HistoricalReceivableRow = {
  id: number;
  importId: number;
  clientName: string;
  referenceCode: string | null;
  dueDate: string | null;
  originalAmount: string;
  openAmount: string;
  paymentMethod: string | null;
  status: ReceivableStatus;
  invoiceNumber: string | null;
};

export type HistoricalReceivableAdjustment = {
  id: number;
  clientName: string;
  dueDate: string;
  amount: string;
};

export type ReceivablesSeriesPoint = YearMonth & {
  referenceDate: string;
  totalOpenAmount: string;
  overdueOpenAmount: string;
  totalRows: number;
  clientCount: number;
};

export type ReceivablesSnapshot = {
  point: ReceivablesSeriesPoint;
  importedRows: HistoricalReceivableRow[];
  adjustmentRows: HistoricalReceivableAdjustment[];
};

export type ReceivablesHistory = {
  series: ReceivablesSeriesPoint[];
  snapshotsByPeriod: Map<string, ReceivablesSnapshot>;
};

export class ReceivablesSnapshotInconsistentError extends Error {
  constructor() {
    super(
      "A fotografia de Contas a Receber está inconsistente e não pode ser publicada.",
    );
    this.name = "ReceivablesSnapshotInconsistentError";
  }
}

function shiftPeriod(period: YearMonth, monthOffset: number): YearMonth {
  const zeroBasedMonth = period.year * 12 + period.month - 1 + monthOffset;
  return {
    year: Math.floor(zeroBasedMonth / 12),
    month: (zeroBasedMonth % 12) + 1,
  };
}

function firstDayOfPeriod(period: YearMonth): string {
  return `${period.year}-${String(period.month).padStart(2, "0")}-01`;
}

export function selectLatestReceivableImportsByPeriod(
  candidates: ReceivablesImportCandidate[],
  allowedPeriods: YearMonth[],
  throughPeriod?: YearMonth,
) {
  const allowed = new Set(allowedPeriods.map(receivablesPeriodKey));
  const ordered = [...candidates].sort((left, right) => {
    const importedAtDifference =
      right.importedAt.getTime() - left.importedAt.getTime();
    return importedAtDifference || right.id - left.id;
  });
  const selectedByPeriod = new Map<
    string,
    ReceivablesImportCandidate & { period: YearMonth }
  >();

  for (const candidate of ordered) {
    const period = closingPeriodFromReferenceDate(candidate.referenceDate);
    if (
      !period ||
      !allowed.has(receivablesPeriodKey(period)) ||
      (throughPeriod &&
        compareReceivablesPeriods(period, throughPeriod) > 0)
    ) {
      continue;
    }
    const key = receivablesPeriodKey(period);
    if (!selectedByPeriod.has(key)) {
      selectedByPeriod.set(key, { ...candidate, period });
    }
  }

  return {
    latestSuccessfulImportId: ordered[0]?.id ?? null,
    selected: [...selectedByPeriod.values()].sort((left, right) =>
      compareReceivablesPeriods(left.period, right.period),
    ),
  };
}

function countClients(
  rows: Array<{ clientName: string }>,
): number {
  return new Set(
    rows.map((row) => row.clientName.trim()).filter((name) => name.length > 0),
  ).size;
}

export async function loadReceivablesHistory(
  allowedPeriods: YearMonth[],
  throughPeriod?: YearMonth,
): Promise<ReceivablesHistory> {
  if (allowedPeriods.length === 0) {
    return { series: [], snapshotsByPeriod: new Map() };
  }

  const scopedPeriods = allowedPeriods
    .filter(
      (period) =>
        !throughPeriod ||
        compareReceivablesPeriods(period, throughPeriod) <= 0,
    )
    .sort(compareReceivablesPeriods);
  if (scopedPeriods.length === 0) {
    return { series: [], snapshotsByPeriod: new Map() };
  }
  const referenceRangeStart = firstDayOfPeriod(
    shiftPeriod(scopedPeriods[0]!, 1),
  );
  const referenceRangeEnd = firstDayOfPeriod(
    shiftPeriod(scopedPeriods.at(-1)!, 2),
  );

  const [candidates, latestSuccessfulImports] = await Promise.all([
    db
      .select({
        id: importsTable.id,
        rowCount: importsTable.rowCount,
        importedAt: importsTable.importedAt,
        referenceDate: importsTable.referenceDate,
      })
      .from(importsTable)
      .where(
        and(
          eq(importsTable.kind, "receivables_xlsx"),
          eq(importsTable.status, "success"),
          gte(importsTable.referenceDate, referenceRangeStart),
          lt(importsTable.referenceDate, referenceRangeEnd),
        ),
      )
      .orderBy(desc(importsTable.importedAt), desc(importsTable.id)),
    db
      .select({ id: importsTable.id })
      .from(importsTable)
      .where(
        and(
          eq(importsTable.kind, "receivables_xlsx"),
          eq(importsTable.status, "success"),
        ),
      )
      .orderBy(desc(importsTable.importedAt), desc(importsTable.id))
      .limit(1),
  ]);
  const latestSuccessfulImportId = latestSuccessfulImports[0]?.id ?? null;

  const selection = selectLatestReceivableImportsByPeriod(
    candidates,
    allowedPeriods,
    throughPeriod,
  );
  if (selection.selected.length === 0) {
    return { series: [], snapshotsByPeriod: new Map() };
  }

  const selectedIds = selection.selected.map((candidate) => candidate.id);
  const importedRows = await db
    .select({
      id: receivableEntriesTable.id,
      importId: receivableEntriesTable.importId,
      clientName: receivableEntriesTable.clientName,
      referenceCode: receivableEntriesTable.referenceCode,
      dueDate: receivableEntriesTable.dueDate,
      originalAmount: receivableEntriesTable.originalAmount,
      openAmount: receivableEntriesTable.openAmount,
      paymentMethod: receivableEntriesTable.paymentMethod,
      status: receivableEntriesTable.status,
      invoiceNumber: receivableEntriesTable.invoiceNumber,
    })
    .from(receivableEntriesTable)
    .where(inArray(receivableEntriesTable.importId, selectedIds))
    .orderBy(
      asc(receivableEntriesTable.importId),
      asc(receivableEntriesTable.dueDate),
      asc(receivableEntriesTable.id),
    );

  const rowsByImport = new Map<number, HistoricalReceivableRow[]>();
  for (const row of importedRows) {
    const rows = rowsByImport.get(row.importId) ?? [];
    rows.push(row);
    rowsByImport.set(row.importId, rows);
  }

  const includesCurrentSnapshot = selection.selected.some(
    (candidate) => candidate.id === latestSuccessfulImportId,
  );
  const activeAdjustments = includesCurrentSnapshot
    ? await db
        .select({
          id: manualReceivableAdjustmentsTable.id,
          clientName: manualReceivableAdjustmentsTable.clientName,
          dueDate: manualReceivableAdjustmentsTable.dueDate,
          amount: manualReceivableAdjustmentsTable.amount,
        })
        .from(manualReceivableAdjustmentsTable)
        .where(eq(manualReceivableAdjustmentsTable.active, true))
        .orderBy(
          asc(manualReceivableAdjustmentsTable.dueDate),
          asc(manualReceivableAdjustmentsTable.id),
        )
    : [];

  const snapshotsByPeriod = new Map<string, ReceivablesSnapshot>();
  for (const candidate of selection.selected) {
    const rows = rowsByImport.get(candidate.id) ?? [];
    if (rows.length !== candidate.rowCount) {
      throw new ReceivablesSnapshotInconsistentError();
    }
    const adjustmentRows =
      candidate.id === latestSuccessfulImportId
        ? activeAdjustments
        : [];
    const aggregateRows = [
      ...rows.map((row) => ({
        clientName: row.clientName,
        dueDate: row.dueDate,
        openAmount: row.openAmount,
      })),
      ...adjustmentRows.map((row) => ({
        clientName: row.clientName,
        dueDate: row.dueDate,
        openAmount: row.amount,
      })),
    ];
    const aging = summarizeAging(aggregateRows, candidate.referenceDate!);
    const point: ReceivablesSeriesPoint = {
      ...candidate.period,
      referenceDate: candidate.referenceDate!,
      totalOpenAmount: aging.totalOpen,
      overdueOpenAmount: aging.byBucket.vencido.total,
      totalRows: aggregateRows.length,
      clientCount: countClients(aggregateRows),
    };
    snapshotsByPeriod.set(receivablesPeriodKey(candidate.period), {
      point,
      importedRows: rows,
      adjustmentRows,
    });
  }

  return {
    series: [...snapshotsByPeriod.values()].map((snapshot) => snapshot.point),
    snapshotsByPeriod,
  };
}