/**
 * CapEx Imóveis / Sede — financial classification.
 *
 * Verifies that CAPEX_IMOV_TER (Terreno) and CAPEX_IMOV_OBR (Construção / Obras da Sede)
 * roll up into CAPEX_IMOV and CAPEX in the cash bridge without affecting either
 * Resultado Operacional or Resultado Gerencial.
 */
import { describe, expect, it } from "vitest";
import { pool } from "@workspace/db";
import {
  computeCashflowMetrics,
  type CashflowReport,
  type ManagerialCategoryDefinition,
} from "../src/lib/cashflowReport";
import { deriveResultadoGerencial } from "../src/domain/dashboardKpis";

describe("CapEx Imóveis / Sede — financial classification", () => {
  it("counts a Terreno payment as CapEx in the cash bridge, outside both results", async () => {
    const cats = await pool.query(
      `SELECT id, code, name_pt AS "namePt", parent_id AS "parentId", kind,
              affects_operating_result AS "affectsOperatingResult", sort_order AS "sortOrder"
         FROM managerial_categories`,
    );
    const allCats = cats.rows as ManagerialCategoryDefinition[];
    const id = (code: string) => allCats.find((c) => c.code === code)!.id;

    const base = [
      { sourceCategoryId: 1, rawName: "Vendas", rawPath: "Vendas", amount: "1000.00", managerialCategoryId: id("RECV_OP_VEND") },
      { sourceCategoryId: 2, rawName: "Aluguel", rawPath: "Aluguel", amount: "-200.00", managerialCategoryId: id("DESP_ADM_ALU") },
      { sourceCategoryId: 3, rawName: "Tarifas", rawPath: "Tarifas", amount: "-10.00", managerialCategoryId: id("DESP_FIN_TAR") },
    ];
    const terreno = {
      sourceCategoryId: 4,
      rawName: "Aquisição de terreno/Sede",
      rawPath: "Investimentos Imobilizado > Aquisição de terreno/Sede",
      amount: "-32831.96",
      managerialCategoryId: id("CAPEX_IMOV_TER"),
    };

    const without = computeCashflowMetrics(base, allCats);
    const withLand = computeCashflowMetrics([...base, terreno], allCats);

    const capexRoot = withLand.categories.find((c) => c.code === "CAPEX")!;
    const group = capexRoot.children.find((c) => c.code === "CAPEX_IMOV")!;
    const leaf = group.children.find((c) => c.code === "CAPEX_IMOV_TER")!;
    expect(leaf.amount).toBe(-32831.96);
    expect(group.amount).toBe(-32831.96);
    expect(capexRoot.amount).toBe(-32831.96);

    expect(withLand.operatingSummary.resultadoOperacional).toBe(
      without.operatingSummary.resultadoOperacional,
    );
    expect(withLand.operatingSummary.nonOperatingMovements).toBeCloseTo(
      without.operatingSummary.nonOperatingMovements - 32831.96,
      2,
    );
    expect(withLand.totals.resultado).toBeCloseTo(without.totals.resultado - 32831.96, 2);
    expect(withLand.unmapped).toHaveLength(0);

    const asReport = (m: typeof without): CashflowReport => ({
      year: 2099, month: 1, hasData: true, importInfo: null, latestAvailable: null,
      totals: { ...m.totals, saldoFinal: null },
      operatingSummary: m.operatingSummary, categories: m.categories, unmapped: m.unmapped,
    });
    expect(deriveResultadoGerencial(asReport(withLand))).toBe(
      deriveResultadoGerencial(asReport(without)),
    );

    // Construção / Obras da Sede behaves the same way and sums with Terreno.
    const obras = {
      sourceCategoryId: 5,
      rawName: "Obras da sede",
      rawPath: "Investimentos Imobilizado > Obras da sede",
      amount: "-1000.00",
      managerialCategoryId: id("CAPEX_IMOV_OBR"),
    };
    const withBoth = computeCashflowMetrics([...base, terreno, obras], allCats);
    const bothGroup = withBoth.categories
      .find((c) => c.code === "CAPEX")!
      .children.find((c) => c.code === "CAPEX_IMOV")!;
    expect(bothGroup.children.find((c) => c.code === "CAPEX_IMOV_OBR")!.amount).toBe(-1000);
    expect(bothGroup.amount).toBeCloseTo(-33831.96, 2);
    expect(withBoth.operatingSummary.resultadoOperacional).toBe(
      without.operatingSummary.resultadoOperacional,
    );
    expect(deriveResultadoGerencial(asReport(withBoth))).toBe(
      deriveResultadoGerencial(asReport(without)),
    );
  });
});
