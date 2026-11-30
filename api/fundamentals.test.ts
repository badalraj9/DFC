import { describe, expect, it } from 'vitest';
import handler, { benchmarkFor, betaReadingFromCharts, buildFundamentals, clampBeta, computeRealizedBeta, safeChart, type BetaReading, type FundamentalsPayload, type PriceBar } from './fundamentals';
import { calculateWacc } from '../src/lib/dcf-engine';
import { presets } from '../src/lib/presets';

// Synthetic INFY.NS-shaped payload: Yahoo quotes the price in INR but reports the
// consolidated financials in USD. No network access is required.
const infy: FundamentalsPayload = {
  quote: {
    symbol: 'INFY.NS',
    currency: 'INR',
    financialCurrency: 'USD',
    regularMarketPrice: 1130,
    marketCap: 4_576_925_188_096,
    sharesOutstanding: 4_050_376_561
  },
  summary: {
    price: { longName: 'Infosys Limited', currency: 'INR', regularMarketPrice: 1130, marketCap: 4_576_925_188_096 },
    summaryDetail: {},
    financialData: {
      financialCurrency: 'USD',
      totalRevenue: 20_367_000_000,
      totalCash: 3_976_999_936,
      totalDebt: 890_000_000,
      operatingMargins: 0.2227
    },
    defaultKeyStatistics: { beta: 1.2 }
  },
  financialResult: [{
    date: 1790726400,
    periodType: 'TTM',
    totalRevenue: 20_367_000_000,
    operatingIncome: 4_147_000_000,
    taxProvision: 1000,
    pretaxIncome: 5000,
    dilutedAverageShares: 4_050_376_561,
    depreciationAndAmortizationInIncomeStatement: 800_000_000
  }],
  balanceResult: [{ cashAndCashEquivalents: 3_976_999_936, totalDebt: 890_000_000 }],
  cashflowResult: [{ capitalExpenditure: -318_000_000, depreciationAndAmortization: 800_000_000 }]
};

const FX = 83.5;
const debtMillions = 890_000_000 * FX / 1_000_000;
const marketCapMillions = 4_576_925_188_096 / 1_000_000;
const expectedWeight = debtMillions / (debtMillions + marketCapMillions) * 100;
const expectedDe = (expectedWeight / 100) / (1 - expectedWeight / 100);
const expectedBeta = 1.2 / (1 + (1 - 0.2) * expectedDe);

describe('cross-currency fundamentals normalization', () => {
  it('converts USD financials into the INR quote currency before deriving valuation inputs', () => {
    const result = buildFundamentals('INFY.NS', infy, FX);
    expect(result.currency).toBe('INR');
    expect(result.financialCurrency).toBe('USD');
    expect(result.fxRate).toBe(FX);
    expect(result.price).toBe(1130);
    expect(result.revenue).toBeCloseTo(20_367_000_000 * FX / 1_000_000, 6);
    expect(result.cash).toBeCloseTo(3_976_999_936 * FX / 1_000_000, 6);
    expect(result.debt).toBeCloseTo(debtMillions, 6);
    expect(result.shares).toBeCloseTo(4_050.376561, 6);
  });

  it('derives debtWeight and unlevered beta from a single matching D/E definition', () => {
    const result = buildFundamentals('INFY.NS', infy, FX);
    expect(result.debtWeight).toBeCloseTo(expectedWeight, 8);
    expect(result.taxRate).toBeCloseTo(20, 8);
    expect(result.beta).toBeCloseTo(expectedBeta, 8);
    const wacc = calculateWacc({
      ...presets[0]!.assumptions,
      betaUnlevered: result.beta!,
      debtWeight: result.debtWeight!,
      taxRate: result.taxRate!
    });
    expect(wacc.debtToEquity).toBeCloseTo(expectedDe, 8);
    expect(wacc.leveredBeta).toBeCloseTo(1.2, 8);
  });

  it('exposes the financial period so the UI can label the base year honestly', () => {
    const result = buildFundamentals('INFY.NS', infy, FX);
    expect(result.periodType).toBe('TTM');
    expect(result.baseYear).toBe(new Date(1790726400 * 1000).getUTCFullYear());
  });

  it('fails explicitly when the FX rate is missing or invalid', () => {
    expect(() => buildFundamentals('INFY.NS', infy, Number.NaN)).toThrow(/FX rate USD\/INR is unavailable/);
    expect(() => buildFundamentals('INFY.NS', infy, 0)).toThrow(/FX rate/);
    expect(() => buildFundamentals('INFY.NS', infy, -1)).toThrow(/FX rate/);
  });

  it('leaves same-currency financials untouched', () => {
    const sameCurrency: FundamentalsPayload = {
      ...infy,
      quote: { ...infy.quote, currency: 'INR', financialCurrency: 'INR' },
      summary: { ...infy.summary, financialData: { ...infy.summary.financialData, financialCurrency: 'INR' } }
    };
    const result = buildFundamentals('INFY.NS', sameCurrency, Number.NaN);
    expect(result.financialCurrency).toBe('INR');
    expect(result.fxRate).toBe(1);
    expect(result.revenue).toBeCloseTo(20_367_000_000 / 1_000_000, 6);
    expect(result.debt).toBeCloseTo(890_000_000 / 1_000_000, 6);
  });
});

