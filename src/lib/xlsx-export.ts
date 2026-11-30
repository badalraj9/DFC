import {
  calculateDcf,
  calculateDcfCore,
  calculateExitSensitivity,
  calculateMonteCarlo,
  calculateSensitivity,
  calculateWacc,
  sensitivityAxis,
  type DCFInputs,
  type DCFResult,
  type MonteCarloResult,
  type ScenarioKey
} from './dcf-engine';
import type { CompanyPreset } from './presets';

export type WorkbookInput = {
  company: CompanyPreset;
  assumptions: DCFInputs;
  result: DCFResult | null;
  monteCarlo?: MonteCarloResult | null;
  scenario: ScenarioKey;
  scenarios?: Record<ScenarioKey, DCFInputs>;
};

const moneyFormat = '#,##0.0;[Red](#,##0.0);-';
const priceFormat = '#,##0.00;[Red](#,##0.00);-';
const NA_ERROR_CODE = 0x2a;

type SheetFormulaCell = {
  t: 'n' | 'str' | 'e';
  f: string;
  v?: number;
  z?: string;
};

function formulaCell(
  formula: string,
  format?: string,
  cached?: number | null,
  naOnNull = false
): SheetFormulaCell {
  const cleanFormula = formula.startsWith('=') ? formula.slice(1) : formula;
  if (cached !== null && cached !== undefined && Number.isFinite(cached)) {
    return { t: 'n', f: cleanFormula, v: cached, ...(format ? { z: format } : {}) };
  }
  if (naOnNull) {
    return { t: 'e', f: cleanFormula, v: NA_ERROR_CODE, ...(format ? { z: format } : {}) };
  }
  return { t: 'n', f: cleanFormula, ...(format ? { z: format } : {}) };
}

export function sanitizeCsvValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 'N/A';
    return Object.is(value, -0) ? '0' : String(value);
  }
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text) || /^\s+[=+\-@]/.test(text)) {
    text = `'${text}`;
  }
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function safeFilenamePart(text: string): string {
  const cleaned = text
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return cleaned || 'MODEL';
}

type ProjectionCacheRow = {
  revenue: number;
  growth: number;
  ebitMargin: number;
  ebit: number;
  taxes: number;
  nopat: number;
  da: number;
  capex: number;
  deltaNwc: number;
  ufcf: number;
  discountFactor: number;
  pvFcf: number;
  ebitda: number;
};

function computeProjectionCache(a: DCFInputs, wacc: number, terminalGrowth: number): ProjectionCacheRow[] {
  let priorRevenue = a.revenue;
  const rows: ProjectionCacheRow[] = [];
  for (let year = 1; year <= 10; year++) {
    const fade = year <= 5 ? 0 : (year - 5) / 5;
    const growth = year <= 5 ? a.revenueGrowth : a.revenueGrowth + (terminalGrowth - a.revenueGrowth) * fade;
    const ebitMargin = year <= 5 ? a.ebitMargin : a.ebitMargin + (a.longRunEbitMargin - a.ebitMargin) * fade;
    const revenue = priorRevenue * (1 + growth / 100);
    const ebit = revenue * ebitMargin / 100;
    const taxes = ebit * a.taxRate / 100;
    const nopat = ebit - taxes;
    const da = revenue * a.daPercent / 100;
    const capex = revenue * a.capexPercent / 100;
    const deltaNwc = (revenue - priorRevenue) * a.nwcPercent / 100;
    const ufcf = nopat + da - capex - deltaNwc;
    const discountFactor = 1 / Math.pow(1 + wacc / 100, year - 0.5);
    rows.push({
      revenue,
      growth,
      ebitMargin,
      ebit,
      taxes,
      nopat,
      da,
      capex,
      deltaNwc,
      ufcf,
      discountFactor,
      pvFcf: ufcf * discountFactor,
      ebitda: ebit + da
    });
    priorRevenue = revenue;
  }
  return rows;
}

