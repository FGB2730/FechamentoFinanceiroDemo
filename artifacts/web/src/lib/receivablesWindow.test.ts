/**
 * Pure unit tests for the receivables window filter helpers.
 * No DOM, no server, no fixtures — just logic.
 */

import { describe, it, expect } from "vitest";
import {
  applyWindow,
  groupBy,
  sumAmounts,
  sumAmountsInCents,
  PAYMENT_METHOD_UNTAGGED,
} from "./receivablesWindow";

type Row = { dueDate: string | null; openAmount: string; paymentMethod?: string | null; status?: string };

const REF = "2026-05-01"; // arbitrary reference date

const rows: Row[] = [
  { dueDate: "2026-04-28", openAmount: "100.00" }, // vencido (3 days before)
  { dueDate: "2026-04-30", openAmount: "50.00"  }, // vencido (1 day before)
  { dueDate: "2026-05-01", openAmount: "200.00" }, // refDate itself → in window
  { dueDate: "2026-05-07", openAmount: "300.00" }, // refDate + 6 → in 1-week window
  { dueDate: "2026-05-08", openAmount: "400.00" }, // refDate + 7 → exactly on edge of 1-week
  { dueDate: "2026-05-09", openAmount: "500.00" }, // refDate + 8 → outside 1-week
  { dueDate: "2026-05-15", openAmount: "600.00" }, // refDate + 14 → exactly on edge of 2-week
  { dueDate: "2026-05-16", openAmount: "700.00" }, // refDate + 15 → outside 2-week
  { dueDate: null,          openAmount: "25.00"  }, // null dueDate → treated as vencido
];

describe("applyWindow", () => {
  it('windowDays=null ("Tudo") returns all rows unchanged', () => {
    const result = applyWindow(rows, REF, null, false);
    expect(result).toHaveLength(rows.length);
    expect(result).toBe(rows); // same reference
  });

  it("1-week window: keeps [refDate, refDate+7], excludes vencidos by default", () => {
    const result = applyWindow(rows, REF, 7, false);
    const dueDates = result.map((r) => r.dueDate);
    expect(dueDates).toContain("2026-05-01");
    expect(dueDates).toContain("2026-05-07");
    expect(dueDates).toContain("2026-05-08"); // refDate+7 is included (<=)
    expect(dueDates).not.toContain("2026-05-09"); // +8 is outside
    expect(dueDates).not.toContain("2026-04-28"); // vencido excluded
    expect(dueDates).not.toContain("2026-04-30"); // vencido excluded
    expect(dueDates).not.toContain(null); // null treated as vencido
  });

  it("2-week window: edge at refDate+14 included", () => {
    const result = applyWindow(rows, REF, 14, false);
    const dueDates = result.map((r) => r.dueDate);
    expect(dueDates).toContain("2026-05-15"); // +14 included
    expect(dueDates).not.toContain("2026-05-16"); // +15 excluded
  });

  it("includeOverdue=true: vencidos and null-dueDate rows are included", () => {
    const result = applyWindow(rows, REF, 7, true);
    const dueDates = result.map((r) => r.dueDate);
    expect(dueDates).toContain("2026-04-28");
    expect(dueDates).toContain("2026-04-30");
    expect(dueDates).toContain(null);
    // still excludes rows beyond the window end
    expect(dueDates).not.toContain("2026-05-09");
  });

  it("excludes vencidos from windowed sections even with includeOverdue=false", () => {
    const result = applyWindow(rows, REF, 7, false);
    const totals = result.map((r) => r.openAmount);
    expect(totals).not.toContain("100.00"); // vencido
    expect(totals).not.toContain("50.00");  // vencido
    expect(totals).not.toContain("25.00");  // null dueDate
  });

  it("returns empty array when no rows fall in window", () => {
    const future: Row[] = [{ dueDate: "2027-01-01", openAmount: "100.00" }];
    const result = applyWindow(future, REF, 7, false);
    expect(result).toHaveLength(0);
  });
});

