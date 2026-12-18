import { and, eq, inArray } from "drizzle-orm";
import {
  db,
  monthlyBillingsTable,
  periodsTable,
} from "@workspace/db";
import { deriveMonthlyBillingTotal } from "../domain/monthlyBilling";
import {
  absoluteMoneyChange,
  absoluteNumberChange,
  centsToDecimalMoney,
  decimalMoneyToCents,
  deriveCoreCashflowValues,
  deriveMonthlyAnalyticsValues,
  deriveOperatingAnalysis,
  deriveRunway,
  deriveSaldoTotal,
  percentageChange,
  percentageNumberChange,
  previousMonth,
  rollingWindowEnding,
  serializeOperatingAnalysis,
  type DashboardCoreValues,
  type DashboardMonthlyAnalyticsValues,
} from "../domain/dashboardKpis";
import {
  computeCashflowReport,
  type CashflowReport,
} from "./cashflowReport";
import { computeReconciliation } from "./closingChecks";
import { buildInvestmentSummary } from "./investmentSummary";
import { loadReceivablesHistory } from "./receivablesHistory";
import { receivablesPeriodKey } from "../domain/receivablesCompetence";

type YearMonth = { year: number; month: number };
type BillingValues = {
  servicos: bigint;
  produtos: bigint;
  total: bigint;
};
type RunwayValues = {
  value: number | null;
  monthsUsed: number;
};

const periodKey = ({ year, month }: YearMonth) => `${year}-${month}`;

type CashflowLoader = (period: YearMonth) => Promise<CashflowReport>;

type CoreBuildResult = {
  values: DashboardCoreValues;
  cashflow: CashflowReport;
  operatingAnalysis: ReturnType<typeof deriveOperatingAnalysis>;
  availableFunds: {
    cashInAccounts: bigint;
    investmentsNet: bigint;
  };
};

export async function loadAvailableFundsValues(period: YearMonth) {
  const [reconciliation, investments] = await Promise.all([
    computeReconciliation(period.year, period.month),
    buildInvestmentSummary(period.year, period.month),
  ]);
  const cashInAccounts = reconciliation.manualCashTotal;
  const investmentsNet = investments.netTotal;

  return {
    cashInAccounts,
    investmentsNet,
    total:
      cashInAccounts == null
        ? null
        : deriveSaldoTotal(cashInAccounts, investmentsNet),
  };
}

async function buildCoreValues(
  period: YearMonth,
  billing: bigint | null,
  loadCashflow: CashflowLoader,
): Promise<CoreBuildResult> {
  const [cashflow, availableFunds] = await Promise.all([
    loadCashflow(period),
    loadAvailableFundsValues(period),
  ]);
  const operatingAnalysis = deriveOperatingAnalysis(cashflow);
  return {
    values: {
      faturamento: billing,
      ...deriveCoreCashflowValues(cashflow),
      saldoTotal: deriveSaldoTotal(
        availableFunds.cashInAccounts,
        availableFunds.investmentsNet,
      ),
    },
    cashflow,
    operatingAnalysis,
    availableFunds: {
      cashInAccounts: decimalMoneyToCents(
        availableFunds.cashInAccounts!,
      ),
      investmentsNet: decimalMoneyToCents(
        availableFunds.investmentsNet,
      ),
    },
  };
}

function metric(
  value: bigint | null,
  previous: bigint | null,
  priorYear: bigint | null,
) {
  return {
    value: value == null ? null : centsToDecimalMoney(value),
    momPct: percentageChange(value, previous),
    momDelta: absoluteMoneyChange(value, previous),
    yoyPct: percentageChange(value, priorYear),
    yoyDelta: absoluteMoneyChange(value, priorYear),
  };
}

function serializeMetric(
  value: bigint | null,
  previous: bigint | null,
  priorYear: bigint | null,
) {
  const values = metric(value, previous, priorYear);
  return {
    value: values.value,
    momPct: values.momPct,
    momDelta:
      values.momDelta == null
        ? null
        : centsToDecimalMoney(values.momDelta),
    yoyPct: values.yoyPct,
    yoyDelta:
      values.yoyDelta == null
        ? null
        : centsToDecimalMoney(values.yoyDelta),
  };
}

