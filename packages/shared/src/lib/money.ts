/**
 * Money is stored as an integer in the currency's smallest unit (cents for USD), the way Dodo
 * Payments reports it, with its ISO 4217 code next to it.
 */

/** ISO 4217 currencies without minor units. */
const ZERO_DECIMAL = new Set([
  'BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF', 'UGX', 'VND', 'VUV',
  'XAF', 'XOF', 'XPF',
]); // prettier-ignore
const THREE_DECIMAL = new Set(['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND']);

/** Digits after the decimal point in a currency (2 for USD, 0 for RWF). */
export function currencyDecimals(currency: string) {
  const code = currency.toUpperCase();
  return ZERO_DECIMAL.has(code) ? 0 : THREE_DECIMAL.has(code) ? 3 : 2;
}

/** An amount in the smallest unit, in whole units of its currency (1099 USD → 10.99). */
export function toMajorUnits(amount: number, currency: string) {
  return amount / 10 ** currencyDecimals(currency);
}

/** Whole units in the smallest unit, rounded to it (10.99 USD → 1099). */
export function toMinorUnits(amount: number, currency: string) {
  return Math.round(amount * 10 ** currencyDecimals(currency));
}

/** e.g. formatMoney(1099, 'USD', 'en') → "$10.99"; whole amounts drop the decimals ("$30"). */
export function formatMoney(amount: number, currency: string, locale = 'en') {
  const decimals = currencyDecimals(currency);
  const major = toMajorUnits(amount, currency);
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: currency.toUpperCase(),
    minimumFractionDigits: Number.isInteger(major) ? 0 : decimals,
    maximumFractionDigits: decimals,
  }).format(major);
}
