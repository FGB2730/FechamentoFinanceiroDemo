import { describe, expect, it } from "vitest";
import { shouldShowPeriodSelector } from "./period-controls";

describe("Accounts Receivable period navigation", () => {
  it("keeps the period selector available to viewers on Accounts Receivable", () => {
    expect(shouldShowPeriodSelector("/receber", "viewer")).toBe(true);
  });

  it("keeps the snapshot-based admin screen unchanged", () => {
    expect(shouldShowPeriodSelector("/receber", "admin")).toBe(false);
  });

  it("continues showing the selector on monthly pages for both roles", () => {
    expect(shouldShowPeriodSelector("/fluxo-caixa", "viewer")).toBe(true);
    expect(shouldShowPeriodSelector("/fluxo-caixa", "admin")).toBe(true);
  });
});