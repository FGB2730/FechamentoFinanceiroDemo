import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const chartsSource = readFileSync(
  new URL("./dashboard-charts.tsx", import.meta.url),
  "utf8",
);
const dataViewSource = readFileSync(
  new URL("./dashboard-data-view.tsx", import.meta.url),
  "utf8",
);

describe("Dashboard chart contract", () => {
  it("uses the generated kpi hooks and rolling series", () => {
    expect(chartsSource).toContain("data.rollingSeries");
    expect(dataViewSource).toContain("useGetDashboardKpis");
    expect(dataViewSource).not.toMatch(/\bfetch\s*\(/);
    expect(dataViewSource).not.toMatch(/\buseQuery\s*\(/);
  });

  it("renders the YoY hero as grouped bars and preserves line gaps", () => {
    const heroStart = chartsSource.indexOf("export function FaturamentoHeroChart");
    const heroEnd = chartsSource.indexOf("export function MargemOperacionalChart");
    const heroSource = chartsSource.slice(heroStart, heroEnd);

    expect(heroSource).toContain("<BarChart");
    expect(heroSource).toContain('dataKey="selected"');
    expect(heroSource).toContain('dataKey="previous"');
    expect(heroSource).not.toContain("<ComposedChart");
    expect(chartsSource.match(/connectNulls=\{false\}/g)).toHaveLength(2);
    expect(chartsSource).toContain('dataKey="caixa"');
  });

  it("uses Receita Liquida composition", () => {
    expect(chartsSource).toContain(
      "data.operatingAnalysis.custoTotalServico.total",
    );
    expect(chartsSource).toContain(
      "data.operatingAnalysis.custoTotalServico.equipe",
    );
    expect(chartsSource).toContain(
      "data.operatingAnalysis.custoTotalServico.deslocamento",
    );
    expect(chartsSource).toContain(
      "data.operatingAnalysis.custoTotalServico.materiais",
    );
    expect(chartsSource).toContain(
      "data.operatingAnalysis.custoTotalServico.instrumentos",
    );
    expect(chartsSource).toContain("data.operatingAnalysis.estrutura.total");
    expect(chartsSource).toContain(
      "data.operatingAnalysis.resultadoOperacional",
    );
  });

  it("includes analytical help messages", () => {
    // Check some of the new tooltip texts we implemented to ensure they are there
    for (const message of [
      "Comparativo anual por competência",
      "Resultado operacional dividido pela receita líquida",
    ]) {
      expect(chartsSource).toContain(message);
    }
  });
});
