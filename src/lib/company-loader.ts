import { calculateWacc, type DCFInputs } from './dcf-engine';
import type { CurrencyCode } from './format';
import { createBlankModel, presets, type CompanyPreset } from './presets';

export type Fundamentals = {
  ticker: string;
  name: string;
  currency: CurrencyCode;
  price: number | null;
  week52Low: number | null;
  week52High: number | null;
  revenue: number | null;
  ebitMargin: number | null;
  taxRate: number | null;
  daPercent: number | null;
  capexPercent: number | null;
  nwcPercent?: number | null;
  cash: number | null;
  debt: number | null;
  shares: number | null;
  beta: number | null;
  debtWeight: number | null;
  betaSource: 'calculated-2y-weekly' | 'yahoo-summary' | 'fallback';
  benchmarkTicker: string;
  baseYear: number | null;
  periodType: string;
  financialCurrency?: string;
  fxRate?: number;
  asOf: string;
};

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

export function presetFor(ticker: string): CompanyPreset | undefined {
  const trimmed = ticker.trim();
  const bare = trimmed.toUpperCase().replace(/\.(NS|BO)$/i, '');
  return presets.find(item => item.id === trimmed.toLowerCase() || item.ticker.toUpperCase() === bare);
}

export function hasPreset(ticker: string): boolean {
  return presetFor(ticker) !== undefined;
}

function inferCurrency(ticker: string): CurrencyCode {
  const upper = ticker.trim().toUpperCase();
  if (/\.(NS|BO)$/.test(upper)) return 'INR';
  if (/\.L$/.test(upper)) return 'GBP';
  if (/\.TO$/.test(upper)) return 'CAD';
  return 'USD';
}

function normalizeCurrency(raw: unknown, fallback: CurrencyCode): CurrencyCode {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (trimmed === 'GBp' || trimmed === 'GBX') return 'GBP';
  const upper = trimmed.toUpperCase();
  return /^[A-Z]{3}$/.test(upper) ? upper : fallback;
}

function applyInrDefaults(assumptions: DCFInputs) {
  assumptions.riskFreeRate = 6.8;
  assumptions.equityRiskPremium = 6;
  assumptions.costOfDebt = 7.5;
  assumptions.terminalGrowth = 4.5;
}

