import { createContext, useContext, useState, ReactNode } from "react";
import { format, subMonths, addMonths } from "date-fns";
import { ptBR } from "date-fns/locale";

interface Period {
  year: number;
  month: number;
}

interface PeriodContextType {
  period: Period;
  setPeriod: (period: Period) => void;
  nextMonth: () => void;
  prevMonth: () => void;
  periodText: string;
}

const PeriodContext = createContext<PeriodContextType | undefined>(undefined);

const SESSION_STORAGE_KEY = "fechamento-financeiro-period";

function isValidPeriod(value: unknown): value is Period {
  if (value === null || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    Number.isInteger(candidate.year) &&
    Number.isInteger(candidate.month) &&
    (candidate.month as number) >= 1 &&
    (candidate.month as number) <= 12
  );
}

function readFromSession(): Period | null {
  try {
    const saved = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved) as unknown;
      if (isValidPeriod(parsed)) return parsed;
    }
  } catch {
    // ignore
  }
  return null;
}

function currentMonthPeriod(): Period {
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

export function PeriodProvider({ children }: { children: ReactNode }) {
  const [period, setPeriodState] = useState<Period>(
    () => readFromSession() ?? currentMonthPeriod(),
  );

  const setPeriod = (newPeriod: Period) => {
    if (!isValidPeriod(newPeriod)) {
      throw new RangeError("Period must contain an integer year and a month from 1 to 12.");
    }
    setPeriodState(newPeriod);
    try {
      sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(newPeriod));
    } catch {
      // ignore quota errors
    }
  };

  const shift = (delta: 1 | -1) => {
    const base = new Date(period.year, period.month - 1);
    const d = delta === 1 ? addMonths(base, 1) : subMonths(base, 1);
    setPeriod({ year: d.getFullYear(), month: d.getMonth() + 1 });
  };

  const nextMonth = () => shift(1);
  const prevMonth = () => shift(-1);

  const periodText = format(new Date(period.year, period.month - 1), "MMMM / yyyy", {
    locale: ptBR,
  });
  const capitalizedPeriodText = periodText.charAt(0).toUpperCase() + periodText.slice(1);

  return (
    <PeriodContext.Provider
      value={{ period, setPeriod, nextMonth, prevMonth, periodText: capitalizedPeriodText }}
    >
      {children}
    </PeriodContext.Provider>
  );
}

export function usePeriod() {
  const context = useContext(PeriodContext);
  if (!context) {
    throw new Error("usePeriod must be used within a PeriodProvider");
  }
  return context;
}
