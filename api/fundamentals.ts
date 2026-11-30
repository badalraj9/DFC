import YahooFinance from 'yahoo-finance2';

const yahoo = new YahooFinance({ suppressNotices: ['yahooSurvey'] });

type YahooValue = number | { raw?: number } | null | undefined;
type AnyRecord = Record<string, any>;

const numberValue = (value: YahooValue): number | null => {
  const number = typeof value === 'number' ? value : value && typeof value === 'object' ? value.raw : null;
  return typeof number === 'number' && Number.isFinite(number) ? number : null;
};
const record = (value: unknown): AnyRecord => value && typeof value === 'object' ? value as AnyRecord : {};
const first = (...values: YahooValue[]) => values.map(numberValue).find((value): value is number => value !== null) ?? null;
const safe = <T,>(request: Promise<T>) => request.catch(() => null);

function epochSeconds(value: unknown): number | null {
  const num = numberValue(value as YahooValue);
  if (num !== null) return num;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
  }
  if (typeof value === 'string' && value.trim()) {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
  }
  return null;
}

/** Chart calls are non-critical: a slow or failing history fetch must never block
 * the core valuation. Bound them and log once so outages are observable. */
export async function safeChart<T>(request: Promise<T>, label: string, timeoutMs = 8000): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>(resolve => {
    timer = setTimeout(() => { console.warn(`[fundamentals] ${label} timed out after ${timeoutMs}ms`); resolve(null); }, timeoutMs);
  });
  try {
    return await Promise.race([request, timeout]).catch(error => {
      console.warn(`[fundamentals] ${label} failed:`, error instanceof Error ? error.message : String(error));
      return null;
    });
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function latestWith(series: unknown, priorityKeys: string[], fallbackKeys: string[] = []): AnyRecord {
  if (!Array.isArray(series)) return {};
  for (let index = series.length - 1; index >= 0; index--) {
    const row = record(series[index]);
    if (priorityKeys.some(key => numberValue(row[key]) !== null)) return row;
  }
  if (fallbackKeys.length > 0) {
    for (let index = series.length - 1; index >= 0; index--) {
      const row = record(series[index]);
      if (fallbackKeys.some(key => numberValue(row[key]) !== null)) return row;
    }
  }
  return {};
}

export type FundamentalsPayload = {
  quote: AnyRecord;
  summary: AnyRecord;
  financialResult: unknown;
  balanceResult: unknown;
  cashflowResult: unknown;
};

function resolveSymbol(rawTicker: string) {
  const ticker = rawTicker.trim().toUpperCase();
  if (!/^[A-Z0-9.^=-]{1,20}(\.[A-Z]{1,4})?$/.test(ticker)) throw new TypeError('Enter a valid ticker symbol.');
  return ticker.includes('.') ? ticker : /^(TCS|RELIANCE|HDFCBANK|INFY|ICICIBANK|SBIN|WIPRO|LT)$/.test(ticker) ? `${ticker}.NS` : ticker;
}

function quoteCurrencyFor(symbol: string, quote: AnyRecord, priceInfo: AnyRecord) {
  const raw = String(quote.currency ?? priceInfo.currency ?? '').trim();
  if (raw === 'GBp' || raw === 'GBX') return { currency: 'GBP', isPence: true };
  const reported = raw.toUpperCase();
  if (reported === 'INR' || symbol.endsWith('.NS') || symbol.endsWith('.BO')) return { currency: 'INR', isPence: false };
  return { currency: reported || 'USD', isPence: false };
}

function financialCurrencyFor(quote: AnyRecord, financial: AnyRecord, fallbackCurrency: string) {
  const raw = String(quote.financialCurrency ?? financial.financialCurrency ?? '').trim();
  if (!raw) return { currency: fallbackCurrency, isPence: false };
  if (raw === 'GBp' || raw === 'GBX') return { currency: 'GBP', isPence: true };
  return { currency: raw.toUpperCase(), isPence: false };
}

export type BetaSource = 'calculated-2y-weekly' | 'yahoo-summary' | 'fallback';
export type BetaReading = { beta: number; betaSource: BetaSource; benchmarkTicker: string };
export type PriceBar = { date: Date | string | number; adjclose?: number | null; close?: number | null };

const BETA_MIN = 0.2;
const BETA_MAX = 3.0;
const MIN_WEEKLY_RETURNS = 52;

export function benchmarkFor(symbol: string) {
  const upper = symbol.trim().toUpperCase();
  if (/\.(NS|BO)$/.test(upper)) return '^NSEI';
  if (/\.L$/.test(upper)) return '^FTSE';
  if (/\.TO$/.test(upper)) return '^GSPTSE';
  return '^GSPC';
}

export function clampBeta(value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  return Math.max(BETA_MIN, Math.min(BETA_MAX, value));
}

/** Normalize a weekly bar to the Monday of its UTC week so stock and index bars
 * align across exchange holidays and differing intraday timestamps. */
function weekKey(value: Date | string | number) {
  const date = new Date(value);
  const mondayOffset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - mondayOffset);
  return date.toISOString().slice(0, 10);
}

