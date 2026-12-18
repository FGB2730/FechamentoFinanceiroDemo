import { beforeAll, afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import app from "../src/app";
import { db, investmentBanksTable, investmentProductsTable, investmentPositionsTable, investmentEventsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { buildInvestmentSummary } from "../src/lib/investmentSummary";
import { aggregateSeriesMonth, computeMonthYield, isInvestmentBaseMonth, toCents } from "../src/domain/investments";

let cookie = "";
let bankId: number;
let productId: number;
let laterId: number;
let beforeJan: Awaited<ReturnType<typeof buildInvestmentSummary>>;
let beforeFeb: Awaited<ReturnType<typeof buildInvestmentSummary>>;

beforeAll(async () => {
  const login = await request(app).post("/api/auth/login").send({
    email: "demo-admin@atlas-exemplo.com.br", password: process.env.ADMIN_PASSWORD,
  });
  expect(login.status).toBe(200);
  cookie = login.headers["set-cookie"].map((c: string) => c.split(";")[0]).join("; ");
  beforeJan = await buildInvestmentSummary(2025, 1);
  beforeFeb = await buildInvestmentSummary(2025, 2);
  const [bank] = await db.insert(investmentBanksTable).values({ name: "BASE-MONTH fixture" }).returning();
  bankId = bank!.id;
  const products = await db.insert(investmentProductsTable).values([
    { bankId, name: "BASE-MONTH opening", kind: "cdb", activeFromYear: 2025, activeFromMonth: 1, activeToYear: 2025, activeToMonth: 2 },
    { bankId, name: "BASE-MONTH purchase", kind: "cdb", activeFromYear: 2025, activeFromMonth: 5, activeToYear: 2025, activeToMonth: 5 },
  ]).returning();
  productId = products[0]!.id;
  laterId = products[1]!.id;
  await db.insert(investmentEventsTable).values([
    { investmentProductId: productId, year: 2025, month: 1, kind: "aporte", amount: "10000.00" },
    { investmentProductId: laterId, year: 2025, month: 5, kind: "aporte", amount: "1000.00" },
  ]);
  await db.insert(investmentPositionsTable).values([
    { investmentProductId: productId, year: 2025, month: 1, grossValue: "11000.00", irProvision: "100.00", netValue: "10900.00", monthYield: "1000.00" },
    { investmentProductId: productId, year: 2025, month: 2, grossValue: "11100.00", irProvision: "110.00", netValue: "10990.00", monthYield: "9999.00" },
    { investmentProductId: laterId, year: 2025, month: 5, grossValue: "1010.00", irProvision: "2.00", netValue: "1008.00", monthYield: "10.00" },
  ]);
});

afterAll(async () => {
  for (const id of [productId, laterId].filter(Boolean)) {
    await db.delete(investmentPositionsTable).where(eq(investmentPositionsTable.investmentProductId, id));
    await db.delete(investmentEventsTable).where(eq(investmentEventsTable.investmentProductId, id));
    await db.delete(investmentProductsTable).where(eq(investmentProductsTable.id, id));
  }
  if (bankId) await db.delete(investmentBanksTable).where(eq(investmentBanksTable.id, bankId));
});

describe("DEC-50 investment base month", () => {
  it("identifies only January 2025, without changing the underlying formula", () => {
    for (const year of [2024, 2025, 2026]) {
      for (let month = 1; month <= 12; month++) {
        expect(isInvestmentBaseMonth(year, month)).toBe(year === 2025 && month === 1);
      }
    }
    expect(computeMonthYield({ grossCurrent: "11000.00", grossPrevious: null, aportes: "10000.00", resgates: "0.00" })).toBe("1000.00");
  });

  it("nulls only base-month yield, preserving gross, net, principal and accumulated yield", async () => {
    const s = await buildInvestmentSummary(2025, 1);
    expect(s.isBaseMonth).toBe(true);
    expect(s.monthYieldTotal).toBeNull();
    expect(s.byProduct.every((p) => p.monthYield === null)).toBe(true);
    expect(s.byProduct.find((p) => p.productId === productId)).toMatchObject({
      grossValue: "11000.00", irProvision: "100.00", netValue: "10900.00",
      effectivePrincipal: "10000.00", accumulatedYield: "1000.00", monthReturn: null,
    });
    expect(toCents(s.grossTotal) - toCents(beforeJan.grossTotal)).toBe(1100000);
    expect(toCents(s.netTotal) - toCents(beforeJan.netTotal)).toBe(1090000);
    expect(toCents(s.effectivePrincipalTotal) - toCents(beforeJan.effectivePrincipalTotal)).toBe(1000000);
    expect(s.series[0]).toMatchObject({ isBaseMonth: true, monthYieldTotal: null, monthReturn: null, grossTotal: s.grossTotal, netTotal: s.netTotal, effectivePrincipalTotal: s.effectivePrincipalTotal });
  });

  it("keeps February yield and YTD logic, ignoring the stored yield column", async () => {
    const s = await buildInvestmentSummary(2025, 2);
    expect(s.isBaseMonth).toBe(false);
    expect(s.byProduct.find((p) => p.productId === productId)).toMatchObject({
      monthYield: "100.00", monthReturn: 100 / 11000, accumulatedYield: "1100.00",
    });
    expect(toCents(s.monthYieldTotal!) - toCents(beforeFeb.monthYieldTotal!)).toBe(10000);
    expect(toCents(s.grossTotal) - toCents(beforeFeb.grossTotal)).toBe(1110000);
    expect(toCents(s.netTotal) - toCents(beforeFeb.netTotal)).toBe(1099000);
    expect(toCents(s.effectivePrincipalTotal) - toCents(beforeFeb.effectivePrincipalTotal)).toBe(1000000);
    expect(s.ytdReturn).toBeCloseTo(s.monthReturn!, 12);
    expect(s.series.filter((p) => p.isBaseMonth)).toHaveLength(1);
    expect(s.series.at(-1)).toMatchObject({ isBaseMonth: false, monthYieldTotal: s.monthYieldTotal, monthReturn: s.monthReturn });
  });

  it("keeps a real purchase's first-month yield after the base month", async () => {
    const s = await buildInvestmentSummary(2025, 5);
    expect(s.byProduct.find((p) => p.productId === laterId)).toMatchObject({ monthYield: "10.00", monthReturn: null });
    expect(s.series.filter((p) => p.isBaseMonth).map((p) => [p.year, p.month])).toEqual([[2025, 1]]);
  });

  it("returns null base yield in positions GET but derives other months at read time", async () => {
    const jan = await request(app).get("/api/investments/positions/2025/1").set("Cookie", cookie);
    expect(jan.status).toBe(200);
    expect(jan.body.isBaseMonth).toBe(true);
    expect(jan.body.rows.every((p: { monthYield: unknown }) => p.monthYield === null)).toBe(true);
    const feb = await request(app).get("/api/investments/positions/2025/2").set("Cookie", cookie);
    expect(feb.status).toBe(200);
    expect(feb.body.isBaseMonth).toBe(false);
    expect(feb.body.rows.find((p: { investmentProductId: number }) => p.investmentProductId === productId).monthYield).toBe("100.00");
  });

  it("flags the base month even without a position, without changing later gaps", () => {
    expect(aggregateSeriesMonth(2025, 1, [])).toMatchObject({ isBaseMonth: true, monthYieldTotal: null, monthReturn: null, grossTotal: null });
    expect(aggregateSeriesMonth(2025, 3, [])).toMatchObject({ isBaseMonth: false, monthYieldTotal: null, monthReturn: null, grossTotal: null });
  });
});
