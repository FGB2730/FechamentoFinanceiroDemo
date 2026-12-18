// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { PeriodProvider, usePeriod } from "./period-context";

const SESSION_KEY = "fechamento-financeiro-period";

function wrapper({ children }: { children: ReactNode }) {
  return createElement(PeriodProvider, null, children);
}

beforeEach(() => {
  sessionStorage.clear();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  sessionStorage.clear();
});

describe("PeriodProvider — sessionStorage persistence", () => {
  it("defaults to the current month when sessionStorage is empty", () => {
    vi.setSystemTime(new Date("2026-06-15T12:00:00Z"));
    const { result } = renderHook(() => usePeriod(), { wrapper });
    expect(result.current.period).toEqual({ year: 2026, month: 6 });
  });

  it("restores a previously saved period from sessionStorage on mount", () => {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ year: 2025, month: 3 }));
    const { result } = renderHook(() => usePeriod(), { wrapper });
    expect(result.current.period).toEqual({ year: 2025, month: 3 });
  });

  it("ignores malformed sessionStorage values and falls back to current month", () => {
    vi.setSystemTime(new Date("2026-06-15T12:00:00Z"));
    sessionStorage.setItem(SESSION_KEY, "not-json{{");
    const { result } = renderHook(() => usePeriod(), { wrapper });
    expect(result.current.period).toEqual({ year: 2026, month: 6 });
  });

  it("ignores sessionStorage entries with wrong types and falls back to current month", () => {
    vi.setSystemTime(new Date("2026-06-15T12:00:00Z"));
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ year: "2025", month: 3 }));
    const { result } = renderHook(() => usePeriod(), { wrapper });
    expect(result.current.period).toEqual({ year: 2026, month: 6 });
  });

  it.each([
    { year: 2026, month: 0 },
    { year: 2026, month: 13 },
    { year: 2026, month: -1 },
    { year: 2026, month: 6.5 },
    { year: 2026.5, month: 6 },
  ])("ignores invalid numeric period $year-$month and falls back to current month", (stored) => {
    vi.setSystemTime(new Date("2026-06-15T12:00:00Z"));
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(stored));
    const { result } = renderHook(() => usePeriod(), { wrapper });
    expect(result.current.period).toEqual({ year: 2026, month: 6 });
  });

  it("setPeriod updates state and writes to sessionStorage", () => {
    const { result } = renderHook(() => usePeriod(), { wrapper });
    act(() => {
      result.current.setPeriod({ year: 2024, month: 11 });
    });
    expect(result.current.period).toEqual({ year: 2024, month: 11 });
    const stored = JSON.parse(sessionStorage.getItem(SESSION_KEY)!) as unknown;
    expect(stored).toEqual({ year: 2024, month: 11 });
  });

  it("rejects invalid periods passed to setPeriod without persisting them", () => {
    const { result } = renderHook(() => usePeriod(), { wrapper });
    expect(() => result.current.setPeriod({ year: 2026, month: 13 })).toThrow(
      "Period must contain an integer year and a month from 1 to 12.",
    );
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it("does NOT write to localStorage (session-scoped only)", () => {
    const { result } = renderHook(() => usePeriod(), { wrapper });
    act(() => {
      result.current.setPeriod({ year: 2025, month: 7 });
    });
    expect(localStorage.getItem("fechamento-financeiro-period")).toBeNull();
  });

  it("nextMonth advances by one month and persists", () => {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ year: 2026, month: 12 }));
    const { result } = renderHook(() => usePeriod(), { wrapper });
    act(() => { result.current.nextMonth(); });
    expect(result.current.period).toEqual({ year: 2027, month: 1 });
    const stored = JSON.parse(sessionStorage.getItem(SESSION_KEY)!) as { year: number; month: number };
    expect(stored).toEqual({ year: 2027, month: 1 });
  });

  it("prevMonth goes back by one month and persists", () => {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ year: 2026, month: 1 }));
    const { result } = renderHook(() => usePeriod(), { wrapper });
    act(() => { result.current.prevMonth(); });
    expect(result.current.period).toEqual({ year: 2025, month: 12 });
  });

  it("two consumers in the same provider share the same period", () => {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ year: 2026, month: 5 }));
    const { result } = renderHook(
      () => ({ first: usePeriod(), second: usePeriod() }),
      { wrapper },
    );
    expect(result.current.first.period).toEqual(result.current.second.period);
    act(() => {
      result.current.first.setPeriod({ year: 2026, month: 8 });
    });
    expect(result.current.second.period).toEqual({ year: 2026, month: 8 });
  });

  it("throwing outside PeriodProvider throws a descriptive error", () => {
    expect(() => renderHook(() => usePeriod())).toThrow(
      "usePeriod must be used within a PeriodProvider",
    );
  });
});
