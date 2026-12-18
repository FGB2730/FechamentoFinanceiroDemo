import { and, eq } from "drizzle-orm";
import {
  cashAccountsTable,
  cashBalancesTable,
  db,
  investmentPositionsTable,
  investmentProductsTable,
  monthlyBillingsTable,
} from "@workspace/db";
import {
  computeReconciliation,
  countUnmappedForPeriod,
  type ClosingChecksExecutor,
} from "./closingChecks";
import { isActiveOn } from "./audit";
import { deriveMonthlyBillingTotal, moneyToCents } from "../domain/monthlyBilling";

function billingBRL(value: string): string {
  const cents = moneyToCents(value);
  return `R$ ${(cents / 100n).toLocaleString("pt-BR")},${(cents % 100n).toString().padStart(2, "0")}`;
}

export interface TechnicalClosingCheckResult {
  pass: boolean;
  message: string;
}

export interface TechnicalClosingChecks {
  cashflow: TechnicalClosingCheckResult;
  cashBalances: TechnicalClosingCheckResult;
  investments: TechnicalClosingCheckResult;
  mappings: TechnicalClosingCheckResult;
  reconciliation: TechnicalClosingCheckResult;
  balanceIdentity: TechnicalClosingCheckResult;
  billing: TechnicalClosingCheckResult;
}

export async function computeTechnicalClosingChecks(
  year: number,
  month: number,
  executor: ClosingChecksExecutor = db,
): Promise<{ checks: TechnicalClosingChecks; allOk: boolean }> {
  const recon = await computeReconciliation(year, month, executor);
  const cashflowOk = recon.cashflowImport != null && recon.cashflowClosingBalance != null;

  const accounts = await executor.select().from(cashAccountsTable);
  const activeIncluded = accounts.filter(
    (account) => account.includedInCashflowTotal && isActiveOn(account, year, month),
  );
  const filledBalances = await executor
    .select({ cashAccountId: cashBalancesTable.cashAccountId })
    .from(cashBalancesTable)
    .where(and(eq(cashBalancesTable.year, year), eq(cashBalancesTable.month, month)));
  const filledSet = new Set(filledBalances.map((row) => row.cashAccountId));
  const missingBalances = activeIncluded.filter((account) => !filledSet.has(account.id));
  const balancesOk = missingBalances.length === 0 && activeIncluded.length > 0;

  const products = await executor.select().from(investmentProductsTable);
  const activeProducts = products.filter((product) => isActiveOn(product, year, month));
  const filledPositions = await executor
    .select({ investmentProductId: investmentPositionsTable.investmentProductId })
    .from(investmentPositionsTable)
    .where(
      and(
        eq(investmentPositionsTable.year, year),
        eq(investmentPositionsTable.month, month),
      ),
    );
  const positionSet = new Set(filledPositions.map((row) => row.investmentProductId));
  const missingPositions = activeProducts.filter(
    (product) => !positionSet.has(product.id),
  );
  const investmentsOk = missingPositions.length === 0;
  const unmappedCount = await countUnmappedForPeriod(year, month, executor);
  const mappingsOk = unmappedCount === 0;
  const reconciliationOk = recon.status === "ok";
  const balanceIdentityOk = recon.balanceIdentity.state === "ok";
  const [billing] = await executor.select().from(monthlyBillingsTable)
    .where(and(eq(monthlyBillingsTable.year, year), eq(monthlyBillingsTable.month, month)));
  const billingOk = billing !== undefined;
  const checks: TechnicalClosingChecks = {
    cashflow: {
      pass: cashflowOk,
      message: cashflowOk
        ? `Importação confirmada (#${recon.cashflowImport!.id}).`
        : "Nenhuma importação de fluxo de caixa confirmada para este período.",
    },
    cashBalances: {
      pass: balancesOk,
      message:
        activeIncluded.length === 0
          ? "Nenhuma conta de caixa ativa cadastrada para este período."
          : missingBalances.length === 0
            ? `${activeIncluded.length} conta(s) com saldo informado.`
            : `${missingBalances.length} conta(s) sem saldo: ${missingBalances.map((account) => account.name).join(", ")}.`,
    },
    investments: {
      pass: investmentsOk,
      message:
        activeProducts.length === 0
          ? "Nenhum produto de investimento ativo (ok)."
          : missingPositions.length === 0
            ? `${activeProducts.length} produto(s) com posição informada.`
            : `${missingPositions.length} produto(s) sem posição: ${missingPositions.map((product) => product.name).join(", ")}.`,
    },
    mappings: {
      pass: mappingsOk,
      message:
        unmappedCount === 0
          ? "Todas as categorias do período estão mapeadas."
          : `${unmappedCount} categoria(s) sem mapeamento neste período.`,
    },
    reconciliation: {
      pass: reconciliationOk,
      message:
        recon.state !== "ready"
          ? `Reconciliação não disponível (estado: ${recon.state}).`
          : recon.status === "ok"
            ? `Diferença R$ ${recon.difference} dentro da tolerância.`
            : `Reconciliação ${recon.status === "warn" ? "com aviso" : "falhou"}: diferença R$ ${recon.difference}.`,
    },
    balanceIdentity: {
      pass: balanceIdentityOk,
      message: recon.balanceIdentity.message,
    },
    billing: {
      pass: billingOk,
      message: billing
        ? `Faturamento informado: ${billingBRL(deriveMonthlyBillingTotal(billing.servicos, billing.produtos))} (Serviços ${billingBRL(billing.servicos)} + Produtos ${billingBRL(billing.produtos)}).`
        : `Informe o faturamento (Serviços e Produtos) de ${String(month).padStart(2, "0")}/${year} antes de validar.`,
    },
  };
  return {
    checks,
    allOk:
      cashflowOk &&
      balancesOk &&
      investmentsOk &&
      mappingsOk &&
      reconciliationOk &&
      balanceIdentityOk &&
      billingOk,
  };
}