describe('LSE GBp handling, fallbacks, clamping, and NWC extraction', () => {
  it('converts GBp quotes to GBP, scales price/52W by 1/100, and matches GBP financials without FX', () => {
    const lsePayload: FundamentalsPayload = {
      quote: {
        symbol: 'VOD.L',
        currency: 'GBp',
        financialCurrency: 'GBP',
        regularMarketPrice: 7500,
        fiftyTwoWeekLow: 6000,
        fiftyTwoWeekHigh: 9000,
        sharesOutstanding: 2_000_000_000
      },
      summary: {
        price: { longName: 'Vodafone Group', currency: 'GBp', regularMarketPrice: 7500 },
        summaryDetail: { fiftyTwoWeekLow: 6000, fiftyTwoWeekHigh: 9000 },
        financialData: { financialCurrency: 'GBP', totalRevenue: 40_000_000_000, totalCash: 5_000_000_000, totalDebt: 50_000_000_000 },
        defaultKeyStatistics: { beta: 1.0 }
      },
      financialResult: [{ date: 1700000000, periodType: 'ANNUAL', annualTotalRevenue: 40_000_000_000, annualTaxProvision: 500_000_000, annualPretaxIncome: 2_000_000_000 }],
      balanceResult: [{ cashAndCashEquivalents: 5_000_000_000, totalDebt: 50_000_000_000 }],
      cashflowResult: []
    };
    const result = buildFundamentals('VOD.L', lsePayload, Number.NaN);
    expect(result.currency).toBe('GBP');
    expect(result.financialCurrency).toBe('GBP');
    expect(result.fxRate).toBe(1);
    expect(result.price).toBeCloseTo(75, 6);
    expect(result.week52Low).toBeCloseTo(60, 6);
    expect(result.week52High).toBeCloseTo(90, 6);
    expect(result.revenue).toBeCloseTo(40_000, 6);
    expect(result.taxRate).toBeCloseTo(25, 6);
    // Missing marketCap falls back to GBP price (75) * 2B shares = 150B = 150,000 mm -> debtWeight = 50,000 / 200,000 = 25%
    expect(result.debtWeight).toBeCloseTo(25, 6);
    expect(result.benchmarkTicker).toBe('^FTSE');
  });

  it('scales GBp financialCurrency statements by 1/100 into GBP millions', () => {
    const penceFinancials: FundamentalsPayload = {
      quote: { symbol: 'TEST.L', currency: 'GBp', financialCurrency: 'GBp', regularMarketPrice: 500, marketCap: 5_000_000_000 },
      summary: { price: {}, summaryDetail: {}, financialData: { financialCurrency: 'GBp', totalRevenue: 100_000_000_000 }, defaultKeyStatistics: {} },
      financialResult: [{ totalRevenue: 100_000_000_000 }],
      balanceResult: [{ cashAndCashEquivalents: 10_000_000_000, totalDebt: 20_000_000_000 }],
      cashflowResult: []
    };
    const result = buildFundamentals('TEST.L', penceFinancials, Number.NaN);
    expect(result.currency).toBe('GBP');
    expect(result.financialCurrency).toBe('GBP');
    expect(result.revenue).toBeCloseTo(1000, 6);
    expect(result.cash).toBeCloseTo(100, 6);
    expect(result.debt).toBeCloseTo(200, 6);
  });

  it('prioritizes rows with totalRevenue, clamps invalid negatives, and extracts annual tax & NWC%', () => {
    const payload: FundamentalsPayload = {
      quote: { symbol: 'ACME', currency: 'USD', regularMarketPrice: 50, sharesOutstanding: -10 },
      summary: { price: {}, summaryDetail: {}, financialData: {}, defaultKeyStatistics: {} },
      financialResult: [
        { date: 1700000000 - 365 * 86_400, periodType: '12M', annualTotalRevenue: 1_000_000_000 },
        { date: 1700000000, periodType: '12M', annualTotalRevenue: 1_200_000_000, annualOperatingIncome: 240_000_000, annualIncomeTaxExpense: 42_000_000, annualIncomeBeforeTax: 200_000_000 },
        { date: 1710000000, periodType: '3M', taxProvision: 5 }
      ],
      balanceResult: [{ cashAndCashEquivalents: -50_000_000, totalDebt: -10_000_000 }],
      cashflowResult: [{ annualChangeInWorkingCapital: -10_000_000 }]
    };
    const result = buildFundamentals('ACME', payload, 1);
    expect(result.revenue).toBeCloseTo(1200, 6);
    expect(result.baseYear).toBe(new Date(1700000000 * 1000).getUTCFullYear());
    expect(result.taxRate).toBeCloseTo(21, 6);
    expect(result.cash).toBe(0);
    expect(result.debt).toBe(0);
    expect(result.shares).toBeNull();
    // -(-10M) / (1200M - 1000M) = 5%
    expect(result.nwcPercent).toBeCloseTo(5, 6);
  });
});

