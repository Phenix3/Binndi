import type { Currency } from './types';

export function formatMoney(amount: number, currency?: Currency | null): string {
  const decimals = currency?.decimal_digits ?? 2;
  const formatted = amount.toLocaleString('fr-FR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  const symbol = currency?.symbol ?? '';
  if (!currency) return `${formatted} ${symbol}`.trim();
  return currency.position === 'before' ? `${symbol} ${formatted}` : `${formatted} ${symbol}`;
}

export function formatUnitPrice(amount: number, currency?: Currency | null): string {
  return `${formatMoney(amount, currency)}/crédit`;
}
