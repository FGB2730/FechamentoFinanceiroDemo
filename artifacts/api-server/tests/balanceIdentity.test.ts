import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { like } from "drizzle-orm";
import {
  cashflowEntriesTable,
  db,
  importsTable,
  sourceCategoriesTable,
} from "@workspace/db";
import { computeBalanceIdentity } from "../src/lib/closingChecks";

const YEAR = 2088;
const PREFIX = "BALANCE-IDENTITY-TEST";

async function cleanup(): Promise<void> {
  await db.delete(importsTable).where(like(importsTable.originalFilename, `${PREFIX}%`));
  await db.delete(sourceCategoriesTable).where(like(sourceCategoriesTable.rawName, `${PREFIX}%`));
}

async function seedImport(
  month: number,
  opening: string | null,
  closing: string | null,
  importedAt = new Date(`2088-${String(month).padStart(2, "0")}-15T12:00:00Z`),
) {
  const [row] = await db
    .insert(importsTable)
    .values({
      kind: "cashflow_csv",
      originalFilename: `${PREFIX}-${month}-${opening}-${closing}-${Date.now()}.csv`,
      fileHash: `${PREFIX}-${month}-${opening}-${closing}-${Date.now()}-${Math.random()}`,
      bytes: 1,
      rowCount: 0,
      importedAt,
      status: "success",
      coveredPeriods: [{ year: YEAR, month }],
      rawPayload: {
        parsed: {
          monthlyTotals: [
            {
              year: YEAR,
              month,
              saldoInicialCaixa: opening,
              saldoFinalCaixa: closing,
            },
          ],
        },
      },
    })
    .returning({ id: importsTable.id });
  return row!.id;
}

async function seedSource(month: number): Promise<number> {
  const [source] = await db
    .insert(sourceCategoriesTable)
    .values({
      rawName: `${PREFIX}-${month}`,
      rawPath: `${PREFIX} > ${month}`,
      normalizedName: `${PREFIX.toLowerCase()}-${month}`,
    })
    .returning({ id: sourceCategoriesTable.id });
  return source!.id;
}

beforeEach(cleanup);
afterAll(cleanup);

describe("computeBalanceIdentity", () => {
  it("sums only current positive inflows and negative outflows", async () => {
    const month = 1;
    const importId = await seedImport(month, "100.00", "90.00");
    const sourceCategoryId = await seedSource(month);
    await db.insert(cashflowEntriesTable).values([
      { importId, sourceCategoryId, year: YEAR, month, amount: "20.00", isCurrent: true },
      { importId, sourceCategoryId, year: YEAR, month, amount: "-30.00", isCurrent: true },
      { importId, sourceCategoryId, year: YEAR, month, amount: "999.00", isCurrent: false },
    ]);

    expect(await computeBalanceIdentity(YEAR, month)).toMatchObject({
      state: "ok",
      openingBalance: "100.00",
      currentInflows: "20.00",
      currentOutflows: "-30.00",
      closingBalance: "90.00",
      residual: "0.00",
    });
  });

  it("is not evaluable when either imported balance is missing", async () => {
    await seedImport(2, null, "10.00");
    await seedImport(3, "10.00", null);
    expect((await computeBalanceIdentity(YEAR, 2)).state).toBe("not_evaluable");
    expect((await computeBalanceIdentity(YEAR, 2)).residual).toBeNull();
    expect((await computeBalanceIdentity(YEAR, 3)).state).toBe("not_evaluable");
  });

  it("accepts an absolute residual exactly equal to 0.01", async () => {
    const importId = await seedImport(4, "100.00", "100.00");
    const sourceCategoryId = await seedSource(4);
    await db.insert(cashflowEntriesTable).values({
      importId,
      sourceCategoryId,
      year: YEAR,
      month: 4,
      amount: "-0.01",
      isCurrent: true,
    });
    expect(await computeBalanceIdentity(YEAR, 4)).toMatchObject({
      state: "ok",
      residual: "-0.01",
      tolerance: "0.01",
    });
  });

  it("breaks equal importedAt ties by the greater import id", async () => {
    const importedAt = new Date("2088-05-15T12:00:00Z");
    const olderId = await seedImport(5, "10.00", "10.00", importedAt);
    const newerId = await seedImport(5, "20.00", "20.00", importedAt);
    expect(newerId).toBeGreaterThan(olderId);
    expect(await computeBalanceIdentity(YEAR, 5)).toMatchObject({
      openingBalance: "20.00",
      closingBalance: "20.00",
      residual: "0.00",
    });
  });

  it("normalizes floating-point negative zero to 0.00", async () => {
    const importId = await seedImport(6, "2548.57", "18990.68");
    const sourceCategoryId = await seedSource(6);
    await db.insert(cashflowEntriesTable).values([
      { importId, sourceCategoryId, year: YEAR, month: 6, amount: "257433.59", isCurrent: true },
      { importId, sourceCategoryId, year: YEAR, month: 6, amount: "-240991.48", isCurrent: true },
    ]);

    expect(await computeBalanceIdentity(YEAR, 6)).toMatchObject({
      state: "ok",
      residual: "0.00",
    });
  });
});