function runwayMetric(
  value: RunwayValues,
  previous: RunwayValues | null,
  priorYear: RunwayValues | null,
) {
  return {
    value: value.value,
    monthsUsed: value.monthsUsed,
    momPct: percentageNumberChange(value.value, previous?.value ?? null),
    momDelta: absoluteNumberChange(value.value, previous?.value ?? null),
    yoyPct: percentageNumberChange(value.value, priorYear?.value ?? null),
    yoyDelta: absoluteNumberChange(value.value, priorYear?.value ?? null),
  };
}

function yoyMetric(value: bigint | null, priorYear: bigint | null) {
  const absolute = absoluteMoneyChange(value, priorYear);
  return {
    value: value == null ? null : centsToDecimalMoney(value),
    yoyPct: percentageChange(value, priorYear),
    yoyDelta:
      absolute == null ? null : centsToDecimalMoney(absolute),
  };
}

function serializeMonthlyAnalytics(
  values: DashboardMonthlyAnalyticsValues,
) {
  return {
    faturamento:
      values.faturamento == null
        ? null
        : centsToDecimalMoney(values.faturamento),
    receitaRecebida: centsToDecimalMoney(values.receitaRecebida),
    receitaLiquida: centsToDecimalMoney(values.receitaLiquida),
    resultadoOperacional: centsToDecimalMoney(
      values.resultadoOperacional,
    ),
    geracaoCaixa: centsToDecimalMoney(values.geracaoCaixa),
    margemOperacional: values.margemOperacional,
  };
}

async function buildPublishedMonthlyAnalytics(
  publishedRows: YearMonth[],
  billingByPeriod: Map<string, BillingValues>,
  loadCashflow: CashflowLoader,
): Promise<Map<string, DashboardMonthlyAnalyticsValues>> {
  const valuesByPeriod = new Map<
    string,
    DashboardMonthlyAnalyticsValues
  >();
  const concurrency = 4;

  for (let index = 0; index < publishedRows.length; index += concurrency) {
    const batch = publishedRows.slice(index, index + concurrency);
    const values = await Promise.all(
      batch.map(async (period) => {
        const key = periodKey(period);
        const report = await loadCashflow(period);
        return [
          key,
          deriveMonthlyAnalyticsValues(
            report,
            billingByPeriod.get(key)?.total ?? null,
          ),
        ] as const;
      }),
    );
    for (const [key, monthlyValues] of values) {
      valuesByPeriod.set(key, monthlyValues);
    }
  }

  return valuesByPeriod;
}