describe('fundamentals API handler status codes', () => {
  function mockRes() {
    const headers: Record<string, string> = {};
    let statusCode = 200;
    let payload: unknown;
    const res = {
      status(code: number) { statusCode = code; return res; },
      json(body: unknown) { payload = body; },
      setHeader(name: string, value: string) { headers[name] = value; }
    };
    return { res, getStatus: () => statusCode, getBody: () => payload, headers };
  }

  it('rejects non-GET methods with 405 and missing/invalid tickers with 400', async () => {
    const postMock = mockRes();
    await handler({ method: 'POST', query: { ticker: 'AAPL' } }, postMock.res);
    expect(postMock.getStatus()).toBe(405);

    const missingMock = mockRes();
    await handler({ method: 'GET', query: {} }, missingMock.res);
    expect(missingMock.getStatus()).toBe(400);

    const badSymbolMock = mockRes();
    await handler({ method: 'GET', query: { ticker: '$$$' } }, badSymbolMock.res);
    expect(badSymbolMock.getStatus()).toBe(400);
  });
});

const WEEK = 7 * 24 * 3600 * 1000;
const SERIES_START = Date.UTC(2024, 0, 1);

function syntheticSeries(count: number, beta: number, seed = 42) {
  let state = seed >>> 0;
  const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
  const market: PriceBar[] = [], stock: PriceBar[] = [];
  let marketPrice = 100, stockPrice = 50;
  for (let i = 0; i < count; i++) {
    market.push({ date: new Date(SERIES_START + i * WEEK), adjclose: marketPrice });
    stock.push({ date: new Date(SERIES_START + i * WEEK), adjclose: stockPrice });
    const marketReturn = (random() - 0.5) * 0.05;
    const stockReturn = beta * marketReturn + (random() - 0.5) * 0.002;
    marketPrice *= 1 + marketReturn;
    stockPrice *= 1 + stockReturn;
  }
  return { market, stock };
}