/** Cov(Rstock, Rindex) / Var(Rindex) from aligned weekly adjusted closes. */
export function computeRealizedBeta(stockQuotes: PriceBar[], indexQuotes: PriceBar[]) {
  const closes = (quotes: PriceBar[]) => {
    const result = new Map<string, number>();
    for (const bar of quotes) {
      const price = bar.adjclose ?? bar.close;
      if (typeof price === 'number' && Number.isFinite(price) && price > 0) result.set(weekKey(bar.date), price);
    }
    return result;
  };
  const stock = closes(stockQuotes);
  const index = closes(indexQuotes);
  const keys = [...stock.keys()].filter(key => index.has(key)).sort();
  if (keys.length - 1 < MIN_WEEKLY_RETURNS) return null;
  const stockReturns: number[] = [];
  const indexReturns: number[] = [];
  for (let i = 1; i < keys.length; i++) {
    const prevKey = keys[i - 1]!;
    const currKey = keys[i]!;
    stockReturns.push(stock.get(currKey)! / stock.get(prevKey)! - 1);
    indexReturns.push(index.get(currKey)! / index.get(prevKey)! - 1);
  }
  const meanStock = stockReturns.reduce((sum, value) => sum + value, 0) / stockReturns.length;
  const meanIndex = indexReturns.reduce((sum, value) => sum + value, 0) / indexReturns.length;
  let covariance = 0, variance = 0;
  for (let i = 0; i < indexReturns.length; i++) {
    const idxDiff = (indexReturns[i] ?? 0) - meanIndex;
    const stkDiff = (stockReturns[i] ?? 0) - meanStock;
    covariance += idxDiff * stkDiff;
    variance += idxDiff ** 2;
  }
  if (!(variance > 0)) return null;
  const raw = covariance / variance;
  return Number.isFinite(raw) ? Math.max(BETA_MIN, Math.min(BETA_MAX, raw)) : null;
}

function fallbackBetaReading(symbol: string, yahooBeta: number | null): BetaReading {
  const clamped = clampBeta(yahooBeta);
  return clamped !== null
    ? { beta: clamped, betaSource: 'yahoo-summary', benchmarkTicker: benchmarkFor(symbol) }
    : { beta: 1, betaSource: 'fallback', benchmarkTicker: benchmarkFor(symbol) };
}

/** Pure resolver: chart failures or too-short history degrade to a clamped Yahoo
 * summary beta, then to 1.0. It never throws. */
export function betaReadingFromCharts(stockChart: { quotes?: PriceBar[] } | null, indexChart: { quotes?: PriceBar[] } | null, yahooBeta: number | null, symbol: string): BetaReading {
  const realized = stockChart && indexChart ? computeRealizedBeta(stockChart.quotes ?? [], indexChart.quotes ?? []) : null;
  return realized !== null
    ? { beta: realized, betaSource: 'calculated-2y-weekly', benchmarkTicker: benchmarkFor(symbol) }
    : fallbackBetaReading(symbol, yahooBeta);
}

