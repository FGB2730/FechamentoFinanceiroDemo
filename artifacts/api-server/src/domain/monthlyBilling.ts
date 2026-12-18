const MONEY_PATTERN = /^\d{1,13}(?:\.\d{1,2})?$/;

export function moneyToCents(value: string): bigint {
  if (!MONEY_PATTERN.test(value)) {
    throw new Error("Valor monetário inválido");
  }
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole!) * 100n + BigInt(fraction.padEnd(2, "0"));
}

export function centsToMoney(cents: bigint): string {
  const whole = cents / 100n;
  const fraction = (cents % 100n).toString().padStart(2, "0");
  return `${whole}.${fraction}`;
}

export function normalizeMoney(value: string): string {
  return centsToMoney(moneyToCents(value));
}

export function deriveMonthlyBillingTotal(servicos: string, produtos: string): string {
  return centsToMoney(moneyToCents(servicos) + moneyToCents(produtos));
}