export async function loadCompanySelection(value: string, signal?: AbortSignal): Promise<{ company: CompanyPreset; live: boolean }> {
  const trimmed = value.trim();
  const preset = presetFor(trimmed);
  const bareTicker = /\.(NS|BO)$/i.test(trimmed) ? trimmed.toUpperCase() : preset?.ticker ?? trimmed.toUpperCase();
  const inferredCurrency = inferCurrency(bareTicker);
  const blank = createBlankModel();
  if (!preset && inferredCurrency === 'INR') applyInrDefaults(blank.assumptions);
  const fallback: CompanyPreset = preset ?? { ...blank, ticker: bareTicker, name: bareTicker, currency: inferredCurrency };

  const response = await fetch(`/api/fundamentals?ticker=${encodeURIComponent(bareTicker)}`, { signal });
  if (!response.ok) {
    let message = `Market data request failed (${response.status}).`;
    try {
      const body = await response.json() as { error?: unknown };
      if (typeof body?.error === 'string' && body.error.trim()) message = body.error.trim();
    } catch { /* Fall back to status message when body is not JSON. */ }
    throw new Error(message);
  }
  const data = await response.json() as Fundamentals;
  if (!data || typeof data !== 'object' || data.price === null || !Number.isFinite(data.price) || data.price <= 0) {
    throw new Error('No live quote returned for this ticker.');
  }

  const currency = normalizeCurrency(data.currency, fallback.currency);
  const assumptions: DCFInputs = { ...fallback.assumptions };
  if (!preset && currency === 'INR') applyInrDefaults(assumptions);

  assumptions.currentMarketPrice = data.price;
  if (data.revenue !== null && Number.isFinite(data.revenue) && data.revenue >= 0) assumptions.revenue = data.revenue;
  if (data.ebitMargin !== null && Number.isFinite(data.ebitMargin)) assumptions.ebitMargin = clamp(data.ebitMargin, 0, 100);
  if (data.taxRate !== null && Number.isFinite(data.taxRate)) assumptions.taxRate = clamp(data.taxRate, 0, 100);
  if (data.daPercent !== null && Number.isFinite(data.daPercent) && data.daPercent >= 0) assumptions.daPercent = clamp(data.daPercent, 0, 100);
  if (data.capexPercent !== null && Number.isFinite(data.capexPercent) && data.capexPercent >= 0) assumptions.capexPercent = clamp(data.capexPercent, 0, 100);
  if (data.nwcPercent !== null && data.nwcPercent !== undefined && Number.isFinite(data.nwcPercent)) assumptions.nwcPercent = clamp(data.nwcPercent, -10, 20);
  if (data.cash !== null && Number.isFinite(data.cash) && data.cash >= 0) assumptions.cash = data.cash;
  if (data.debt !== null && Number.isFinite(data.debt) && data.debt >= 0) assumptions.debt = data.debt;
  if (data.shares !== null && Number.isFinite(data.shares) && data.shares > 0) assumptions.shares = data.shares;
  else if (data.shares !== null && (!Number.isFinite(data.shares) || data.shares <= 0)) assumptions.shares = null;
  if (data.beta !== null && Number.isFinite(data.beta) && data.beta >= 0) assumptions.betaUnlevered = data.beta;
  if (data.debtWeight !== null && data.debtWeight !== undefined && Number.isFinite(data.debtWeight) && data.debtWeight >= 0 && data.debtWeight < 100) {
    assumptions.debtWeight = data.debtWeight;
  }

  if (!preset) {
    const capmWacc = Number(calculateWacc(assumptions).wacc.toFixed(2));
    assumptions.wacc = capmWacc > assumptions.terminalGrowth + 0.5
      ? capmWacc
      : Number((assumptions.terminalGrowth + 0.6).toFixed(2));
  }

  return {
    live: true,
    company: {
      ...fallback,
      id: preset?.id ?? data.ticker.toLowerCase().replaceAll('.', '_'),
      ticker: data.ticker || bareTicker,
      name: data.name || bareTicker,
      currency,
      baseYear: data.baseYear ?? fallback.baseYear,
      assumptions,
      marketData: {
        week52Low: data.week52Low !== null && Number.isFinite(data.week52Low) ? Math.max(0, data.week52Low) : null,
        week52High: data.week52High !== null && Number.isFinite(data.week52High) ? Math.max(0, data.week52High) : null,
        asOf: data.asOf,
        baseYear: data.baseYear,
        periodType: data.periodType,
        betaSource: data.betaSource,
        benchmarkTicker: data.benchmarkTicker
      }
    }
  };
}

export type Snapshot = {
  format: 'valu-sh-snapshot';
  version: 1;
  exportedAt: string;
  company: { ticker: string; name: string; sector: string; currency: CurrencyCode; baseYear: number | null };
  assumptions: DCFInputs;
};

/** Offline/private model payload: only identity and the active scenario inputs. */
export function serializeSnapshot(company: CompanyPreset, assumptions: DCFInputs): Snapshot {
  return {
    format: 'valu-sh-snapshot',
    version: 1,
    exportedAt: new Date().toISOString(),
    company: {
      ticker: company.ticker,
      name: company.name,
      sector: company.sector,
      currency: company.currency,
      baseYear: company.baseYear ?? null
    },
    assumptions: { ...assumptions }
  };
}

function readNumber(value: unknown, min: number, max: number, fallback: number) {
  if (value === null || value === undefined || value === '') return fallback;
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
}

function readText(value: unknown, fallback: string, maxLength: number) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, maxLength) : fallback;
}

/** Parse untrusted snapshot JSON into a safe CompanyPreset. Missing fields fall back
 * to the blank model; numeric inputs are clamped to the same ranges as the sliders. */