function extractNwcPercent(financialResult: unknown, income: AnyRecord, cashflowResult: unknown, cashFlow: AnyRecord): number | null {
  const nwcSource = first(
    cashFlow.trailingChangeInWorkingCapital,
    cashFlow.annualChangeInWorkingCapital,
    cashFlow.changeInWorkingCapital
  );
  const fallbackCashFlow = nwcSource === null
    ? latestWith(cashflowResult, ['trailingChangeInWorkingCapital', 'annualChangeInWorkingCapital', 'changeInWorkingCapital'])
    : cashFlow;
  const changeInWorkingCapital = nwcSource ?? first(
    fallbackCashFlow.trailingChangeInWorkingCapital,
    fallbackCashFlow.annualChangeInWorkingCapital,
    fallbackCashFlow.changeInWorkingCapital
  );
  if (changeInWorkingCapital === null || !Array.isArray(financialResult) || financialResult.length < 2) return null;
  const curRev = first(income.trailingTotalRevenue, income.annualTotalRevenue, income.totalRevenue);
  if (curRev === null) return null;
  const curDate = epochSeconds(income.date);
  let priorRev: number | null = null;
  const MIN_YEAR_SEC = 280 * 86_400;
  const MAX_YEAR_SEC = 450 * 86_400;
  for (let i = financialResult.length - 1; i >= 0; i--) {
    const row = record(financialResult[i]);
    if (row === income) continue;
    const rev = first(row.trailingTotalRevenue, row.annualTotalRevenue, row.totalRevenue);
    if (rev === null) continue;
    const rowDate = epochSeconds(row.date);
    if (curDate !== null && rowDate !== null) {
      const diff = curDate - rowDate;
      if (diff >= MIN_YEAR_SEC && diff <= MAX_YEAR_SEC) {
        priorRev = rev;
        break;
      }
    } else if (curDate === null && rowDate === null) {
      priorRev = rev;
      break;
    }
  }
  if (priorRev === null) return null;
  const deltaRev = curRev - priorRev;
  if (!(deltaRev > 0)) return null;
  // Yahoo cash-flow changeInWorkingCapital is negative for cash outflows (NWC build)
  const rawPct = (-changeInWorkingCapital / deltaRev) * 100;
  if (!Number.isFinite(rawPct) || rawPct < -15 || rawPct > 25) return null;
  return Math.max(-10, Math.min(20, rawPct));
}

/** Pure normalizer from Yahoo payloads to the app's units (local-currency millions).
 * `fxRate` converts one unit of financialCurrency into quoteCurrency; pass 1 when they
 * match. Monetary fields are converted before D/E and debtWeight are derived, so the
 * engine's Hamada re-levering exactly reverses this un-levering. */
