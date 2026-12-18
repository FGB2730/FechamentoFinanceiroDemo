export type YearMonth = {
  year: number;
  month: number;
};

const ISO_CIVIL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function closingPeriodFromReferenceDate(
  referenceDate: string | null | undefined,
): YearMonth | null {
  if (!referenceDate) return null;
  const match = ISO_CIVIL_DATE.exec(referenceDate);
  if (!match) return null;

  const referenceYear = Number(match[1]);
  const referenceMonth = Number(match[2]);
  const referenceDay = Number(match[3]);
  const parsed = new Date(
    Date.UTC(referenceYear, referenceMonth - 1, referenceDay),
  );
  if (
    referenceYear < 1 ||
    parsed.getUTCFullYear() !== referenceYear ||
    parsed.getUTCMonth() !== referenceMonth - 1 ||
    parsed.getUTCDate() !== referenceDay
  ) {
    return null;
  }

  return referenceMonth === 1
    ? { year: referenceYear - 1, month: 12 }
    : { year: referenceYear, month: referenceMonth - 1 };
}

export function referenceDateBelongsToClosingPeriod(
  referenceDate: string,
  year: number,
  month: number,
): boolean {
  const period = closingPeriodFromReferenceDate(referenceDate);
  return period?.year === year && period.month === month;
}

export function receivablesPeriodKey(period: YearMonth): string {
  return `${period.year}-${String(period.month).padStart(2, "0")}`;
}

export function compareReceivablesPeriods(
  left: YearMonth,
  right: YearMonth,
): number {
  return left.year === right.year
    ? left.month - right.month
    : left.year - right.year;
}