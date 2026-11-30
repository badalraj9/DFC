export type CurrencyCode = string;

const CURRENCY_SYMBOLS: Record<string, string> = {
  INR: '₹',
  USD: '$',
  EUR: '€',
  GBP: '£',
  JPY: '¥',
  CAD: 'C$',
  AUD: 'A$',
  CHF: 'CHF ',
};

export function currencySymbol(currency: CurrencyCode = 'USD'): string {
  const trimmed = currency.trim();
  if (!trimmed) return '$';
  const normalized = trimmed.toUpperCase();
  return CURRENCY_SYMBOLS[normalized] ?? `${trimmed} `;
}

export function localeForCurrency(currency: CurrencyCode = 'USD'): 'en-IN' | 'en-US' {
  return currency.trim().toUpperCase() === 'INR' ? 'en-IN' : 'en-US';
}

function formatAbsWithLocale(
  absValue: number,
  locale: string,
  minDigits: number,
  maxDigits: number
): string {
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: minDigits,
    maximumFractionDigits: maxDigits,
  }).format(absValue);
}

function isFormattedZero(text: string): boolean {
  return !/[1-9]/.test(text);
}

export function formatMoney(
  value: number | null | undefined,
  currency: CurrencyCode = 'USD',
  digits = 1
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'N/A';
  const locale = localeForCurrency(currency);
  const absText = formatAbsWithLocale(Math.abs(value), locale, digits, digits);
  const sign = value < 0 && !isFormattedZero(absText) ? '−' : '';
  return `${sign}${currencySymbol(currency)}${absText}`;
}

export function compactMoney(
  value: number | null | undefined,
  currency: CurrencyCode = 'USD'
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'N/A';
  const abs = Math.abs(value);
  const symbol = currencySymbol(currency);
  const locale = localeForCurrency(currency);
  if (abs >= 1_000_000) {
    const absText = formatAbsWithLocale(abs / 1_000_000, locale, 2, 2);
    const sign = value < 0 && !isFormattedZero(absText) ? '−' : '';
    return `${sign}${symbol}${absText}T`;
  }
  if (abs >= 1000) {
    const absText = formatAbsWithLocale(abs / 1000, locale, 2, 2);
    const sign = value < 0 && !isFormattedZero(absText) ? '−' : '';
    return `${sign}${symbol}${absText}B`;
  }
  const mDigits = abs > 0 && abs < 100 ? 1 : 0;
  const absText = formatAbsWithLocale(abs, locale, mDigits, mDigits);
  const sign = value < 0 && !isFormattedZero(absText) ? '−' : '';
  return `${sign}${symbol}${absText}M`;
}

export function formatPercent(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'N/A';
  const absText = Math.abs(value).toFixed(digits);
  if (isFormattedZero(absText)) return `+${absText}%`;
  return `${value > 0 ? '+' : '-'}${absText}%`;
}

export function formatNumber(
  value: number | null | undefined,
  currency: CurrencyCode = 'USD',
  digits = 0
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'N/A';
  const locale = localeForCurrency(currency);
  const absText = formatAbsWithLocale(Math.abs(value), locale, digits, digits);
  if (isFormattedZero(absText)) return absText;
  return value < 0 ? `-${absText}` : absText;
}

export function formatAccounting(
  value: number | null | undefined,
  currency: CurrencyCode = 'USD',
  digits = 0
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'N/A';
  const locale = localeForCurrency(currency);
  const absText = formatAbsWithLocale(Math.abs(value), locale, digits, digits);
  if (isFormattedZero(absText)) return absText;
  return value < 0 ? `(${absText})` : absText;
}

export function formatMillions(
  value: number | null | undefined,
  currency: CurrencyCode = 'USD'
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'N/A';
  const locale = localeForCurrency(currency);
  const absText = formatAbsWithLocale(Math.abs(value), locale, 0, 1);
  if (isFormattedZero(absText)) return absText;
  return value < 0 ? `-${absText}` : absText;
}