export function buildFundamentals(rawTicker: string, raw: FundamentalsPayload, fxRate: number, betaOverride?: BetaReading) {
  const symbol = resolveSymbol(rawTicker);
  const { quote, summary, financialResult, balanceResult, cashflowResult } = raw;
  const financial = record(summary.financialData);
  const priceInfo = record(summary.price);
  const detail = record(summary.summaryDetail);
  const statistics = record(summary.defaultKeyStatistics);
  const income = latestWith(
    financialResult,
    ['trailingTotalRevenue', 'annualTotalRevenue', 'totalRevenue'],
    ['trailingOperatingIncome', 'annualOperatingIncome', 'operatingIncome', 'EBIT', 'trailingTaxProvision', 'annualTaxProvision', 'taxProvision']
  );
  const balance = latestWith(balanceResult, ['quarterlyCashAndCashEquivalents', 'quarterlyCashCashEquivalentsAndShortTermInvestments', 'cashAndCashEquivalents', 'cashCashEquivalentsAndShortTermInvestments', 'quarterlyTotalDebt', 'totalDebt']);
  const cashFlow = latestWith(
    cashflowResult,
    ['trailingCapitalExpenditure', 'trailingCapitalExpenditures', 'capitalExpenditure', 'capitalExpenditures', 'trailingDepreciationAndAmortization', 'depreciationAndAmortization', 'depreciation'],
    ['trailingChangeInWorkingCapital', 'annualChangeInWorkingCapital', 'changeInWorkingCapital']
  );

  const quoteCurrencyInfo = quoteCurrencyFor(symbol, quote, priceInfo);
  const quoteCurrency = quoteCurrencyInfo.currency;
  const quoteScale = quoteCurrencyInfo.isPence ? 0.01 : 1;

  const financialCurrencyInfo = financialCurrencyFor(quote, financial, quoteCurrency);
  const financialCurrency = financialCurrencyInfo.currency;
  const financialScale = financialCurrencyInfo.isPence ? 0.01 : 1;

  const needsConversion = financialCurrency !== quoteCurrency;
  const rate = needsConversion ? fxRate : 1;
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error(`FX rate ${financialCurrency}/${quoteCurrency} is unavailable; cannot normalize ${financialCurrency} financials for ${symbol}.`);
  }
  const toMillions = (value: number | null) => value === null ? null : value * rate * financialScale / 1_000_000;

  const rawPrice = first(quote.regularMarketPrice, priceInfo.regularMarketPrice);
  const price = rawPrice === null ? null : Math.max(0, rawPrice * quoteScale);
  const rawWeek52Low = first(detail.fiftyTwoWeekLow, quote.fiftyTwoWeekLow);
  const week52Low = rawWeek52Low === null ? null : Math.max(0, rawWeek52Low * quoteScale);
  const rawWeek52High = first(detail.fiftyTwoWeekHigh, quote.fiftyTwoWeekHigh);
  const week52High = rawWeek52High === null ? null : Math.max(0, rawWeek52High * quoteScale);

  const rawRevenue = toMillions(first(income.trailingTotalRevenue, income.annualTotalRevenue, income.totalRevenue, financial.totalRevenue));
  const revenue = rawRevenue === null ? null : Math.max(0, rawRevenue);
  const ebit = toMillions(first(income.trailingOperatingIncome, income.trailingEbit, income.annualOperatingIncome, income.annualEbit, income.operatingIncome, income.EBIT));
  const operatingMargin = numberValue(financial.operatingMargins);
  const rawCash = toMillions(first(financial.totalCash, balance.quarterlyCashAndCashEquivalents, balance.quarterlyCashCashEquivalentsAndShortTermInvestments, balance.cashAndCashEquivalents, balance.cashCashEquivalentsAndShortTermInvestments));
  const cash = rawCash === null ? null : Math.max(0, rawCash);
  const rawDebt = toMillions(first(financial.totalDebt, balance.quarterlyTotalDebt, balance.quarterlyLongTermDebt, balance.totalDebt, balance.longTermDebt));
  const debt = rawDebt === null ? null : Math.max(0, rawDebt);

  const rawShares = first(income.trailingDilutedAverageShares, income.annualDilutedAverageShares, income.trailingDilutedSharesOutstanding, income.dilutedAverageShares, statistics.dilutedSharesOutstanding, statistics.sharesOutstanding, financial.sharesOutstanding, quote.sharesOutstanding);
  const validShares = rawShares !== null && rawShares > 0 ? rawShares : null;
  const shares = validShares === null ? null : validShares / 1_000_000;

  const rawMarketCap = first(quote.marketCap, priceInfo.marketCap);
  const marketCap = rawMarketCap !== null && rawMarketCap > 0
    ? rawMarketCap
    : (price !== null && price > 0 && validShares !== null ? price * validShares : null);

  const yahooBeta = first(statistics.beta, financial.beta, quote.beta);
  const betaReading = betaOverride ?? fallbackBetaReading(symbol, yahooBeta);
  const taxProvision = first(
    income.trailingTaxProvision,
    income.trailingIncomeTaxExpense,
    income.annualTaxProvision,
    income.annualIncomeTaxExpense,
    income.taxProvision
  );
  const pretaxIncome = first(
    income.trailingPretaxIncome,
    income.trailingIncomeBeforeTax,
    income.annualPretaxIncome,
    income.annualIncomeBeforeTax,
    income.pretaxIncome
  );
  const taxRate = taxProvision !== null && pretaxIncome !== null && pretaxIncome > 0 ? taxProvision / pretaxIncome * 100 : null;
  const da = toMillions(first(cashFlow.trailingDepreciationAndAmortization, cashFlow.trailingDepreciation, cashFlow.depreciationAndAmortization, cashFlow.depreciationAndAmortizationInIncomeStatement, income.depreciationAndAmortizationInIncomeStatement, income.reconciledDepreciation));
  const capex = toMillions(first(cashFlow.trailingCapitalExpenditure, cashFlow.trailingCapitalExpenditures, cashFlow.capitalExpenditures, cashFlow.capitalExpenditure));
  const nwcPercent = extractNwcPercent(financialResult, income, cashflowResult, cashFlow);
  const ratio = (numerator: number | null, denominator: number | null) => numerator !== null && denominator !== null && denominator > 0 ? Math.abs(numerator / denominator) * 100 : null;

  const marketCapMillions = marketCap !== null && marketCap > 0 ? marketCap / 1_000_000 : null;
  const debtWeight = debt !== null && debt >= 0 && marketCapMillions !== null
    ? Math.max(0, Math.min(0.999, debt / (debt + marketCapMillions)))
    : null;
  const debtToEquity = debtWeight !== null ? debtWeight / (1 - debtWeight) : 0;
  const fiscalDate = epochSeconds(income.date);
  const baseYear = fiscalDate !== null ? new Date(fiscalDate * 1000).getUTCFullYear() : null;
  const periodType = String(income.periodType ?? '');

  return {
    ticker: symbol,
    name: String(priceInfo.longName ?? priceInfo.shortName ?? quote.longName ?? quote.shortName ?? symbol),
    currency: quoteCurrency,
    financialCurrency,
    fxRate: needsConversion ? rate : 1,
    price,
    week52Low,
    week52High,
    revenue,
    ebitMargin: ebit !== null && revenue !== null && revenue > 0 ? Math.max(0, Math.min(100, ebit / revenue * 100)) : operatingMargin === null ? null : Math.max(0, Math.min(100, operatingMargin * 100)),
    taxRate: taxRate === null ? null : Math.max(0, Math.min(100, taxRate)),
    daPercent: ratio(da, revenue),
    capexPercent: ratio(capex, revenue),
    nwcPercent,
    cash,
    debt,
    shares,
    beta: betaReading.beta / (1 + (1 - (taxRate ?? 21) / 100) * debtToEquity),
    betaSource: betaReading.betaSource,
    benchmarkTicker: betaReading.benchmarkTicker,
    debtWeight: debtWeight === null ? null : debtWeight * 100,
    baseYear,
    periodType,
    asOf: new Date().toISOString()
  };
}