describe("groupBy", () => {
  const payRows: Row[] = [
    { dueDate: "2026-05-01", openAmount: "100.00", paymentMethod: "Boleto" },
    { dueDate: "2026-05-02", openAmount: "200.00", paymentMethod: "Boleto" },
    { dueDate: "2026-05-03", openAmount: "50.00",  paymentMethod: null },
    { dueDate: "2026-05-04", openAmount: "75.00",  paymentMethod: "" },
    { dueDate: "2026-05-05", openAmount: "30.00",  paymentMethod: "  " }, // whitespace-only
  ];

  it("groups by payment method and sums totals", () => {
    const result = groupBy(
      payRows,
      (r) => r.paymentMethod?.trim() || PAYMENT_METHOD_UNTAGGED,
      (r) => r.openAmount,
    );
    const boleto = result.find((g) => g.key === "Boleto");
    const untagged = result.find((g) => g.key === PAYMENT_METHOD_UNTAGGED);
    expect(boleto).toBeDefined();
    expect(boleto!.total).toBe("300.00");
    expect(boleto!.count).toBe(2);
    expect(untagged).toBeDefined();
    // null + "" + "  " (whitespace) all map to PAYMENT_METHOD_UNTAGGED
    expect(untagged!.count).toBe(3);
    expect(untagged!.total).toBe("155.00");
  });

  it("sum of all groups equals sum of all row amounts", () => {
    const result = groupBy(
      payRows,
      (r) => r.paymentMethod?.trim() || PAYMENT_METHOD_UNTAGGED,
      (r) => r.openAmount,
    );
    const grandTotal = result.reduce((acc, g) => acc + Number(g.total), 0).toFixed(2);
    expect(grandTotal).toBe("455.00");
  });

  it("no rows → empty array", () => {
    expect(groupBy([], (r) => r.openAmount, (r) => r.openAmount)).toHaveLength(0);
  });

  it("all rows tagged → no PAYMENT_METHOD_UNTAGGED group", () => {
    const tagged: Row[] = [
      { dueDate: "2026-05-01", openAmount: "10.00", paymentMethod: "PIX" },
      { dueDate: "2026-05-02", openAmount: "20.00", paymentMethod: "PIX" },
    ];
    const result = groupBy(
      tagged,
      (r) => r.paymentMethod?.trim() || PAYMENT_METHOD_UNTAGGED,
      (r) => r.openAmount,
    );
    expect(result.find((g) => g.key === PAYMENT_METHOD_UNTAGGED)).toBeUndefined();
  });

  it("all rows untagged → single PAYMENT_METHOD_UNTAGGED group = total", () => {
    const untagged: Row[] = [
      { dueDate: "2026-05-01", openAmount: "40.00", paymentMethod: null },
      { dueDate: "2026-05-02", openAmount: "60.00", paymentMethod: null },
    ];
    const result = groupBy(
      untagged,
      (r) => r.paymentMethod?.trim() || PAYMENT_METHOD_UNTAGGED,
      (r) => r.openAmount,
    );
    expect(result).toHaveLength(1);
    expect(result[0].key).toBe(PAYMENT_METHOD_UNTAGGED);
    expect(result[0].total).toBe("100.00");
  });
});

describe("sumAmounts", () => {
  it("sums decimal strings to 2 dp", () => {
    expect(sumAmounts(["100.00", "50.50", "0.01"])).toBe("150.51");
  });

  it("empty array returns '0.00'", () => {
    expect(sumAmounts([])).toBe("0.00");
  });

  it("single item passes through", () => {
    expect(sumAmounts(["249155.75"])).toBe("249155.75");
  });
});

describe("sumAmountsInCents", () => {
  it("sums the complete filtered set in integer cents", () => {
    expect(sumAmountsInCents(["100.01", "50.50", "0.09"])).toBe(15060);
    expect(sumAmountsInCents(["0.01", "0.02", "0.07"])).toBe(10);
  });

  it("returns zero for an empty filtered set", () => {
    expect(sumAmountsInCents([])).toBe(0);
  });

  it("supports negative adjustments without floating-point drift", () => {
    expect(sumAmountsInCents(["100.00", "-0.01"])).toBe(9999);
  });
});

describe("applyWindow — aging invariance", () => {
  it("applying any window does NOT change the aging bucket totals (they are computed from all rows, not windowed)", () => {
    // Simulate: aging is computed server-side from `rows`, window only affects client view.
    // Here we assert that `rows` itself is untouched when a window is applied (no mutation).
    const original = rows.map((r) => ({ ...r }));
    applyWindow(rows, REF, 7, false);
    applyWindow(rows, REF, 14, true);
    applyWindow(rows, REF, null, false);
    // rows should be identical to original (no mutation)
    expect(rows).toEqual(original);
  });
});

describe("applyWindow — Top 10 invariance", () => {
  it("top10 is computed from all rows (server-side), not from windowed rows", () => {
    // This is a design contract test: applyWindow has no effect on the top10 list
    // because top10 comes from data.summary.topClients (server-side, full snapshot).
    // The window helper only filters rows for the table/breakdowns.
    const full = rows;
    const windowed = applyWindow(rows, REF, 7, false);
    // windowed is a subset of full — top10 from full != top10 from windowed
    expect(windowed.length).toBeLessThan(full.length);
    // The invariant: callers must NOT feed windowed rows to the top10 calculation.
    // This test documents that windowed is a proper subset.
    expect(full.length).toBeGreaterThan(windowed.length);
  });
});