export async function buildDashboardKpis(year: number, month: number) {
  const momPeriod = previousMonth(year, month);
  const yoyPeriod = { year: year - 1, month };
  const selectedPeriod = { year, month };
  const relevantYears = [year - 2, year - 1, year];

  const [publishedRows, billingRows, publishedReceivablesPeriods] =
    await Promise.all([
    db
      .select({ year: periodsTable.year, month: periodsTable.month })
      .from(periodsTable)
      .where(
        and(
          eq(periodsTable.state, "published"),
          inArray(periodsTable.year, relevantYears),
        ),
      ),
    db
      .select({
        year: monthlyBillingsTable.year,
        month: monthlyBillingsTable.month,
        servicos: monthlyBillingsTable.servicos,
        produtos: monthlyBillingsTable.produtos,
      })
      .from(monthlyBillingsTable)
      .where(inArray(monthlyBillingsTable.year, relevantYears)),
    db
      .select({ year: periodsTable.year, month: periodsTable.month })
      .from(periodsTable)
      .where(eq(periodsTable.state, "published")),
  ]);
  const published = new Set(publishedRows.map(periodKey));
  const billingByPeriod = new Map<string, BillingValues>(
    billingRows.map((row) => {
      const servicos = decimalMoneyToCents(row.servicos);
      const produtos = decimalMoneyToCents(row.produtos);
      return [
        periodKey(row),
        {
          servicos,
          produtos,
          total: decimalMoneyToCents(
            deriveMonthlyBillingTotal(row.servicos, row.produtos),
          ),
        },
      ];
    }),
  );
  const cashflowPromises = new Map<string, Promise<CashflowReport>>();
  const loadCashflow: CashflowLoader = (period) => {
    const key = periodKey(period);
    const cached = cashflowPromises.get(key);
    if (cached) return cached;
    const pending = computeCashflowReport(period.year, period.month);
    cashflowPromises.set(key, pending);
    return pending;
  };
  const selectedPromise = buildCoreValues(
    selectedPeriod,
    billingByPeriod.get(periodKey(selectedPeriod))?.total ?? null,
    loadCashflow,
  );
  const momPromise = published.has(periodKey(momPeriod))
    ? buildCoreValues(
        momPeriod,
        billingByPeriod.get(periodKey(momPeriod))?.total ?? null,
        loadCashflow,
      )
    : Promise.resolve(null);
  const yoyPromise = published.has(periodKey(yoyPeriod))
    ? buildCoreValues(
        yoyPeriod,
        billingByPeriod.get(periodKey(yoyPeriod))?.total ?? null,
        loadCashflow,
      )
    : Promise.resolve(null);

  const [
    selectedResult,
    momResult,
    yoyResult,
    monthlyValuesByPeriod,
    receivablesHistory,
  ] =
    await Promise.all([
      selectedPromise,
      momPromise,
      yoyPromise,
      buildPublishedMonthlyAnalytics(
        publishedRows,
        billingByPeriod,
        loadCashflow,
      ),
      loadReceivablesHistory(publishedReceivablesPeriods, selectedPeriod),
    ]);
  const selected = selectedResult.values;
  const mom = momResult?.values ?? null;
  const yoy = yoyResult?.values ?? null;
  const runwayFor = (
    period: YearMonth,
    values: DashboardCoreValues,
  ): RunwayValues =>
    deriveRunway(
      values.saldoTotal,
      rollingWindowEnding(period.year, period.month, 3)
        .map((slot) => monthlyValuesByPeriod.get(periodKey(slot))?.saidas)
        .filter((amount): amount is bigint => amount != null),
    );
  const selectedRunway = runwayFor(selectedPeriod, selected);
  const momRunway = mom == null ? null : runwayFor(momPeriod, mom);
  const yoyRunway = yoy == null ? null : runwayFor(yoyPeriod, yoy);

  const comparisonFor = (key: keyof DashboardCoreValues) => ({
    mom: mom?.[key] ?? null,
    yoy: yoy?.[key] ?? null,
  });

  const faturamentoComparison = comparisonFor("faturamento");
  const receitaComparison = comparisonFor("receitaRecebida");
  const operacionalComparison = comparisonFor("resultadoOperacional");
  const geracaoComparison = comparisonFor("geracaoCaixa");
  const saldoComparison = comparisonFor("saldoTotal");
  const gerencialComparison = comparisonFor("resultadoGerencial");
  const selectedBilling = billingByPeriod.get(periodKey(selectedPeriod));
  const yoyBilling = published.has(periodKey(yoyPeriod))
    ? billingByPeriod.get(periodKey(yoyPeriod))
    : undefined;
  const rollingSlots = rollingWindowEnding(year, month, 12);
  const rollingValues = rollingSlots
    .map((slot) => monthlyValuesByPeriod.get(periodKey(slot)))
    .filter((values): values is DashboardMonthlyAnalyticsValues => values != null);
  const rollingNetRevenue = rollingValues.reduce(
    (total, values) => total + values.receitaLiquida,
    0n,
  );
  const rollingOperatingResult = rollingValues.reduce(
    (total, values) => total + values.resultadoOperacional,
    0n,
  );
  const receivablesPosition =
    receivablesHistory.snapshotsByPeriod.get(
      receivablesPeriodKey(selectedPeriod),
    )?.point ?? null;
  const combinedPositionTotal =
    receivablesPosition == null || selected.saldoTotal == null
      ? null
      : centsToDecimalMoney(
          selected.saldoTotal +
            decimalMoneyToCents(receivablesPosition.totalOpenAmount),
        );

  return {
    year,
    month,
    faturamento: serializeMetric(
      selected.faturamento,
      faturamentoComparison.mom,
      faturamentoComparison.yoy,
    ),
    receitaRecebida: serializeMetric(
      selected.receitaRecebida,
      receitaComparison.mom,
      receitaComparison.yoy,
    ),
    resultadoOperacional: serializeMetric(
      selected.resultadoOperacional,
      operacionalComparison.mom,
      operacionalComparison.yoy,
    ),
    geracaoCaixa: serializeMetric(
      selected.geracaoCaixa,
      geracaoComparison.mom,
      geracaoComparison.yoy,
    ),
    folegoCaixa: runwayMetric(selectedRunway, momRunway, yoyRunway),
    saldoTotal: serializeMetric(
      selected.saldoTotal,
      saldoComparison.mom,
      saldoComparison.yoy,
    ),
    resultadoGerencial: serializeMetric(
      selected.resultadoGerencial,
      gerencialComparison.mom,
      gerencialComparison.yoy,
    ),
    availableFunds: {
      cashInAccounts: centsToDecimalMoney(
        selectedResult.availableFunds.cashInAccounts,
      ),
      investmentsNet: centsToDecimalMoney(
        selectedResult.availableFunds.investmentsNet,
      ),
    },
    receivablesPosition,
    combinedPositionTotal,
    receivablesSeries: receivablesHistory.series,
    operatingAnalysis: serializeOperatingAnalysis(
      selectedResult.operatingAnalysis,
    ),
    billingBreakdown: {
      servicos: yoyMetric(
        selectedBilling?.servicos ?? null,
        yoyBilling?.servicos ?? null,
      ),
      produtos: yoyMetric(
        selectedBilling?.produtos ?? null,
        yoyBilling?.produtos ?? null,
      ),
    },
    faturamentoSeries: Array.from({ length: 12 }, (_, index) => {
      const seriesMonth = index + 1;
      const selectedKey = periodKey({ year, month: seriesMonth });
      const previousKey = periodKey({ year: year - 1, month: seriesMonth });
      return {
        month: seriesMonth,
        selectedYearTotal: published.has(selectedKey)
          ? (billingByPeriod.has(selectedKey)
              ? centsToDecimalMoney(
                  billingByPeriod.get(selectedKey)!.total,
                )
              : null)
          : null,
        previousYearTotal: published.has(previousKey)
          ? (billingByPeriod.has(previousKey)
              ? centsToDecimalMoney(
                  billingByPeriod.get(previousKey)!.total,
                )
              : null)
          : null,
      };
    }),
    monthlySeries: Array.from({ length: 12 }, (_, index) => {
      const seriesMonth = index + 1;
      const selectedKey = periodKey({ year, month: seriesMonth });
      const previousKey = periodKey({
        year: year - 1,
        month: seriesMonth,
      });
      const selectedYear = monthlyValuesByPeriod.get(selectedKey);
      const previousYear = monthlyValuesByPeriod.get(previousKey);
      return {
        month: seriesMonth,
        selectedYear: selectedYear
          ? serializeMonthlyAnalytics(selectedYear)
          : null,
        previousYear: previousYear
          ? serializeMonthlyAnalytics(previousYear)
          : null,
      };
    }),
    rollingSeries: rollingSlots.map((slot) => {
      const values = monthlyValuesByPeriod.get(periodKey(slot));
      return {
        year: slot.year,
        month: slot.month,
        values: values ? serializeMonthlyAnalytics(values) : null,
      };
    }),
    rollingMarginAverage:
      rollingNetRevenue > 0n
        ? Number(rollingOperatingResult) / Number(rollingNetRevenue)
        : null,
  };
}