async function fetchFxRate(from: string, to: string): Promise<number> {
  if (from === to) return 1;
  const quoted = record(await safe(yahoo.quote(`${from}${to}=X`)));
  const rate = first(quoted.regularMarketPrice);
  if (rate === null || rate <= 0) throw new Error(`FX rate ${from}/${to} is unavailable; cannot normalize ${from} financials to ${to}.`);
  return rate;
}

export async function getFundamentals(rawTicker: string) {
  const symbol = resolveSymbol(rawTicker);
  const benchmarkTicker = benchmarkFor(symbol);
  const periodEnd = new Date();
  const periodStart = new Date(periodEnd.getTime() - 2 * 365 * 24 * 3600 * 1000);
  const chartOptions = { period1: periodStart, period2: periodEnd, interval: '1wk' as const };
  const [quoteResult, summaryResult, financialResult, balanceResult, cashflowResult, stockChart, indexChart] = await Promise.all([
    yahoo.quote(symbol),
    safe(yahoo.quoteSummary(symbol, { modules: ['price', 'summaryDetail', 'financialData', 'defaultKeyStatistics'] })),
    safe(yahoo.fundamentalsTimeSeries(symbol, { period1: '2020-01-01', type: 'trailing', module: 'financials' }, { validateResult: false })),
    safe(yahoo.fundamentalsTimeSeries(symbol, { period1: '2020-01-01', type: 'quarterly', module: 'balance-sheet' }, { validateResult: false })),
    safe(yahoo.fundamentalsTimeSeries(symbol, { period1: '2020-01-01', type: 'trailing', module: 'cash-flow' }, { validateResult: false })),
    safeChart(yahoo.chart(symbol, chartOptions), `chart ${symbol}`),
    safeChart(yahoo.chart(benchmarkTicker, chartOptions), `chart ${benchmarkTicker}`)
  ]);
  const raw: FundamentalsPayload = { quote: record(quoteResult), summary: record(summaryResult), financialResult, balanceResult, cashflowResult };
  const quoteCurrency = quoteCurrencyFor(symbol, raw.quote, record(record(raw.summary).price)).currency;
  const financialCurrency = financialCurrencyFor(raw.quote, record(record(raw.summary).financialData), quoteCurrency).currency;
  const fxRate = financialCurrency === quoteCurrency ? 1 : await fetchFxRate(financialCurrency, quoteCurrency);
  const yahooBeta = first(record(raw.summary).defaultKeyStatistics?.beta, record(raw.summary).financialData?.beta, raw.quote.beta);
  const betaReading = betaReadingFromCharts(stockChart, indexChart, yahooBeta, symbol);
  return buildFundamentals(rawTicker, raw, fxRate, betaReading);
}

type HandlerRequest = { method?: string; query?: Record<string, string | string[] | undefined> };
type HandlerResponse = { status(code: number): HandlerResponse; json(body: unknown): void; setHeader?(name: string, value: string): void };

export default async function handler(req: HandlerRequest, res: HandlerResponse) {
  if (req.method && req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed.' });
  const ticker = req.query?.ticker;
  if (typeof ticker !== 'string' || !ticker.trim()) return res.status(400).json({ error: 'A ticker query parameter is required.' });
  try {
    const result = await getFundamentals(ticker);
    res.setHeader?.('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
    return res.status(200).json(result);
  }
  catch (error) { return res.status(error instanceof TypeError ? 400 : 502).json({ error: error instanceof Error ? error.message : 'Market data is unavailable.' }); }
}