describe('realized beta', () => {
  it('recovers the beta of a synthetic correlated series', () => {
    const { market, stock } = syntheticSeries(80, 1.2);
    const beta = computeRealizedBeta(stock, market);
    expect(beta).not.toBeNull();
    expect(beta!).toBeGreaterThan(1.1);
    expect(beta!).toBeLessThan(1.3);
  });

  it('aligns series by UTC week despite shifted timestamps and unmatched bars', () => {
    const { market, stock } = syntheticSeries(80, 1.2);
    const regular = computeRealizedBeta(stock, market)!;
    const shiftedStock: PriceBar[] = stock.map(bar => ({ adjclose: bar.adjclose, date: (bar.date as Date).getTime() + 86_400_000 }));
    const shiftedIndex: PriceBar[] = market.map(bar => ({ adjclose: bar.adjclose, date: (bar.date as Date).getTime() + 86_400_000 }));
    shiftedIndex.push({ date: SERIES_START + 100 * WEEK, adjclose: 999 });
    expect(computeRealizedBeta(shiftedStock, shiftedIndex)!).toBeCloseTo(regular, 8);
  });

  it('returns null with fewer than 52 overlapping weekly returns', () => {
    const { market, stock } = syntheticSeries(52, 1.2);
    expect(computeRealizedBeta(stock, market)).toBeNull();
  });

  it('returns null when the benchmark has no variance', () => {
    const market: PriceBar[] = Array.from({ length: 80 }, (_, i) => ({ date: new Date(SERIES_START + i * WEEK), adjclose: 100 }));
    const { stock } = syntheticSeries(80, 1.2);
    expect(computeRealizedBeta(stock, market)).toBeNull();
  });

  it('clamps extreme betas to [0.2, 3.0]', () => {
    const high = syntheticSeries(80, 5);
    expect(computeRealizedBeta(high.stock, high.market)).toBe(3);
    const low = syntheticSeries(80, 0.01);
    expect(computeRealizedBeta(low.stock, low.market)).toBe(0.2);
  });

  it('selects the expected benchmark per suffix', () => {
    expect(benchmarkFor('INFY.NS')).toBe('^NSEI');
    expect(benchmarkFor('RELIANCE.BO')).toBe('^NSEI');
    expect(benchmarkFor('VOD.L')).toBe('^FTSE');
    expect(benchmarkFor('SHOP.TO')).toBe('^GSPTSE');
    expect(benchmarkFor('AAPL')).toBe('^GSPC');
  });

  it('clamps a Yahoo fallback and exposes a final 1.0 fallback', () => {
    expect(clampBeta(0.02)).toBe(0.2);
    expect(clampBeta(9)).toBe(3);
    expect(clampBeta(null)).toBeNull();
    const reading: BetaReading = { beta: clampBeta(0.02)!, betaSource: 'yahoo-summary', benchmarkTicker: benchmarkFor('NEWCO') };
    expect(reading.beta).toBe(0.2);
    expect(reading.benchmarkTicker).toBe('^GSPC');
  });

  it('feeds the realized levered beta into the same un-levering step', () => {
    const override: BetaReading = { beta: 0.9, betaSource: 'calculated-2y-weekly', benchmarkTicker: '^NSEI' };
    const result = buildFundamentals('INFY.NS', infy, FX, override);
    const de = (result.debtWeight! / 100) / (1 - result.debtWeight! / 100);
    expect(result.beta).toBeCloseTo(0.9 / (1 + (1 - result.taxRate! / 100) * de), 8);
    expect(result.betaSource).toBe('calculated-2y-weekly');
    expect(result.benchmarkTicker).toBe('^NSEI');
    const wacc = calculateWacc({ ...presets[0]!.assumptions, betaUnlevered: result.beta!, debtWeight: result.debtWeight!, taxRate: result.taxRate! });
    expect(wacc.leveredBeta).toBeCloseTo(0.9, 8);
  });
});

describe('partial-outage beta fallback', () => {
  it('falls back to the clamped Yahoo summary beta when charts fail', () => {
    expect(betaReadingFromCharts(null, null, 0.02, 'INFY.NS')).toEqual({
      beta: 0.2, betaSource: 'yahoo-summary', benchmarkTicker: '^NSEI'
    });
  });

  it('falls back to 1.0 when both charts and Yahoo beta are unavailable', () => {
    expect(betaReadingFromCharts(null, null, null, 'INFY.NS')).toEqual({
      beta: 1, betaSource: 'fallback', benchmarkTicker: '^NSEI'
    });
  });

  it('uses the realized beta when both charts are healthy', () => {
    const { market, stock } = syntheticSeries(80, 1.4);
    const reading = betaReadingFromCharts({ quotes: stock }, { quotes: market }, 0.02, 'AAPL');
    expect(reading.betaSource).toBe('calculated-2y-weekly');
    expect(reading.beta).toBeGreaterThan(1.3);
    expect(reading.benchmarkTicker).toBe('^GSPC');
  });

  it('times out a stalled chart call without throwing', async () => {
    expect(await safeChart(new Promise<number>(() => {}), 'chart TEST', 5)).toBeNull();
  });

  it('swallows a rejected chart call', async () => {
    expect(await safeChart(Promise.reject(new Error('rate limited')), 'chart TEST', 50)).toBeNull();
  });
});