export async function buildWorkbook({ company, assumptions: a, result, monteCarlo, scenario, scenarios }: WorkbookInput) {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  const resolvedResult = result ?? calculateDcf(a);
  const waccStats = calculateWacc(a);
  const ronicUsedCached = a.useRonicOverride && a.ronic !== null && Number.isFinite(a.ronic) && a.ronic > 0 ? a.ronic : a.wacc;
  const baseProjections = resolvedResult?.projections ?? computeProjectionCache(a, a.wacc, a.terminalGrowth);

  const assumptionRows: unknown[][] = [
    ['VALU.SH · TEN-YEAR FORMULA-DRIVEN DCF'],
    [],
    ['Company', company.name],
    ['Ticker', company.ticker],
    ['Currency', company.currency],
    ['Units', `Millions of ${company.currency}; shares in millions; price per share`],
    ['Scenario', scenario.toUpperCase()],
    [],
    ['Base revenue', a.revenue],
    ['Stage-1 revenue CAGR (%)', a.revenueGrowth],
    ['Target EBIT margin (%)', a.ebitMargin],
    ['Long-run EBIT margin (%)', a.longRunEbitMargin],
    ['Tax rate (%)', a.taxRate],
    ['D&A / revenue (%)', a.daPercent],
    ['CapEx / revenue (%)', a.capexPercent],
    ['ΔNWC / incremental revenue (%)', a.nwcPercent],
    ['WACC (%)', a.wacc],
    ['Terminal method', a.terminalMethod],
    ['Terminal growth (%)', a.terminalGrowth],
    ['Exit EV / EBITDA multiple (x)', a.exitMultiple],
    ['RONIC override (%)', a.ronic],
    ['Use RONIC override', a.useRonicOverride ? 1 : 0],
    ['Cash', a.cash],
    ['Debt', a.debt],
    ['Diluted shares (millions)', a.shares],
    ['Current market price', a.currentMarketPrice],
    [],
    ['Risk-free rate (%)', a.riskFreeRate],
    ['Unlevered beta', a.betaUnlevered],
    ['Equity risk premium (%)', a.equityRiskPremium],
    ['Cost of debt (%)', a.costOfDebt],
    ['Debt / capital (%)', a.debtWeight],
    ['Cost of equity (%)', formulaCell('=B28+B35*B30', '0.00', waccStats.costOfEquity)],
    ['CAPM WACC (%)', formulaCell('=(1-B32/100)*B33+B32/100*B31*(1-B13/100)', '0.00', waccStats.wacc)],
    ['Hamada levered beta', formulaCell('=B29*(1+(1-B13/100)*B36)', '0.00', waccStats.leveredBeta)],
    ['Debt / equity', formulaCell('=B32/(100-B32)', '0.0000', waccStats.debtToEquity)],
    ['Stage-1 growth volatility (%)', a.growthVolatility],
    ['EBIT margin volatility (%)', a.marginVolatility],
    ['WACC volatility (%)', a.waccVolatility]
  ];
  const assumptionsSheet = XLSX.utils.aoa_to_sheet(assumptionRows);
  assumptionsSheet['!cols'] = [{ wch: 38 }, { wch: 48 }];
  XLSX.utils.book_append_sheet(wb, assumptionsSheet, 'Assumptions');

  const projectionRows: unknown[][] = [['Year', 'Stage', 'Revenue', 'Growth (%)', 'EBIT Margin (%)', 'EBIT', 'Taxes', 'NOPAT', 'D&A', 'CapEx', 'ΔNWC', 'UFCF', 'Discount Factor', 'PV UFCF', 'EBITDA']];
  const projectionSheet = XLSX.utils.aoa_to_sheet(projectionRows);
  projectionSheet['!cols'] = [{ wch: 9 }, { wch: 9 }, { wch: 18 }, { wch: 13 }, { wch: 17 }, { wch: 17 }, { wch: 16 }, { wch: 17 }, { wch: 15 }, { wch: 15 }, { wch: 15 }, { wch: 17 }, { wch: 16 }, { wch: 17 }, { wch: 17 }];
  for (let year = 1; year <= 10; year++) {
    const row = year + 1;
    const prev = year === 1 ? "'Assumptions'!$B$9" : `C${row - 1}`;
    const growth = `IF(A${row}<=5,'Assumptions'!$B$10,'Assumptions'!$B$10+('Assumptions'!$B$19-'Assumptions'!$B$10)*(A${row}-5)/5)`;
    const margin = `IF(A${row}<=5,'Assumptions'!$B$11,'Assumptions'!$B$11+('Assumptions'!$B$12-'Assumptions'!$B$11)*(A${row}-5)/5)`;
    const cached = baseProjections[year - 1];
    const values = [
      { v: year, t: 'n' as const },
      { v: year <= 5 ? 1 : 2, t: 'n' as const },
      formulaCell(`=${prev}*(1+(${growth})/100)`, moneyFormat, cached?.revenue),
      formulaCell(`=${growth}`, '0.00', cached?.growth),
      formulaCell(`=${margin}`, '0.00', cached?.ebitMargin),
      formulaCell(`=C${row}*E${row}/100`, moneyFormat, cached?.ebit),
      formulaCell(`=F${row}*'Assumptions'!$B$13/100`, moneyFormat, cached?.taxes),
      formulaCell(`=F${row}-G${row}`, moneyFormat, cached?.nopat),
      formulaCell(`=C${row}*'Assumptions'!$B$14/100`, moneyFormat, cached?.da),
      formulaCell(`=C${row}*'Assumptions'!$B$15/100`, moneyFormat, cached?.capex),
      formulaCell(`=(C${row}-${prev})*'Assumptions'!$B$16/100`, moneyFormat, cached?.deltaNwc),
      formulaCell(`=H${row}+I${row}-J${row}-K${row}`, moneyFormat, cached?.ufcf),
      formulaCell(`=1/(1+'Assumptions'!$B$17/100)^(A${row}-0.5)`, '0.0000', cached?.discountFactor),
      formulaCell(`=L${row}*M${row}`, moneyFormat, cached?.pvFcf),
      formulaCell(`=F${row}+I${row}`, moneyFormat, cached?.ebitda)
    ];
    values.forEach((cell, index) => {
      projectionSheet[XLSX.utils.encode_cell({ r: row - 1, c: index })] = cell;
    });
  }
  projectionSheet['!ref'] = 'A1:O11';
  XLSX.utils.book_append_sheet(wb, projectionSheet, 'Projections');

  const cachedPvExplicit = resolvedResult?.pvExplicitFcf ?? baseProjections.reduce((sum, r) => sum + r.pvFcf, 0);
  const year10Rev = baseProjections[9]?.revenue ?? a.revenue;
  const cachedNopat11 = resolvedResult?.terminalNopat ?? (year10Rev * (1 + a.terminalGrowth / 100) * (a.longRunEbitMargin / 100) * (1 - a.taxRate / 100));

  const ronicGuardExpr = "AND('Assumptions'!$B$22=1,ISNUMBER('Assumptions'!$B$21),'Assumptions'!$B$21>0)";
  const bridgeRows: unknown[][] = [
    ['EV-TO-EQUITY BRIDGE', 'Value'],
    ['PV of explicit UFCF', formulaCell('=SUM(Projections!N2:N11)', moneyFormat, cachedPvExplicit)],
    ['NOPAT Year 11', formulaCell("=Projections!C11*(1+'Assumptions'!$B$19/100)*'Assumptions'!$B$12/100*(1-'Assumptions'!$B$13/100)", moneyFormat, cachedNopat11)],
    ['RONIC used (%)', formulaCell(`=IF(${ronicGuardExpr},'Assumptions'!$B$21,'Assumptions'!$B$17)`, '0.00', ronicUsedCached)],
    ['Terminal value Year 10', formulaCell(`=IF(OR('Assumptions'!$B$17<='Assumptions'!$B$19+0.5,AND('Assumptions'!$B$18="Value Driver",OR(B4<=0,B4<='Assumptions'!$B$19))),NA(),IF('Assumptions'!$B$18="Value Driver",B3*(1-'Assumptions'!$B$19/B4)/('Assumptions'!$B$17/100-'Assumptions'!$B$19/100),Projections!O11*'Assumptions'!$B$20))`, moneyFormat, resolvedResult?.terminalValue, true)],
    ['PV terminal value', formulaCell("=B5/(1+'Assumptions'!$B$17/100)^10", moneyFormat, resolvedResult?.pvTerminalValue, true)],
    ['Enterprise value', formulaCell('=SUM(B2,B6)', moneyFormat, resolvedResult?.enterpriseValue, true)],
    ['+ Cash', formulaCell("='Assumptions'!$B$23", moneyFormat, a.cash)],
    ['- Debt', formulaCell("=-'Assumptions'!$B$24", moneyFormat, -a.debt)],
    ['Implied equity value', formulaCell('=SUM(B7:B9)', moneyFormat, resolvedResult?.equityValue, true)],
    ['Diluted shares (millions)', formulaCell("='Assumptions'!$B$25", priceFormat, a.shares)],
    ['Implied share price', formulaCell('=IF(OR(B11="",B11<=0),NA(),B10/B11)', priceFormat, resolvedResult?.impliedPrice, true)],
    ['Market-implied Stage-1 CAGR (%) · SNAPSHOT', resolvedResult?.impliedMarketCAGR ?? 'N/A'],
    ['CAGR spread vs. active case (pp) · SNAPSHOT', resolvedResult?.cagrSpread ?? 'N/A'],
    ['P(Undervalued) · Monte Carlo · SNAPSHOT', monteCarlo?.probUndervalued ?? 'N/A'],
    ['TV / EV (%)', formulaCell('=IF(B7>0,B6/B7*100,NA())', '0.0', resolvedResult?.terminalValuePercent, true)]
  ];
  const bridgeSheet = XLSX.utils.aoa_to_sheet(bridgeRows);
  bridgeSheet['!cols'] = [{ wch: 39 }, { wch: 27 }];
  XLSX.utils.book_append_sheet(wb, bridgeSheet, 'EV Bridge');

  const waccAxis = sensitivityAxis(
    a.wacc,
    1,
    Math.min(5, Math.max(1, Math.floor(a.wacc) - 2)),
    Math.max(20, Math.ceil(a.wacc) + 2)
  );
  const isExitMethod = a.terminalMethod === 'Exit Multiple';
  const colAxis = isExitMethod
    ? sensitivityAxis(a.exitMultiple, 2, Math.min(4, Math.max(1, Math.floor(a.exitMultiple) - 4)), Math.max(35, Math.ceil(a.exitMultiple) + 4))
    : sensitivityAxis(a.terminalGrowth, 0.5, Math.min(0.5, Number((a.terminalGrowth - 1).toFixed(2))), Math.max(5, Number((a.terminalGrowth + 1).toFixed(2))));

  const sensHeader = isExitMethod ? 'WACC / Exit EV/EBITDA (x)' : 'WACC / Terminal Growth (%)';
  const sensitivityRows: unknown[][] = [
    [sensHeader, ...colAxis],
    ...waccAxis.map(wacc => [wacc, null, null, null, null, null])
  ];
  const sensitivitySheet = XLSX.utils.aoa_to_sheet(sensitivityRows);
  sensitivitySheet['!cols'] = [{ wch: 30 }, ...Array.from({ length: 5 }, () => ({ wch: 16 }))];

  const detailRows: unknown[][] = [['Case', 'Year', 'Revenue', 'Growth (%)', 'EBIT Margin (%)', 'EBIT', 'Taxes', 'NOPAT', 'D&A', 'CapEx', 'ΔNWC', 'UFCF', 'Discount Factor', 'PV UFCF', 'EBITDA']];
  const detailSheet = XLSX.utils.aoa_to_sheet(detailRows);
  detailSheet['!cols'] = [{ wch: 10 }, { wch: 9 }, ...Array.from({ length: 13 }, () => ({ wch: 17 }))];

  const cachedMatrix = isExitMethod
    ? calculateExitSensitivity(a, waccAxis, colAxis)
    : calculateSensitivity(a, waccAxis, colAxis);

  for (let ri = 0; ri < 5; ri++) {
    for (let ci = 0; ci < 5; ci++) {
      const scenarioIndex = ri * 5 + ci;
      const start = scenarioIndex * 10 + 2;
      const end = start + 9;
      const sensRow = ri + 2;
      const sensCol = XLSX.utils.encode_col(ci + 1);
      const waccVal = waccAxis[ri]!;
      const colVal = colAxis[ci]!;
      const waccRef = `'Sensitivity'!$A$${sensRow}`;
      const colRef = `'Sensitivity'!${sensCol}$1`;
      const growthTermRef = isExitMethod ? "'Assumptions'!$B$19" : colRef;
      const terminalGForCache = isExitMethod ? a.terminalGrowth : colVal;
      const cellResult = isExitMethod
        ? calculateDcfCore({ ...a, terminalMethod: 'Exit Multiple', exitMultiple: colVal }, { wacc: waccVal })
        : calculateDcfCore({ ...a, terminalMethod: 'Value Driver' }, { wacc: waccVal, terminalGrowth: colVal });
      const cellProjections = cellResult?.projections ?? computeProjectionCache(a, waccVal, terminalGForCache);

      for (let year = 1; year <= 10; year++) {
        const row = start + year - 1;
        const prev = year === 1 ? "'Assumptions'!$B$9" : `C${row - 1}`;
        const growth = `IF(B${row}<=5,'Assumptions'!$B$10,'Assumptions'!$B$10+(${growthTermRef}-'Assumptions'!$B$10)*(B${row}-5)/5)`;
        const margin = `IF(B${row}<=5,'Assumptions'!$B$11,'Assumptions'!$B$11+('Assumptions'!$B$12-'Assumptions'!$B$11)*(B${row}-5)/5)`;
        const cached = cellProjections[year - 1];
        const cells = [
          { v: scenarioIndex + 1, t: 'n' as const },
          { v: year, t: 'n' as const },
          formulaCell(`=${prev}*(1+(${growth})/100)`, moneyFormat, cached?.revenue),
          formulaCell(`=${growth}`, '0.00', cached?.growth),
          formulaCell(`=${margin}`, '0.00', cached?.ebitMargin),
          formulaCell(`=C${row}*E${row}/100`, moneyFormat, cached?.ebit),
          formulaCell(`=F${row}*'Assumptions'!$B$13/100`, moneyFormat, cached?.taxes),
          formulaCell(`=F${row}-G${row}`, moneyFormat, cached?.nopat),
          formulaCell(`=C${row}*'Assumptions'!$B$14/100`, moneyFormat, cached?.da),
          formulaCell(`=C${row}*'Assumptions'!$B$15/100`, moneyFormat, cached?.capex),
          formulaCell(`=(C${row}-${prev})*'Assumptions'!$B$16/100`, moneyFormat, cached?.deltaNwc),
          formulaCell(`=H${row}+I${row}-J${row}-K${row}`, moneyFormat, cached?.ufcf),
          formulaCell(`=1/(1+${waccRef}/100)^(B${row}-0.5)`, '0.0000', cached?.discountFactor),
          formulaCell(`=L${row}*M${row}`, moneyFormat, cached?.pvFcf),
          formulaCell(`=F${row}+I${row}`, moneyFormat, cached?.ebitda)
        ];
        cells.forEach((cell, index) => {
          detailSheet[XLSX.utils.encode_cell({ r: row - 1, c: index })] = cell;
        });
      }

      const endRev = `'Sensitivity Detail'!$C$${end}`;
      const endEbitda = `'Sensitivity Detail'!$O$${end}`;
      const endPV = `'Sensitivity Detail'!$N$${start}:$N$${end}`;
      let priceFormula: string;
      if (isExitMethod) {
        priceFormula = `=IF(OR('Assumptions'!$B$25="",'Assumptions'!$B$25<=0,${waccRef}<='Assumptions'!$B$19+0.5,${colRef}<=0),NA(),(SUM(${endPV})+(${endEbitda}*${colRef})/(1+${waccRef}/100)^10+'Assumptions'!$B$23-'Assumptions'!$B$24)/'Assumptions'!$B$25)`;
      } else {
        const ronicExpr = `IF(${ronicGuardExpr},'Assumptions'!$B$21,${waccRef})`;
        const terminalExpr = `(${endRev}*(1+${colRef}/100)*'Assumptions'!$B$12/100*(1-'Assumptions'!$B$13/100))*(1-${colRef}/100/${ronicExpr})/(${waccRef}/100-${colRef}/100)`;
        priceFormula = `=IF(OR('Assumptions'!$B$25="",'Assumptions'!$B$25<=0,${waccRef}<=${colRef}+0.5,AND(${ronicGuardExpr},'Assumptions'!$B$21<=${colRef})),NA(),(SUM(${endPV})+(${terminalExpr})/(1+${waccRef}/100)^10+'Assumptions'!$B$23-'Assumptions'!$B$24)/'Assumptions'!$B$25)`;
      }
      const address = `${sensCol}${sensRow}`;
      const cachedPrice = cachedMatrix[ri]?.[ci]?.price ?? null;
      sensitivitySheet[address] = formulaCell(priceFormula, priceFormat, cachedPrice, true);
    }
  }
  sensitivitySheet['!ref'] = 'A1:F6';
  detailSheet['!ref'] = `A1:O${5 * 5 * 10 + 1}`;
  XLSX.utils.book_append_sheet(wb, sensitivitySheet, 'Sensitivity');
  XLSX.utils.book_append_sheet(wb, detailSheet, 'Sensitivity Detail');

  if (monteCarlo) {
    const distributionRows: unknown[][] = [
      ['SEEDED MONTE CARLO SUMMARY', 'Value'],
      ['Trials', monteCarlo.trials],
      ['Seed', monteCarlo.seed],
      ['P10', monteCarlo.p10],
      ['P25', monteCarlo.p25],
      ['P50', monteCarlo.p50],
      ['P75', monteCarlo.p75],
      ['P90', monteCarlo.p90],
      ['Mean', monteCarlo.mean],
      ['Probability undervalued (%)', monteCarlo.probUndervalued],
      [],
      ['Bin low', 'Bin high', 'Midpoint', 'Count', 'Density'],
      ...monteCarlo.histogram.map(bin => [bin.lower, bin.upper, bin.midpoint, bin.count, bin.density])
    ];
    const distributionSheet = XLSX.utils.aoa_to_sheet(distributionRows);
    distributionSheet['!cols'] = [{ wch: 30 }, { wch: 22 }, { wch: 22 }, { wch: 14 }, { wch: 14 }];
    XLSX.utils.book_append_sheet(wb, distributionSheet, 'Monte Carlo');
  }

  if (scenarios) {
    const keys: ScenarioKey[] = ['bear', 'base', 'bull'];
    const caseRes = keys.map(key => calculateDcf(scenarios[key]));
    const caseMc = keys.map(key => calculateMonteCarlo(scenarios[key]));
    const caseWacc = keys.map(key => calculateWacc(scenarios[key]));
    const summaryRows: unknown[][] = [
      ['VALU.SH · SCENARIO SUMMARY', company.name, company.ticker, company.currency],
      [],
      ['Valuation Metric', 'Bear', 'Base', 'Bull'],
      ['Stage-1 Revenue CAGR (%)', ...keys.map(k => scenarios[k].revenueGrowth)],
      ['Target EBIT Margin (%)', ...keys.map(k => scenarios[k].ebitMargin)],
      ['Long-Run EBIT Margin (%)', ...keys.map(k => scenarios[k].longRunEbitMargin)],
      ['WACC (%)', ...keys.map(k => scenarios[k].wacc)],
      ['CAPM WACC (%)', ...caseWacc.map(w => Number(w.wacc.toFixed(2)))],
      ['Hamada Levered Beta', ...caseWacc.map(w => Number(w.leveredBeta.toFixed(3)))],
      ['Terminal Method', ...keys.map(k => scenarios[k].terminalMethod)],
      ['Terminal Growth (%)', ...keys.map(k => scenarios[k].terminalGrowth)],
      ['Exit EV / EBITDA (x)', ...keys.map(k => scenarios[k].exitMultiple)],
      [`Enterprise Value (${company.currency} mm)`, ...caseRes.map(r => r ? r.enterpriseValue : 'N/A')],
      [`Equity Value (${company.currency} mm)`, ...caseRes.map(r => r ? r.equityValue : 'N/A')],
      [`Implied Share Price (${company.currency})`, ...caseRes.map(r => r?.impliedPrice ?? 'N/A')],
      ['Upside / Downside (%)', ...caseRes.map(r => r?.upside ?? 'N/A')],
      ['TV / EV (%)', ...caseRes.map(r => r?.terminalValuePercent ?? 'N/A')],
      ['Market-Implied CAGR (%)', ...caseRes.map(r => r?.impliedMarketCAGR ?? 'N/A')],
      ['CAGR Spread vs. Case (pp)', ...caseRes.map(r => r?.cagrSpread ?? 'N/A')],
      ['P(Undervalued) (%)', ...caseMc.map(mc => mc?.probUndervalued ?? 'N/A')],
      ['Monte Carlo P10', ...caseMc.map(mc => mc?.p10 ?? 'N/A')],
      ['Monte Carlo P50', ...caseMc.map(mc => mc?.p50 ?? 'N/A')],
      ['Monte Carlo P90', ...caseMc.map(mc => mc?.p90 ?? 'N/A')]
    ];
    const summarySheet = XLSX.utils.aoa_to_sheet(summaryRows);
    summarySheet['!cols'] = [{ wch: 36 }, { wch: 18 }, { wch: 18 }, { wch: 18 }];
    XLSX.utils.book_append_sheet(wb, summarySheet, 'Scenario Summary');
  }

  const workbookRecord = wb as unknown as {
    Workbook?: { Sheets?: Array<{ name: string; Hidden: number }>; CalcPr?: Record<string, unknown> };
  };
  workbookRecord.Workbook = {
    ...(workbookRecord.Workbook ?? {}),
    Sheets: wb.SheetNames.map((name: string) => ({ name, Hidden: name === 'Sensitivity Detail' ? 1 : 0 })),
    CalcPr: { calcMode: 'auto', fullCalcOnLoad: true, forceFullCalc: true }
  };
  return wb;
}

export async function exportWorkbook(input: WorkbookInput) {
  const XLSX = await import('xlsx');
  const wb = await buildWorkbook(input);
  const safeTicker = safeFilenamePart(input.company.ticker);
  XLSX.writeFile(wb, `${safeTicker}_${input.scenario.toUpperCase()}_DCF.xlsx`);
  return input.result;
}
