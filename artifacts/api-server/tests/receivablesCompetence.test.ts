import { describe, expect, it } from "vitest";
import {
  closingPeriodFromReferenceDate,
  referenceDateBelongsToClosingPeriod,
} from "../src/domain/receivablesCompetence";
import { selectLatestReceivableImportsByPeriod } from "../src/lib/receivablesHistory";

describe("receivables closing competence", () => {
  it.each([
    ["2026-09-01", { year: 2026, month: 8 }],
    ["2026-08-03", { year: 2026, month: 7 }],
    ["2026-01-15", { year: 2025, month: 12 }],
    ["2024-02-29", { year: 2024, month: 1 }],
  ])("derives the month before %s", (referenceDate, expected) => {
    expect(closingPeriodFromReferenceDate(referenceDate)).toEqual(expected);
    expect(
      referenceDateBelongsToClosingPeriod(
        referenceDate,
        expected.year,
        expected.month,
      ),
    ).toBe(true);
  });

  it.each([
    null,
    undefined,
    "",
    "2023-02-29",
    "2026-02-30",
    "2026-13-01",
    "01/09/2026",
  ])(
    "keeps invalid or absent reference %s outside the series",
    (referenceDate) => {
      expect(closingPeriodFromReferenceDate(referenceDate)).toBeNull();
    },
  );

  it("selects the latest successful candidate per derived competence", () => {
    const selected = selectLatestReceivableImportsByPeriod(
      [
        {
          id: 1,
          rowCount: 79,
          importedAt: new Date("2026-08-06T20:31:56Z"),
          referenceDate: "2026-08-03",
        },
        {
          id: 2,
          rowCount: 78,
          importedAt: new Date("2026-08-06T20:36:08Z"),
          referenceDate: "2026-08-03",
        },
        {
          id: 3,
          rowCount: 78,
          importedAt: new Date("2026-08-06T20:40:14Z"),
          referenceDate: "2026-08-03",
        },
        {
          id: 4,
          rowCount: 94,
          importedAt: new Date("2026-09-01T15:10:38Z"),
          referenceDate: "2026-09-01",
        },
        {
          id: 5,
          rowCount: 1,
          importedAt: new Date("2026-09-02T00:00:00Z"),
          referenceDate: null,
        },
      ],
      [
        { year: 2026, month: 7 },
        { year: 2026, month: 8 },
      ],
    );

    expect(selected.latestSuccessfulImportId).toBe(5);
    expect(
      selected.selected.map(({ id, period }) => ({ id, ...period })),
    ).toEqual([
      { id: 3, year: 2026, month: 7 },
      { id: 4, year: 2026, month: 8 },
    ]);
  });

  it("uses the id as a deterministic tie-break and excludes future periods", () => {
    const importedAt = new Date("2026-08-06T20:40:14Z");
    const selected = selectLatestReceivableImportsByPeriod(
      [
        {
          id: 10,
          rowCount: 1,
          importedAt,
          referenceDate: "2026-08-03",
        },
        {
          id: 11,
          rowCount: 1,
          importedAt,
          referenceDate: "2026-08-03",
        },
        {
          id: 12,
          rowCount: 1,
          importedAt: new Date("2026-09-01T15:10:38Z"),
          referenceDate: "2026-09-01",
        },
      ],
      [
        { year: 2026, month: 7 },
        { year: 2026, month: 8 },
      ],
      { year: 2026, month: 7 },
    );

    expect(selected.selected).toHaveLength(1);
    expect(selected.selected[0]?.id).toBe(11);
  });
});