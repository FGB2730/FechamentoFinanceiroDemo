// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { InvestmentSummaryResponse } from "@workspace/api-client-react";
import { VisaoContent, MonthlyYieldTooltip, PositionsTab, toSeriesPoints } from "./investimentos";
import { InvestmentsSummaryCard } from "@/components/dashboard/dashboard-components";
import { INVESTMENT_BASE_MONTH_EXPLANATION } from "@/lib/investment-display";

vi.mock("recharts", async (original) => ({
  ...await original<typeof import("recharts")>(),
  ResponsiveContainer: () => null,
}));
vi.mock("@/contexts/period-context", () => ({ usePeriod: () => ({ period: { year: 2025, month: 1 } }) }));
vi.mock("@workspace/api-client-react", async (original) => ({
  ...await original<typeof import("@workspace/api-client-react")>(),
  getInvestmentPositions: vi.fn(async () => ({
    year: 2025, month: 1, isBaseMonth: true,
    rows: [{ investmentProductId: 1, productName: "CDB teste", bankName: "Banco teste", kind: "cdb", principalAmount: "10000.00", grossValue: "11000.00", irProvision: "100.00", netValue: "10900.00", monthYield: null }],
  })),
}));

afterEach(cleanup);

function summary(base = true): InvestmentSummaryResponse {
  return {
    year: 2025, month: base ? 1 : 2, isBaseMonth: base,
    grossTotal: "11000.00", irTotal: "100.00", netTotal: "10900.00",
    effectivePrincipalTotal: "10000.00", monthYieldTotal: base ? null : "100.00",
    aportesTotal: "10000.00", resgatesTotal: "0.00", monthReturn: base ? null : 0.01, ytdReturn: base ? null : 0.01,
    byBank: [{ bankId: 1, bankName: "Banco teste", netValue: "10900.00" }],
    byProduct: [{
      productId: 1, productName: "CDB teste", bankName: "Banco teste", startDate: "2025-01-01",
      effectivePrincipal: "10000.00", grossValue: "11000.00", irProvision: "100.00", netValue: "10900.00",
      monthYield: base ? null : "100.00", monthReturn: base ? null : 0.01, accumulatedYield: "1000.00",
    }],
    series: [{ year: 2025, month: 1, isBaseMonth: true, grossTotal: "11000.00", netTotal: "10900.00", effectivePrincipalTotal: "10000.00", monthYieldTotal: null, monthReturn: null }],
  };
}

describe("DEC-50 investment display", () => {
  it("renders base yield as a dash in Visão and its product table, preserving totals", () => {
    render(<VisaoContent data={summary()} year={2025} month={1} />);
    expect(screen.getByTestId("visao-yield-total").textContent).toBe("—");
    expect(screen.getByTestId("visao-net-total").textContent).toContain("10.900,00");
    expect(screen.getByTestId("visao-product-1").children[6]?.textContent).toBe("—");
    expect(screen.getByText(INVESTMENT_BASE_MONTH_EXPLANATION)).toBeTruthy();
  });

  it("keeps later-month yield numeric without the current-month base explanation", () => {
    render(<VisaoContent data={summary(false)} year={2025} month={2} />);
    expect(screen.getByTestId("visao-yield-total").textContent).toContain("100,00");
    expect(screen.queryByText(INVESTMENT_BASE_MONTH_EXPLANATION)).toBeNull();
  });

  it("renders a dash and explanation in the Dashboard card", () => {
    render(<InvestmentsSummaryCard data={summary()} />);
    expect(screen.getByTestId("investments-yield").textContent).toBe("—");
    expect(screen.getByText(INVESTMENT_BASE_MONTH_EXPLANATION)).toBeTruthy();
  });

  it("keeps null chart data (no base-month bar) and explains the base-month tooltip", () => {
    const points = toSeriesPoints(summary().series);
    expect(points[0]).toMatchObject({ isBaseMonth: true, monthYield: null, monthReturn: null, net: 10900, principal: 10000 });
    render(<MonthlyYieldTooltip point={points[0]!} label="Jan/2025" />);
    expect(screen.getByText("Mês-base")).toBeTruthy();
    expect(screen.getByText(INVESTMENT_BASE_MONTH_EXPLANATION)).toBeTruthy();
    expect(screen.queryByText("Sem posição registrada")).toBeNull();
  });

  it("keeps the real-gap tooltip unchanged", () => {
    const point = { ...toSeriesPoints(summary().series)[0]!, isBaseMonth: false, net: null, principal: null };
    render(<MonthlyYieldTooltip point={point} label="Mar/2025" />);
    expect(screen.getByText("Sem posição registrada")).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.queryByText("Mês-base")).toBeNull();
  });

  it("renders a dash and explanation in Posições mensais", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><PositionsTab isAdmin={false} /></QueryClientProvider>);
    expect((await screen.findByTestId("position-monthYield-1")).textContent).toBe("—");
    expect(screen.getByText(INVESTMENT_BASE_MONTH_EXPLANATION)).toBeTruthy();
    client.clear();
  });
});
