import { describe, expect, it } from 'vitest';
import { parseSnapshot, serializeSnapshot } from './company-loader';
import { presets } from './presets';

const base = presets[0];

describe('JSON snapshot import/export', () => {
  it('round-trips a company and its active assumptions', () => {
    const json = JSON.stringify(serializeSnapshot(base, { ...base.assumptions, revenueGrowth: 12.5, shares: 15000 }));
    const loaded = parseSnapshot(json);
    expect(loaded.ticker).toBe('AAPL');
    expect(loaded.currency).toBe('USD');
    expect(loaded.assumptions.revenueGrowth).toBeCloseTo(12.5, 8);
    expect(loaded.assumptions.shares).toBe(15000);
    expect(loaded.assumptions.revenue).toBe(base.assumptions.revenue);
    expect(loaded.marketData).toBeUndefined();
  });

  it('clamps out-of-range inputs to the same ranges as the sliders', () => {
    const json = JSON.stringify(serializeSnapshot(base, {
      ...base.assumptions,
      revenueGrowth: 999, ebitMargin: -20, longRunEbitMargin: 999, taxRate: 900,
      daPercent: -4, capexPercent: 999, nwcPercent: -999, wacc: 99, terminalGrowth: 99,
      exitMultiple: 999, riskFreeRate: 999, betaUnlevered: 99, equityRiskPremium: 999,
      costOfDebt: 999, debtWeight: 999, growthVolatility: 999, marginVolatility: 999, waccVolatility: 999
    }));
    const a = parseSnapshot(json).assumptions;
    expect(a.revenueGrowth).toBe(80);
    expect(a.ebitMargin).toBe(0);
    expect(a.longRunEbitMargin).toBe(65);
    expect(a.taxRate).toBe(50);
    expect(a.daPercent).toBe(0);
    expect(a.capexPercent).toBe(30);
    expect(a.nwcPercent).toBe(-10);
    expect(a.wacc).toBe(20);
    expect(a.terminalGrowth).toBe(5);
    expect(a.exitMultiple).toBe(35);
    expect(a.riskFreeRate).toBe(15);
    expect(a.betaUnlevered).toBe(3);
    expect(a.equityRiskPremium).toBe(15);
    expect(a.costOfDebt).toBe(25);
    expect(a.debtWeight).toBe(85);
    expect(a.growthVolatility).toBe(20);
    expect(a.marginVolatility).toBe(10);
    expect(a.waccVolatility).toBe(5);
  });

  it('defaults missing fields, sanitizes identity, and repairs an invalid WACC/g pair', () => {
    const loaded = parseSnapshot(JSON.stringify({
      company: { ticker: 'ab!c 12', currency: 'inr', baseYear: null },
      assumptions: { revenueGrowth: 5, terminalGrowth: 4, wacc: 4.2, shares: null }
    }));
    expect(loaded.ticker).toBe('ABC12');
    expect(loaded.currency).toBe('INR');
    expect(loaded.assumptions.terminalMethod).toBe('Value Driver');
    expect(loaded.assumptions.useRonicOverride).toBe(false);
    expect(loaded.assumptions.ronic).toBeNull();
    expect(loaded.assumptions.shares).toBeNull();
    expect(loaded.assumptions.revenue).toBeGreaterThan(0);
    expect(loaded.assumptions.wacc - loaded.assumptions.terminalGrowth).toBeGreaterThan(0.5);
    expect(loaded.baseYear).toBe(new Date().getFullYear() - 1);
  });

  it('rejects invalid JSON, non-objects, and unsupported formats', () => {
    expect(() => parseSnapshot('not json')).toThrow();
    expect(() => parseSnapshot('[]')).toThrow(/JSON object/);
    expect(() => parseSnapshot('{}')).toThrow(/assumptions object/);
    expect(() => parseSnapshot('{"format":"other","assumptions":{}}')).toThrow(/Unsupported snapshot format/);
  });
});
