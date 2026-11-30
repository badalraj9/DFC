import { afterEach, describe, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';
import {
  compactMoney,
  currencySymbol,
  formatAccounting,
  formatMillions,
  formatMoney,
  formatNumber,
  formatPercent,
  localeForCurrency
} from './format';
import { createBlankModel, makeScenarioSet, presets } from './presets';
import { calculateDcf, calculateMonteCarlo, calculateWacc, isDCFInputs } from './dcf-engine';
import { fallbackCompanySelection, loadCompanySelection, parseSnapshot } from './company-loader';
import { buildWorkbook, safeFilenamePart, sanitizeCsvValue } from './xlsx-export';

describe('formatters and currency localization', () => {
  it('maps major currency symbols and falls back cleanly', () => {
    expect(currencySymbol('INR')).toBe('₹');
    expect(currencySymbol('USD')).toBe('$');
    expect(currencySymbol('EUR')).toBe('€');
    expect(currencySymbol('GBP')).toBe('£');
    expect(currencySymbol('JPY')).toBe('¥');
    expect(currencySymbol('CAD')).toBe('C$');
    expect(currencySymbol('AUD')).toBe('A$');
    expect(currencySymbol('CHF')).toBe('CHF ');
    expect(currencySymbol('SEK')).toBe('SEK ');
  });

  it('uses en-IN only for INR and en-US for all other currencies', () => {
    expect(localeForCurrency('INR')).toBe('en-IN');
    expect(localeForCurrency('USD')).toBe('en-US');
    expect(localeForCurrency('GBP')).toBe('en-US');
    expect(formatMoney(123456.7, 'USD', 1)).toBe('$123,456.7');
    expect(formatMoney(123456.7, 'INR', 1)).toBe('₹1,23,456.7');
    expect(formatMoney(100, 'CHF', 0)).toBe('CHF 100');
  });

  it('guards against non-finite and near-zero negative values across all formatters', () => {
    for (const bad of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(formatMoney(bad, 'USD')).toBe('N/A');
      expect(compactMoney(bad, 'USD')).toBe('N/A');
      expect(formatNumber(bad, 'USD')).toBe('N/A');
      expect(formatAccounting(bad, 'USD')).toBe('N/A');
      expect(formatMillions(bad, 'USD')).toBe('N/A');
      expect(formatPercent(bad)).toBe('N/A');
    }

    expect(formatMoney(-0, 'USD', 1)).toBe('$0.0');
    expect(formatMoney(-0.0001, 'USD', 1)).toBe('$0.0');
    expect(formatMoney(-0.05, 'USD', 1)).toBe('−$0.1');
    expect(formatNumber(-0, 'USD', 0)).toBe('0');
    expect(formatNumber(-0.0001, 'USD', 1)).toBe('0.0');
    expect(formatAccounting(-0, 'USD', 0)).toBe('0');
    expect(formatAccounting(-0.0001, 'USD', 0)).toBe('0');
    expect(formatAccounting(-42, 'USD', 0)).toBe('(42)');
    expect(formatMillions(-0.0001, 'USD')).toBe('0');
    expect(formatPercent(-0.0001, 1)).toBe('+0.0%');
  });

  it('formats compactMoney with T, B, and M suffixes', () => {
    expect(compactMoney(2_500_000, 'USD')).toBe('$2.50T');
    expect(compactMoney(12_340, 'EUR')).toBe('€12.34B');
    expect(compactMoney(450, 'USD')).toBe('$450M');
    expect(compactMoney(45.25, 'GBP')).toBe('£45.3M');
    expect(compactMoney(-0.0001, 'USD')).toBe('$0.0M');
    expect(compactMoney(-450, 'INR')).toBe('−₹450M');
  });
});

describe('presets reconciliation and scenario bounds', () => {
  it('reconciles every preset WACC with calculateWacc to 2 decimal places', () => {
    for (const preset of [...presets, createBlankModel()]) {
      expect(isDCFInputs(preset.assumptions)).toBe(true);
      const capmWacc = Number(calculateWacc(preset.assumptions).wacc.toFixed(2));
      expect(preset.assumptions.wacc).toBe(capmWacc);
      expect(calculateDcf(preset.assumptions)).not.toBeNull();
    }
  });

  it('keeps Bear/Bull valid, monotonic, and non-inverted across extreme bases', () => {
    const lowMarginBase = { ...presets[0]!.assumptions, ebitMargin: 1.0, longRunEbitMargin: 0.5 };
    const lowMarginSet = makeScenarioSet(lowMarginBase);
    expect(lowMarginSet.bear.ebitMargin).toBe(0);
    expect(lowMarginSet.bear.longRunEbitMargin).toBe(0);
    expect(isDCFInputs(lowMarginSet.bear)).toBe(true);

    const highWaccBase = { ...presets[0]!.assumptions, wacc: 22, terminalGrowth: 6 };
    const highSet = makeScenarioSet(highWaccBase);
    expect(highSet.bear.wacc).toBeGreaterThanOrEqual(highSet.base.wacc);
    expect(highSet.bull.wacc).toBeLessThanOrEqual(highSet.base.wacc);
    expect(highSet.bull.terminalGrowth).toBeGreaterThanOrEqual(highSet.base.terminalGrowth);
    expect(highSet.bear.terminalGrowth).toBeLessThanOrEqual(highSet.base.terminalGrowth);

    const tightSpreadBase = { ...presets[0]!.assumptions, wacc: 5.6, terminalGrowth: 4.8 };
    const tightSet = makeScenarioSet(tightSpreadBase);
    expect(Number((tightSet.bear.wacc - tightSet.bear.terminalGrowth).toFixed(4))).toBeGreaterThanOrEqual(0.6);
    expect(Number((tightSet.bull.wacc - tightSet.bull.terminalGrowth).toFixed(4))).toBeGreaterThanOrEqual(0.6);
    expect(calculateDcf(tightSet.bear)).not.toBeNull();
    expect(calculateDcf(tightSet.bull)).not.toBeNull();
  });
});

describe('company-loader signal, validation, error parsing, and INR defaults', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('passes AbortSignal, parses backend JSON errors, and applies INR CAPM defaults + WACC for live non-presets', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: async () => ({ error: 'Enter a valid ticker symbol.' })
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(loadCompanySelection('BAD', controller.signal)).rejects.toThrow('Enter a valid ticker symbol.');
    expect(fetchMock.mock.calls[0]?.[1]).toEqual({ signal: controller.signal });

    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        ticker: 'NEWCO.NS',
        name: 'NewCo India',
        currency: 'INR',
        price: 500,
        week52Low: 400,
        week52High: 600,
        revenue: 25000,
        ebitMargin: 20,
        taxRate: 25,
        daPercent: 3,
        capexPercent: 4,
        nwcPercent: 3.5,
        cash: 1000,
        debt: 500,
        shares: 100,
        beta: 0.9,
        debtWeight: 10,
        betaSource: 'calculated-2y-weekly',
        benchmarkTicker: '^NSEI',
        baseYear: 2025,
        periodType: 'TTM',
        asOf: new Date().toISOString()
      })
    });

    const loaded = await loadCompanySelection('NEWCO.NS');
    expect(loaded.live).toBe(true);
    expect(loaded.company.currency).toBe('INR');
    expect(loaded.company.assumptions.riskFreeRate).toBe(6.8);
    expect(loaded.company.assumptions.equityRiskPremium).toBe(6);
    expect(loaded.company.assumptions.costOfDebt).toBe(7.5);
    expect(loaded.company.assumptions.terminalGrowth).toBe(4.5);
    expect(loaded.company.assumptions.nwcPercent).toBe(3.5);
    const expectedWacc = Number(calculateWacc(loaded.company.assumptions).wacc.toFixed(2));
    expect(loaded.company.assumptions.wacc).toBe(expectedWacc);
  });

  it('infers foreign exchange currencies in fallbackCompanySelection and parseSnapshot', () => {
    expect(fallbackCompanySelection('VOD.L').currency).toBe('GBP');
    expect(fallbackCompanySelection('SHOP.TO').currency).toBe('CAD');
    expect(fallbackCompanySelection('WIPRO.NS').assumptions.riskFreeRate).toBe(6.8);
    const parsed = parseSnapshot(JSON.stringify({
      company: { ticker: 'SAP.DE', currency: 'eur' },
      assumptions: presets[0]!.assumptions
    }));
    expect(parsed.currency).toBe('EUR');
  });
});

