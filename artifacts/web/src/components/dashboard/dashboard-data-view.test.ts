import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  new URL("./dashboard-data-view.tsx", import.meta.url),
  "utf8",
);

describe("Dashboard viewer data boundaries", () => {
  it("uses only the generated published Dashboard hooks", () => {
    expect(source).toContain("useGetDashboardKpis");
    expect(source).toContain("useGetDashboardInvestments");
    expect(source).toContain("<ExecutiveKpisGrid data={kpis} />");
    expect(source).not.toMatch(/\bfetch\s*\(/);
    expect(source).not.toMatch(/\buseQuery\s*\(/);
  });

  it("never calls an ungated cashflow route", () => {
    expect(source).not.toContain("/cashflow");
    expect(source).not.toContain("useGetCashflow");
    expect(source).not.toContain("useGetCashflowTimeseries");
  });
});