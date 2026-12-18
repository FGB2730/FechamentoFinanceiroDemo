import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  new URL("../src/lib/dashboardKpis.ts", import.meta.url),
  "utf8",
);

describe("Dashboard KPI series architecture", () => {
  it("keeps investment aggregation out of the monthly analytical series", () => {
    const start = source.indexOf(
      "async function buildPublishedMonthlyAnalytics",
    );
    const end = source.indexOf(
      "export async function buildDashboardKpis",
    );
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);

    const seriesBuilder = source.slice(start, end);
    expect(seriesBuilder).toContain("loadCashflow(period)");
    expect(seriesBuilder).not.toContain("buildInvestmentSummary");
    expect(seriesBuilder).not.toContain("computeReconciliation");
  });
});