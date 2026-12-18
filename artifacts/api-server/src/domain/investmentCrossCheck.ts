/**
 * Pure domain logic for the investment cross-check: a second, independent source
 * of truth that compares the manually-entered investment movements (aportes /
 * resgates from the investment_events model) against the investment cash actually
 * observed in the Conta Azul cashflow CSV, per direction, for a single month.
 *
 * This is INFORMATIONAL ONLY. It never participates in the cash reconciliation
 * difference or any closing gate — see .agents/memory/investment-entry-model.md.
 *
 * Money is handled in integer cents internally and returned as 2-decimal strings
 * to match domain/investments.ts and the rest of the codebase.
 */

/**
 * Maximum Brazilian fixed-income IR bracket (22,5%). An implied IR above this on
 * a resgate is suspicious and surfaces as a warning. Kept as a named constant so
 * it is easy to change in one place.
 */
export const IR_CAP = 0.225;

export type CrossCheckStatus = "ok" | "warn" | "fail";

export interface CrossCheckDirection {
  status: CrossCheckStatus;
  /** Positive magnitude from the CSV, 2-decimal string. */
  csvAmount: string;
  /** Positive magnitude from manual events, 2-decimal string. */
  manualAmount: string;
  /** csvAmount − manualAmount (signed), 2-decimal string. */
  difference: string;
  /** Resgate only: Σ manual bruto − CSV líquido (signed), 2-decimal string. */
  impliedIr?: string;
  /** Resgate only: impliedIr / Σ manual bruto, as a fraction (e.g. 0.0698). */
  impliedIrPct?: number;
  note?: string;
}

export interface CrossCheckUnknown {
  status: "ok" | "warn";
  /** Distinct CSV labels that are investment movements but not aporte/resgate. */
  labels: string[];
  /** Sum of the unrecognized magnitudes, 2-decimal string. */
  totalAmount: string;
  note?: string;
}

export interface InvestmentCrossCheckResult {
  aporte: CrossCheckDirection;
  resgate: CrossCheckDirection;
  unknown: CrossCheckUnknown;
  irCap: number;
}

export interface CrossCheckUnknownLine {
  label: string;
  /** Signed or unsigned money string; magnitude is used. */
  amount: string;
}

function toCents(v: string | number): number {
  return Math.round(Number(v) * 100);
}

function fromCents(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** One cent of tolerance, matching the reconciliation TOLERANCE convention. */
const CENT = 1;

export function computeInvestmentCrossCheck(input: {
  manualAporte: string;
  manualResgate: string;
  csvAporte: string;
  csvResgate: string;
  unknownLines?: CrossCheckUnknownLine[];
  irCap?: number;
}): InvestmentCrossCheckResult {
  const cap = input.irCap ?? IR_CAP;

  // ---- Aporte (no IR): exact match within R$ 0,01 ----
  const aporteCsv = Math.abs(toCents(input.csvAporte));
  const aporteManual = Math.abs(toCents(input.manualAporte));
  const aporteDiff = aporteCsv - aporteManual;
  const aporteOk = Math.abs(aporteDiff) <= CENT;
  const aporte: CrossCheckDirection = {
    status: aporteOk ? "ok" : "fail",
    csvAmount: fromCents(aporteCsv),
    manualAmount: fromCents(aporteManual),
    difference: fromCents(aporteDiff),
    note: aporteOk ? undefined : "Divergência entre o CSV e os lançamentos manuais.",
  };

  // ---- Resgate (IR-aware): CSV is líquido, manual is bruto ----
  const resgateCsv = Math.abs(toCents(input.csvResgate)); // líquido
  const resgateManual = Math.abs(toCents(input.manualResgate)); // bruto
  const resgateDiff = resgateCsv - resgateManual;
  const resgate: CrossCheckDirection = {
    status: "ok",
    csvAmount: fromCents(resgateCsv),
    manualAmount: fromCents(resgateManual),
    difference: fromCents(resgateDiff),
  };

  if (resgateManual === 0 && resgateCsv === 0) {
    resgate.status = "ok";
  } else if (resgateManual === 0 || resgateCsv === 0) {
    resgate.status = "fail";
    resgate.note = "Um dos lados está zerado (CSV ou manual).";
  } else {
    const impliedIrCents = resgateManual - resgateCsv;
    const pct = impliedIrCents / resgateManual;
    resgate.impliedIr = fromCents(impliedIrCents);
    resgate.impliedIrPct = pct;
    if (impliedIrCents < -CENT) {
      resgate.status = "fail";
      resgate.note = "Resgate líquido maior que o bruto — impossível.";
    } else if (pct > cap) {
      resgate.status = "warn";
      resgate.note = "IR implícito acima do esperado, revisar.";
    } else {
      resgate.status = "ok";
    }
  }

  // ---- Unknown investment movements: never counted, always surfaced ----
  const lines = input.unknownLines ?? [];
  let unknown: CrossCheckUnknown;
  if (lines.length === 0) {
    unknown = { status: "ok", labels: [], totalAmount: "0.00" };
  } else {
    const labels = [...new Set(lines.map((l) => l.label))];
    const totalCents = lines.reduce((s, l) => s + Math.abs(toCents(l.amount)), 0);
    unknown = {
      status: "warn",
      labels,
      totalAmount: fromCents(totalCents),
      note: "Categoria de investimento não reconhecida — verifique o mapeamento.",
    };
  }

  return { aporte, resgate, unknown, irCap: cap };
}