export function parseSnapshot(json: string): CompanyPreset {
  const parsed: unknown = JSON.parse(json);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new TypeError('Snapshot must be a JSON object.');
  const input = parsed as Record<string, any>;
  if (input.format !== undefined && input.format !== 'valu-sh-snapshot') throw new TypeError('Unsupported snapshot format.');
  const raw = input.assumptions;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new TypeError('Snapshot must contain an assumptions object.');
  const defaults = createBlankModel().assumptions;
  const company = typeof input.company === 'object' && input.company !== null ? input.company as Record<string, any> : {};
  const currency = normalizeCurrency(company.currency, 'USD');

  const assumptions: DCFInputs = {
    revenue: readNumber(raw.revenue, 0, 1e12, defaults.revenue),
    revenueGrowth: readNumber(raw.revenueGrowth, -30, 80, defaults.revenueGrowth),
    ebitMargin: readNumber(raw.ebitMargin, 0, 65, defaults.ebitMargin),
    longRunEbitMargin: readNumber(raw.longRunEbitMargin, 0, 65, defaults.longRunEbitMargin),
    taxRate: readNumber(raw.taxRate, 0, 50, defaults.taxRate),
    daPercent: readNumber(raw.daPercent, 0, 20, defaults.daPercent),
    capexPercent: readNumber(raw.capexPercent, 0, 30, defaults.capexPercent),
    nwcPercent: readNumber(raw.nwcPercent, -10, 20, defaults.nwcPercent),
    wacc: readNumber(raw.wacc, 5, 20, defaults.wacc),
    terminalGrowth: readNumber(raw.terminalGrowth, 0.5, 5, defaults.terminalGrowth),
    terminalMethod: raw.terminalMethod === 'Exit Multiple' ? 'Exit Multiple' : 'Value Driver',
    exitMultiple: readNumber(raw.exitMultiple, 4, 35, defaults.exitMultiple),
    ronic: raw.ronic === null || raw.ronic === undefined || raw.ronic === '' ? null : readNumber(raw.ronic, 0.01, 100, 10),
    useRonicOverride: raw.useRonicOverride === true || raw.useRonicOverride === 1 || raw.useRonicOverride === 'true',
    cash: readNumber(raw.cash, 0, 1e12, defaults.cash),
    debt: readNumber(raw.debt, 0, 1e12, defaults.debt),
    shares: raw.shares === null || raw.shares === undefined || raw.shares === '' ? null : readNumber(raw.shares, 0.0001, 1e9, 1000),
    currentMarketPrice: readNumber(raw.currentMarketPrice, 0, 1e9, defaults.currentMarketPrice),
    riskFreeRate: readNumber(raw.riskFreeRate, 0, 15, defaults.riskFreeRate),
    betaUnlevered: readNumber(raw.betaUnlevered, 0, 3, defaults.betaUnlevered),
    equityRiskPremium: readNumber(raw.equityRiskPremium, 0, 15, defaults.equityRiskPremium),
    costOfDebt: readNumber(raw.costOfDebt, 0, 25, defaults.costOfDebt),
    debtWeight: readNumber(raw.debtWeight, 0, 85, defaults.debtWeight),
    growthVolatility: readNumber(raw.growthVolatility, 0, 20, defaults.growthVolatility),
    marginVolatility: readNumber(raw.marginVolatility, 0, 10, defaults.marginVolatility),
    waccVolatility: readNumber(raw.waccVolatility, 0, 5, defaults.waccVolatility)
  };
  if (assumptions.wacc - assumptions.terminalGrowth <= 0.5) assumptions.wacc = Math.min(20, assumptions.terminalGrowth + 0.51);

  const ticker = readText(company.ticker, 'CUSTOM', 20).toUpperCase().replace(/[^A-Z0-9.^-]/g, '') || 'CUSTOM';
  return {
    ...createBlankModel(),
    id: `snapshot_${ticker.replace(/[^A-Z0-9_-]/gi, '_').toLowerCase()}`,
    ticker,
    name: readText(company.name, ticker, 100),
    sector: readText(company.sector, 'User-defined company', 100),
    currency,
    baseYear: readNumber(company.baseYear, 1900, 2100, new Date().getFullYear() - 1),
    assumptions,
    marketData: undefined
  };
}

export function fallbackCompanySelection(value: string): CompanyPreset {
  const trimmed = value.trim();
  const explicitExchange = /\.(NS|BO)$/i.test(trimmed);
  const preset = presetFor(trimmed);
  if (preset) return explicitExchange ? { ...preset, ticker: trimmed.toUpperCase(), marketData: undefined } : preset;
  const currency = inferCurrency(trimmed);
  const blank = createBlankModel();
  if (currency === 'INR') {
    applyInrDefaults(blank.assumptions);
    blank.assumptions.wacc = Number(calculateWacc(blank.assumptions).wacc.toFixed(2));
  }
  return { ...blank, ticker: trimmed.toUpperCase(), name: trimmed.toUpperCase(), currency };
}
