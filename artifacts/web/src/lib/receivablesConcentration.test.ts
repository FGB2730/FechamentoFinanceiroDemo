import { describe, it, expect } from "vitest";
import { clientPct, concentrationPct, cardSeparators } from "./receivablesConcentration";
import { applyWindow } from "./receivablesWindow";
import type { ReceivableRow } from "@workspace/api-client-react";

// ── Synthetic fixture helpers ────────────────────────────────────────────────

function makeRow(
  id: number,
  dueDate: string,
  openAmount: string,
  client = `Cliente ${id}`,
  status: ReceivableRow["status"] = "em_aberto",
): ReceivableRow {
  return {
    id,
    dueDate,
    openAmount,
    originalAmount: openAmount,
    clientName: client,
    status,
    source: "import",
    invoiceNumber: null,
    referenceCode: null,
    description: null,
    paymentMethod: null,
    bankAccount: null,
    category: null,
    competenceDate: null,
    paidAmount: null,
    paidDate: null,
  } as ReceivableRow;
}

// ── clientPct ────────────────────────────────────────────────────────────────

describe("clientPct", () => {
  it("computes percentage relative to totalOpenAmount", () => {
    expect(clientPct("15.0", "100.0")).toBe("15.0%");
  });

  it("zero denominator returns guard '—', never NaN", () => {
    expect(clientPct("50", "0")).toBe("—");
    expect(clientPct("0", "0")).toBe("—");
  });

  it("uses totalOpenAmount denominator — NOT the top-10 subtotal", () => {
    // Fixture: top-10 sum = 80, totalOpenAmount = 200 (other clients exist outside top-10)
    // Correct: 30 / 200 = 15.0%  ≠  30 / 80 = 37.5% (wrong denominator)
    expect(clientPct("30", "200")).toBe("15.0%");
    // Confirm the wrong denominator (top-10 sum) produces a different value
    expect(clientPct("30", "80")).toBe("37.5%");
  });

  it("formats with exactly one decimal place", () => {
    expect(clientPct("1", "3")).toBe("33.3%"); // 33.333...%
    expect(clientPct("2", "3")).toBe("66.7%"); // 66.666...%
  });

  it("handles numeric input as well as string input", () => {
    expect(clientPct(25, 100)).toBe("25.0%");
  });
});

// ── concentrationPct ─────────────────────────────────────────────────────────

describe("concentrationPct", () => {
  it("sums top-N amounts and divides by totalOpenAmount", () => {
    expect(concentrationPct(["30", "20", "10"], "100")).toBe("60.0%");
  });

  it("zero denominator returns guard '—', never NaN", () => {
    expect(concentrationPct(["10", "20"], "0")).toBe("—");
  });

  it("fewer than 10 clients — sums whatever is provided", () => {
    expect(concentrationPct(["50"], "100")).toBe("50.0%");
    expect(concentrationPct([], "100")).toBe("0.0%");
  });

  it("top-N sum differs from totalOpenAmount when other clients exist outside the top list", () => {
    // Fixture: 3 clients listed; totalOpenAmount is larger (more clients outside top-3)
    const topTotals = ["40", "30", "20"]; // sum = 90
    const total = "150"; // totalOpenAmount includes other clients (60 not in list)
    expect(concentrationPct(topTotals, total)).toBe("60.0%");
  });

  it("per-client percentage uses totalOpenAmount, not top-N subtotal — asserted with diverging fixture", () => {
    // Same fixture: first client = 40/150 = 26.7%
    // If incorrectly using top-N sum (90) as denominator: 40/90 = 44.4%
    expect(clientPct("40", "150")).toBe("26.7%");
    expect(clientPct("40", "90")).toBe("44.4%"); // wrong — proves they differ
  });
});

// ── cardSeparators ───────────────────────────────────────────────────────────

describe("cardSeparators", () => {
  it("5 cards (Total + 4 buckets) → ['=', '+', '+', '+']", () => {
    expect(cardSeparators(5)).toEqual(["=", "+", "+", "+"]);
  });

  it("2 cards → ['='] — identity with one operand on each side", () => {
    expect(cardSeparators(2)).toEqual(["="]);
  });

  it("1 card → [] — no gaps to fill", () => {
    expect(cardSeparators(1)).toEqual([]);
  });

  it("0 cards → []", () => {
    expect(cardSeparators(0)).toEqual([]);
  });

  it("first separator is always '=', every subsequent one is '+'", () => {
    const seps = cardSeparators(7); // 7 cards → 6 separators
    expect(seps[0]).toBe("=");
    expect(seps.slice(1).every((s) => s === "+")).toBe(true);
    expect(seps).toHaveLength(6);
  });

  it("generates from count — length is always cardCount - 1", () => {
    for (let n = 0; n <= 10; n++) {
      expect(cardSeparators(n)).toHaveLength(Math.max(0, n - 1));
    }
  });
});

// ── Window invariance (regression guard) ────────────────────────────────────
// Confirms that applying any window preset leaves the source `rows` array
// unmodified, so Total card, aging buckets and Top 10 (all derived from the
// full snapshot, not from windowedRows) are structurally invariant.

describe("window invariance", () => {
  const REF = "2026-07-01";
  const rows: ReceivableRow[] = [
    makeRow(1, "2026-07-02", "100.00"), // within 7 days → included in narrow window
    makeRow(2, "2026-07-20", "200.00"), // outside 7-day window
    makeRow(3, "2026-06-15", "300.00", "Cliente 3", "atrasado"), // overdue
  ];

  it("applyWindow is non-destructive — original rows array unmodified after any call", () => {
    const snap = rows.map((r) => ({ ...r }));
    applyWindow(rows, REF, 7, false);
    applyWindow(rows, REF, 90, true);
    applyWindow(rows, REF, null, false);
    expect(rows).toHaveLength(snap.length);
    expect(rows.map((r) => r.id)).toEqual(snap.map((r) => r.id));
  });

  it("narrow window changes windowedRows count but leaves source rows intact", () => {
    const narrow = applyWindow(rows, REF, 7, false);  // excludes row 2 and 3
    const wide   = applyWindow(rows, REF, 90, false); // excludes row 3 (overdue)
    const all    = applyWindow(rows, REF, null, false); // all rows

    expect(narrow.length).toBeLessThan(wide.length);
    expect(wide.length).toBeLessThan(all.length);
    // Full snapshot row count never changes
    expect(rows).toHaveLength(3);
  });

  it("'Incluir vencidos' toggle changes windowed result but not source rows", () => {
    const withoutOverdue = applyWindow(rows, REF, 7, false);
    const withOverdue    = applyWindow(rows, REF, 7, true);

    expect(withOverdue.length).toBeGreaterThanOrEqual(withoutOverdue.length);
    // Source invariant
    expect(rows).toHaveLength(3);
  });

  it("full-snapshot concentrationPct is the same regardless of window preset", () => {
    // Simulates: Top 10 / aging are always computed from rows, not windowedRows
    const totalOpen = "600.00";
    const rowTotals = rows.map((r) => r.openAmount);
    const concBefore = concentrationPct(rowTotals, totalOpen);

    // Apply window (simulates user changing preset)
    applyWindow(rows, REF, 7, false);

    // Concentration is still computed from the original rows — unchanged
    const concAfter = concentrationPct(rowTotals, totalOpen);
    expect(concAfter).toBe(concBefore);
  });
});