describe('xlsx-export formulas, cached values, CSV sanitization, and multi-scenario summary', () => {
  it('sanitizes CSV injection prefixes while keeping numbers clean', () => {
    expect(sanitizeCsvValue('=CMD()')).toBe("'=CMD()");
    expect(sanitizeCsvValue('+1+1')).toBe("'+1+1");
    expect(sanitizeCsvValue('-cmd|calc')).toBe("'-cmd|calc");
    expect(sanitizeCsvValue('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(sanitizeCsvValue('\t=1')).toBe("'\t=1");
    expect(sanitizeCsvValue('\r=1')).toBe('"\'\r=1"');
    expect(sanitizeCsvValue(-42.5)).toBe('-42.5');
    expect(sanitizeCsvValue(-0)).toBe('0');
    expect(sanitizeCsvValue('Apple, Inc.')).toBe('"Apple, Inc."');
    expect(safeFilenamePart('../TCS.NS?')).toBe('TCS_NS');
    expect(safeFilenamePart('   ')).toBe('MODEL');
  });

  it('populates cached numeric values, RONIC #DIV/0! guard, Scenario Summary, and Exit Multiple sensitivity', async () => {
    const company = presets[0]!;
    const scenarios = makeScenarioSet(company.assumptions);
    const result = calculateDcf(company.assumptions)!;
    const mc = calculateMonteCarlo(company.assumptions, 500, 7);

    const wb = await buildWorkbook({
      company,
      assumptions: { ...company.assumptions, useRonicOverride: true, ronic: null },
      result,
      monteCarlo: mc,
      scenario: 'base',
      scenarios
    });

    expect(wb.SheetNames).toEqual([
      'Assumptions',
      'Projections',
      'EV Bridge',
      'Sensitivity',
      'Sensitivity Detail',
      'Monte Carlo',
      'Scenario Summary'
    ]);
    expect(wb.Workbook?.Sheets?.find(s => s.name === 'Sensitivity Detail')?.Hidden).toBe(1);
    expect((wb.Workbook as unknown as { CalcPr?: { fullCalcOnLoad?: boolean } })?.CalcPr?.fullCalcOnLoad).toBe(true);

    // Roundtrip through XLSX buffer to verify cached values persist cleanly
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const parsed = XLSX.read(buf, { type: 'buffer' });
    const proj = parsed.Sheets['Projections']!;
    expect(proj['C2']?.f).toBeTruthy();
    expect(proj['C2']?.v).toBeCloseTo(result.projections[0]!.revenue, 4);

    const bridge = parsed.Sheets['EV Bridge']!;
    expect(bridge['B4']?.f).toContain('ISNUMBER');
    expect(bridge['B12']?.f).toBeTruthy();
    expect(bridge['B12']?.v).toBeCloseTo(result.impliedPrice!, 2);

    const sens = parsed.Sheets['Sensitivity']!;
    expect(sens['D4']?.f).toBeTruthy();
    expect(sens['D4']?.v).toBeCloseTo(result.impliedPrice!, 2);

    const exitModel = { ...company.assumptions, terminalMethod: 'Exit Multiple' as const };
    const exitResult = calculateDcf(exitModel)!;
    const exitWb = await buildWorkbook({
      company,
      assumptions: exitModel,
      result: exitResult,
      scenario: 'base'
    });
    expect(exitWb.Sheets['Sensitivity']!['A1']?.v).toBe('WACC / Exit EV/EBITDA (x)');
    expect(exitWb.Sheets['Sensitivity']!['D4']?.v).toBeCloseTo(exitResult.impliedPrice!, 2);
  });
});
