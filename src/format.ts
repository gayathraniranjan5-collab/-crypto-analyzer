/** Decimal places that keep about five significant digits, from BTC down to PEPE. */
export function priceDecimals(price: number): number {
  if (!(price > 0)) return 2;
  return Math.min(10, Math.max(2, 4 - Math.floor(Math.log10(price))));
}

export function formatPrice(value: number, decimals = priceDecimals(value)): string {
  return value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** Signed with a real minus sign, so gains and losses differ by more than colour. */
export function formatSigned(value: number, decimals: number, suffix = ''): string {
  const text = Math.abs(value).toFixed(decimals);
  const sign = Number(text) === 0 ? '' : value > 0 ? '+' : '−';
  return sign + text + suffix;
}

export const percentChange = (from: number, to: number) => (from ? ((to - from) / from) * 100 : 0);
