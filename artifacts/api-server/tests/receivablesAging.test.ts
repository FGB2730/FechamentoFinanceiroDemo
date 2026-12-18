import { describe, it, expect } from "vitest";
import { bucketFor, summarizeAging } from "../src/lib/receivablesAging";

const REF = "2026-05-11";

describe("bucketFor", () => {
  it("classifies overdue", () => {
    expect(bucketFor("2026-05-10", REF)).toBe("vencido");
    expect(bucketFor("2025-12-01", REF)).toBe("vencido");
  });
  it("classifies 0_7", () => {
    expect(bucketFor("2026-05-11", REF)).toBe("0_7");
    expect(bucketFor("2026-05-18", REF)).toBe("0_7");
  });
  it("classifies 8_30", () => {
    expect(bucketFor("2026-05-19", REF)).toBe("8_30");
    expect(bucketFor("2026-06-10", REF)).toBe("8_30");
  });
  it("classifies 30_plus", () => {
    expect(bucketFor("2026-06-11", REF)).toBe("30_plus");
    expect(bucketFor("2027-01-01", REF)).toBe("30_plus");
    expect(bucketFor(null, REF)).toBe("30_plus");
  });
});

describe("summarizeAging — reference date changes the buckets", () => {
  // Synthetic dataset constructed so that bucket assignment differs predictably
  // between two reference dates. This pins the regression where the UI's aging
  // cards were ignoring the user-selected refDate (the date input changed but
  // the cards stayed pegged at the upload-time refDate).
  const rows = [
    { dueDate: "2026-04-29", openAmount: "100.00" }, // < 04-30, vencido at both
    { dueDate: "2026-04-30", openAmount: "200.00" }, // == 04-30 → 0_7 ; < 05-11 → vencido
    { dueDate: "2026-05-05", openAmount: "300.00" }, // 04-30+5 → 0_7 ; < 05-11 → vencido
    { dueDate: "2026-05-11", openAmount: "400.00" }, // 04-30+11 → 8_30; == 05-11 → 0_7
    { dueDate: "2026-05-20", openAmount: "500.00" }, // 04-30+20 → 8_30; 05-11+9 → 8_30
    { dueDate: "2026-06-10", openAmount: "600.00" }, // 04-30+41 → 30+ ; 05-11+30 → 8_30
    { dueDate: "2026-07-01", openAmount: "700.00" }, // 30_plus at both
  ];

  it("buckets are computed against refDate=2026-04-30", () => {
    const out = summarizeAging(rows, "2026-04-30");
    expect(out.byBucket.vencido).toEqual({ count: 1, total: "100.00" });
    expect(out.byBucket["0_7"]).toEqual({ count: 2, total: "500.00" }); // 200+300
    expect(out.byBucket["8_30"]).toEqual({ count: 2, total: "900.00" }); // 400+500
    expect(out.byBucket["30_plus"]).toEqual({ count: 2, total: "1300.00" }); // 600+700
  });

  it("buckets are computed against refDate=2026-05-11 (same rows, different totals)", () => {
    const out = summarizeAging(rows, "2026-05-11");
    expect(out.byBucket.vencido).toEqual({ count: 3, total: "600.00" }); // 100+200+300
    expect(out.byBucket["0_7"]).toEqual({ count: 1, total: "400.00" }); // 400
    expect(out.byBucket["8_30"]).toEqual({ count: 2, total: "1100.00" }); // 500+600
    expect(out.byBucket["30_plus"]).toEqual({ count: 1, total: "700.00" }); // 700
  });

  it("totalOpen is independent of refDate", () => {
    const a = summarizeAging(rows, "2026-04-30");
    const b = summarizeAging(rows, "2026-05-11");
    expect(a.totalOpen).toBe(b.totalOpen);
    expect(a.totalOpen).toBe("2800.00");
  });
});

describe("summarizeAging", () => {
  it("aggregates totals per bucket", () => {
    const out = summarizeAging(
      [
        { dueDate: "2026-05-01", openAmount: "100.00" }, // vencido
        { dueDate: "2026-04-30", openAmount: "50.00" }, // vencido
        { dueDate: "2026-05-12", openAmount: "200.00" }, // 0_7
        { dueDate: "2026-05-25", openAmount: "300.00" }, // 8_30
        { dueDate: "2026-06-30", openAmount: "999.99" }, // 30_plus
      ],
      REF,
    );
    expect(out.byBucket.vencido).toEqual({ count: 2, total: "150.00" });
    expect(out.byBucket["0_7"]).toEqual({ count: 1, total: "200.00" });
    expect(out.byBucket["8_30"]).toEqual({ count: 1, total: "300.00" });
    expect(out.byBucket["30_plus"]).toEqual({ count: 1, total: "999.99" });
    expect(out.totalOpen).toBe("1649.99");
    expect(out.count).toBe(5);
  });
});
