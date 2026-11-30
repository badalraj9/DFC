/** Pure, deterministic DCF engine. Monetary values are local-currency millions;
 * rate inputs are percentage points and are converted to decimals at calculation boundaries. */
export type ScenarioKey = 'bear' | 'base' | 'bull';
export type TerminalMethod = 'Value Driver' | 'Exit Multiple';

export interface DCFInputs {
  revenue: number;
  revenueGrowth: number;
  ebitMargin: number;
  longRunEbitMargin: number;
  taxRate: number;
  daPercent: number;
  capexPercent: number;
  nwcPercent: number;
  wacc: number;
  terminalGrowth: number;
  terminalMethod: TerminalMethod;
  exitMultiple: number;
  ronic: number | null;
  useRonicOverride: boolean;
  cash: number;
  debt: number;
  shares: number | null;
  currentMarketPrice: number;
  riskFreeRate: number;
  betaUnlevered: number;
  equityRiskPremium: number;
  costOfDebt: number;
  debtWeight: number;
  growthVolatility: number;
  marginVolatility: number;
  waccVolatility: number;
}

export interface Projection {
  year: number;
  stage: 1 | 2;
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
  ebitda: number;
  discountFactor: number;
  pvFcf: number;
}

export interface DCFResult {
  projections: Projection[];
  terminalValue: number;
  pvTerminalValue: number;
  pvExplicitFcf: number;
  enterpriseValue: number;
  equityValue: number;
  impliedPrice: number | null;
  upside: number | null;
  terminalValuePercent: number | null;
  impliedPerpetuityGrowth: number | null;
  impliedMarketCAGR: number | null;
  cagrSpread: number | null;
  terminalNopat: number;
  ronicUsed: number;
}

export interface MonteCarloBin { lower: number; upper: number; midpoint: number; count: number; density: number }
export interface MonteCarloResult {
  trials: number;
  p10: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
  mean: number;
  probUndervalued: number;
  histogram: MonteCarloBin[];
  seed: number;
}
export type SensitivityCell = { wacc: number; terminalGrowth: number; price: number | null };
export type ExitSensitivityCell = { wacc: number; exitMultiple: number; price: number | null };

export function isDCFInputs(value: unknown): value is DCFInputs {
  if (typeof value !== 'object' || value === null) return false;
  const input = value as Partial<DCFInputs>;
  const numericKeys: (keyof DCFInputs)[] = ['revenue','revenueGrowth','ebitMargin','longRunEbitMargin','taxRate','daPercent','capexPercent','nwcPercent','wacc','terminalGrowth','exitMultiple','cash','debt','currentMarketPrice','riskFreeRate','betaUnlevered','equityRiskPremium','costOfDebt','debtWeight','growthVolatility','marginVolatility','waccVolatility'];
  return numericKeys.every(key => typeof input[key] === 'number' && Number.isFinite(input[key]))
    && input.revenue! >= 0 && input.revenueGrowth! > -100
    && input.ebitMargin! >= 0 && input.ebitMargin! <= 100 && input.longRunEbitMargin! >= 0 && input.longRunEbitMargin! <= 100
    && input.taxRate! >= 0 && input.taxRate! <= 100 && input.daPercent! >= 0 && input.capexPercent! >= 0
    && input.wacc! > -100 && input.terminalGrowth! > -100 && input.exitMultiple! > 0 && input.currentMarketPrice! >= 0
    && input.cash! >= 0 && input.debt! >= 0 && input.riskFreeRate! >= 0 && input.betaUnlevered! >= 0 && input.equityRiskPremium! >= 0 && input.costOfDebt! >= 0
    && input.debtWeight! >= 0 && input.debtWeight! < 100
    && input.growthVolatility! >= 0 && input.marginVolatility! >= 0 && input.waccVolatility! >= 0
    && (input.shares === null || (typeof input.shares === 'number' && Number.isFinite(input.shares)))
    && (input.ronic === null || (typeof input.ronic === 'number' && Number.isFinite(input.ronic) && input.ronic > 0))
    && typeof input.useRonicOverride === 'boolean'
    && (input.terminalMethod === 'Value Driver' || input.terminalMethod === 'Exit Multiple');
}

export function serializeDCFInputs(inputs: DCFInputs) { return JSON.stringify(inputs, null, 2); }
export function parseDCFInputs(json: string): DCFInputs {
  const value: unknown = JSON.parse(json);
  if (!isDCFInputs(value)) throw new TypeError('Invalid DCFInputs JSON schema.');
  return value;
}

export const MONTE_CARLO_TRIALS = 10_000;
export const MONTE_CARLO_BINS = 24;
export const RATE_GUARD_BUFFER = 0.005; // decimal rate: 50 bps

export function calculateWacc(a: Pick<DCFInputs, 'riskFreeRate' | 'betaUnlevered' | 'equityRiskPremium' | 'costOfDebt' | 'taxRate' | 'debtWeight'>) {
  const debtWeight = clamp(a.debtWeight / 100, 0, 0.999);
  const equityWeight = 1 - debtWeight;
  const debtToEquity = debtWeight / equityWeight;
  const leveredBeta = a.betaUnlevered * (1 + (1 - a.taxRate / 100) * debtToEquity);
  const costOfEquity = a.riskFreeRate + leveredBeta * a.equityRiskPremium;
  const wacc = equityWeight * costOfEquity + debtWeight * a.costOfDebt * (1 - a.taxRate / 100);
  return { unleveredBeta: a.betaUnlevered, leveredBeta, debtToEquity, costOfEquity, wacc };
}

function clamp(value: number, min: number, max: number) { return Math.max(min, Math.min(max, value)); }
function validCapitalRates(wacc: number, growth: number) {
  return Number.isFinite(wacc) && Number.isFinite(growth) && (wacc - growth) / 100 > RATE_GUARD_BUFFER;
}

function projectionGrowth(inputs: DCFInputs, year: number, stage1Growth: number) {
  if (year <= 5) return stage1Growth;
  const fade = (year - 5) / 5;
  return stage1Growth + (inputs.terminalGrowth - stage1Growth) * fade;
}
function projectionMargin(inputs: DCFInputs, year: number) {
  if (year <= 5) return inputs.ebitMargin;
  const fade = (year - 5) / 5;
  return inputs.ebitMargin + (inputs.longRunEbitMargin - inputs.ebitMargin) * fade;
}
function chosenRonic(inputs: DCFInputs, wacc: number) {
  return inputs.useRonicOverride && inputs.ronic !== null && Number.isFinite(inputs.ronic) && inputs.ronic > 0
    ? inputs.ronic
    : wacc;
}

function valueAtGrowth(inputs: DCFInputs, growth: number, wacc: number): number | null {
  if (!validCapitalRates(wacc, inputs.terminalGrowth)) return null;
  const ronic = chosenRonic(inputs, wacc);
  if (inputs.terminalMethod === 'Value Driver' && ronic / 100 <= inputs.terminalGrowth / 100) return null;
  let revenue = inputs.revenue;
  let pvExplicit = 0;
  let year10Ebitda = 0;
  for (let year = 1; year <= 10; year++) {
    const g = projectionGrowth(inputs, year, growth) / 100;
    const priorRevenue = revenue;
    revenue *= 1 + g;
    const margin = projectionMargin(inputs, year) / 100;
    const ebit = revenue * margin;
    const nopat = ebit * (1 - inputs.taxRate / 100);
    const da = revenue * inputs.daPercent / 100;
    const capex = revenue * inputs.capexPercent / 100;
    const deltaNwc = (revenue - priorRevenue) * inputs.nwcPercent / 100;
    const ufcf = nopat + da - capex - deltaNwc;
    pvExplicit += ufcf / Math.pow(1 + wacc / 100, year - 0.5);
    year10Ebitda = ebit + da;
  }
  const revenue11 = revenue * (1 + inputs.terminalGrowth / 100);
  const terminalNopat = revenue11 * inputs.longRunEbitMargin / 100 * (1 - inputs.taxRate / 100);
  const terminalValue = inputs.terminalMethod === 'Value Driver'
    ? terminalNopat * (1 - (inputs.terminalGrowth / 100) / (ronic / 100)) / ((wacc - inputs.terminalGrowth) / 100)
    : year10Ebitda * inputs.exitMultiple;
  const enterpriseValue = pvExplicit + terminalValue / Math.pow(1 + wacc / 100, 10);
  const equityValue = enterpriseValue + inputs.cash - inputs.debt;
  return inputs.shares !== null && Number.isFinite(inputs.shares) && inputs.shares > 0
    ? equityValue / inputs.shares
    : null;
}

function solveMarketGrowth(inputs: DCFInputs): { impliedMarketCAGR: number | null; cagrSpread: number | null } {
  if (!(inputs.currentMarketPrice > 0) || !(inputs.shares !== null && inputs.shares > 0)) return { impliedMarketCAGR: null, cagrSpread: null };
  const lowBound = -90;
  const highBound = 150;
  const f = (growth: number) => {
    const price = valueAtGrowth(inputs, growth, inputs.wacc);
    return price === null || !Number.isFinite(price) ? null : price - inputs.currentMarketPrice;
  };
  let low = lowBound, high = highBound;
  let fLow = f(low), fHigh = f(high);
  if (fLow === null || fHigh === null || fLow === 0) return { impliedMarketCAGR: fLow === 0 ? low : null, cagrSpread: fLow === 0 ? low - inputs.revenueGrowth : null };
  if (fHigh === 0) return { impliedMarketCAGR: high, cagrSpread: high - inputs.revenueGrowth };
  if (Math.sign(fLow) === Math.sign(fHigh)) return { impliedMarketCAGR: null, cagrSpread: null };

  let x = clamp(inputs.revenueGrowth, low, high);
  for (let iteration = 0; iteration < 24; iteration++) {
    const fx = f(x);
    if (fx === null) return { impliedMarketCAGR: null, cagrSpread: null };
    if (Math.abs(fx) <= 1e-5) return { impliedMarketCAGR: x, cagrSpread: x - inputs.revenueGrowth };
    if (Math.sign(fx) === Math.sign(fLow)) { low = x; fLow = fx; } else { high = x; fHigh = fx; }
    const h = 1e-4;
    const fPlus = f(Math.min(highBound, x + h));
    const fMinus = f(Math.max(lowBound, x - h));
    const derivative = fPlus !== null && fMinus !== null ? (fPlus - fMinus) / (2 * h) : 0;
    const newton = derivative !== 0 ? x - fx / derivative : Number.NaN;
    x = Number.isFinite(newton) && newton > low && newton < high ? newton : (low + high) / 2;
    if (Math.abs(high - low) <= 1e-5) break;
  }
  const candidates = [low, high, x];
  let best: { growth: number; error: number } | null = null;
  for (const growth of candidates) { const error = f(growth); if (error !== null && (best === null || Math.abs(error) < best.error)) best = { growth, error: Math.abs(error) }; }
  if (!best || best.error > 1e-5) return { impliedMarketCAGR: null, cagrSpread: null };
  return { impliedMarketCAGR: best.growth, cagrSpread: best.growth - inputs.revenueGrowth };
}

export function calculateDcfCore(inputs: DCFInputs, overrides: { wacc?: number; revenueGrowth?: number; terminalGrowth?: number } = {}) {
  if (!isDCFInputs(inputs)) return null;
  const wacc = overrides.wacc ?? inputs.wacc;
  const terminalGrowth = overrides.terminalGrowth ?? inputs.terminalGrowth;
  const model = terminalGrowth === inputs.terminalGrowth ? inputs : { ...inputs, terminalGrowth };
  if (!validCapitalRates(wacc, terminalGrowth)) return null;
  const ronic = chosenRonic(model, wacc);
  if (model.terminalMethod === 'Value Driver' && (!Number.isFinite(ronic) || ronic / 100 <= terminalGrowth / 100)) return null;
  let priorRevenue = model.revenue;
  const projections: Projection[] = [];
  for (let year = 1; year <= 10; year++) {
    const growth = projectionGrowth(model, year, overrides.revenueGrowth ?? model.revenueGrowth);
    const revenue = priorRevenue * (1 + growth / 100);
    const ebitMargin = projectionMargin(model, year);
    const ebit = revenue * ebitMargin / 100;
    const taxes = ebit * model.taxRate / 100;
    const nopat = ebit - taxes;
    const da = revenue * model.daPercent / 100;
    const capex = revenue * model.capexPercent / 100;
    const deltaNwc = (revenue - priorRevenue) * model.nwcPercent / 100;
    const ufcf = nopat + da - capex - deltaNwc;
    const discountFactor = 1 / Math.pow(1 + wacc / 100, year - 0.5);
    if (![revenue,growth,ebitMargin,ebit,taxes,nopat,da,capex,deltaNwc,ufcf,discountFactor].every(Number.isFinite)) return null;
    projections.push({ year, stage: year <= 5 ? 1 : 2, revenue, growth, ebitMargin, ebit, taxes, nopat, da, capex, deltaNwc, ufcf, ebitda: ebit + da, discountFactor, pvFcf: ufcf * discountFactor });
    priorRevenue = revenue;
  }
  const year10 = projections[9];
  if (!year10) return null;
  const revenue11 = year10.revenue * (1 + terminalGrowth / 100);
  const terminalNopat = revenue11 * model.longRunEbitMargin / 100 * (1 - model.taxRate / 100);
  const terminalValue = model.terminalMethod === 'Value Driver'
    ? terminalNopat * (1 - (terminalGrowth / 100) / (ronic / 100)) / ((wacc - terminalGrowth) / 100)
    : year10.ebitda * model.exitMultiple;
  const pvTerminalValue = terminalValue / Math.pow(1 + wacc / 100, 10);
  const pvExplicitFcf = projections.reduce((sum, row) => sum + row.pvFcf, 0);
  const enterpriseValue = pvExplicitFcf + pvTerminalValue;
  const equityValue = enterpriseValue + model.cash - model.debt;
  if (![terminalNopat,terminalValue,pvTerminalValue,pvExplicitFcf,enterpriseValue,equityValue].every(Number.isFinite)) return null;
  const sharesValid = model.shares !== null && Number.isFinite(model.shares) && model.shares > 0;
  const impliedPrice = sharesValid ? equityValue / model.shares! : null;
  const upside = impliedPrice !== null && model.currentMarketPrice > 0 ? (impliedPrice / model.currentMarketPrice - 1) * 100 : null;
  const terminalValuePercent = enterpriseValue > 0 ? pvTerminalValue / enterpriseValue * 100 : null;
  const impliedPerpetuityGrowth = model.terminalMethod === 'Exit Multiple' && terminalValue > 0
    ? ((terminalValue * (wacc / 100) - year10.ufcf) / (terminalValue + year10.ufcf)) * 100
    : null;
  return { projections, terminalValue, pvTerminalValue, pvExplicitFcf, enterpriseValue, equityValue, impliedPrice, upside, terminalValuePercent, impliedPerpetuityGrowth, terminalNopat, ronicUsed: ronic };
}

export function solveReverseDcf(inputs: DCFInputs) { return solveMarketGrowth(inputs); }

export function calculateDcf(inputs: DCFInputs, overrides: { wacc?: number; revenueGrowth?: number; terminalGrowth?: number } = {}): DCFResult | null {
  const model: DCFInputs = {
    ...inputs,
    ...(overrides.wacc !== undefined ? { wacc: overrides.wacc } : {}),
    ...(overrides.revenueGrowth !== undefined ? { revenueGrowth: overrides.revenueGrowth } : {}),
    ...(overrides.terminalGrowth !== undefined ? { terminalGrowth: overrides.terminalGrowth } : {})
  };
  const core = calculateDcfCore(model);
  if (!core) return null;
  const reverse = solveMarketGrowth(model);
  return { ...core, ...reverse };
}

function hashInputs(inputs: DCFInputs) {
  const text = JSON.stringify(inputs);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 16777619); }
  return hash >>> 0 || 0x9e3779b9;
}
function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => { state += 0x6D2B79F5; let t = state; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
function percentile(sorted: number[], p: number) {
  const index = (sorted.length - 1) * p, lower = Math.floor(index), fraction = index - lower;
  const lowVal = sorted[lower] ?? 0;
  const highVal = sorted[Math.min(lower + 1, sorted.length - 1)] ?? lowVal;
  return lowVal + (highVal - lowVal) * fraction;
}

/** 10,000 seeded trials; correlation matrix uses rho(growth,margin)=+.35,
 * rho(growth,WACC)=-.25, rho(margin,WACC)=-.20. */
export function calculateMonteCarlo(inputs: DCFInputs, trials = MONTE_CARLO_TRIALS, seed = hashInputs(inputs)): MonteCarloResult | null {
  if (!isDCFInputs(inputs) || !validCapitalRates(inputs.wacc, inputs.terminalGrowth)) return null;
  if (inputs.terminalMethod === 'Value Driver' && chosenRonic(inputs, inputs.wacc) / 100 <= inputs.terminalGrowth / 100) return null;
  if (!(inputs.shares !== null && Number.isFinite(inputs.shares) && inputs.shares > 0) || !(inputs.currentMarketPrice > 0)) return null;
  const random = mulberry32(seed >>> 0);
  let spareNormal: number | null = null;
  const normal = () => {
    if (spareNormal !== null) { const value = spareNormal; spareNormal = null; return value; }
    const u1 = Math.max(Number.MIN_VALUE, random()), u2 = random();
    const radius = Math.sqrt(-2 * Math.log(u1)), angle = 2 * Math.PI * u2;
    spareNormal = radius * Math.sin(angle);
    return radius * Math.cos(angle);
  };
  const prices: number[] = [];
  const count = Math.max(1, Math.floor(trials));
  for (let i = 0; i < count; i++) {
    const z1 = normal(), z2 = normal(), z3 = normal();
    const growthZ = z1;
    const marginZ = .35 * z1 + Math.sqrt(1 - .35 ** 2) * z2;
    const l31 = -.25, l32 = (-.20 - l31 * .35) / Math.sqrt(1 - .35 ** 2);
    const waccZ = l31 * z1 + l32 * z2 + Math.sqrt(1 - l31 ** 2 - l32 ** 2) * z3;
    const growth = clamp(inputs.revenueGrowth + growthZ * inputs.growthVolatility, -80, 120);
    const margin = clamp(inputs.ebitMargin + marginZ * inputs.marginVolatility, 0, 85);
    const wacc = Math.max(clamp(inputs.wacc + waccZ * inputs.waccVolatility, 2, 40), inputs.terminalGrowth + 0.5001);
    const sampled: DCFInputs = { ...inputs, revenueGrowth: growth, ebitMargin: margin, wacc };
    const price = valueAtGrowth(sampled, growth, wacc);
    if (price !== null && Number.isFinite(price)) prices.push(price);
  }
  if (prices.length < count * .95) return null;
  prices.sort((a, b) => a - b);
  const mean = prices.reduce((sum, price) => sum + price, 0) / prices.length;
  const p10 = percentile(prices, .10), p25 = percentile(prices, .25), p50 = percentile(prices, .50), p75 = percentile(prices, .75), p90 = percentile(prices, .90);
  const rangeLow = percentile(prices, .01), rangeHigh = percentile(prices, .99);
  const width = Math.max((rangeHigh - rangeLow) / MONTE_CARLO_BINS, 1e-9);
  const histogram = Array.from({ length: MONTE_CARLO_BINS }, (_, index) => ({ lower: rangeLow + index * width, upper: rangeLow + (index + 1) * width, midpoint: rangeLow + (index + .5) * width, count: 0, density: 0 }));
  for (const price of prices) {
    const index = clamp(Math.floor((price - rangeLow) / width), 0, MONTE_CARLO_BINS - 1);
    const bin = histogram[index];
    if (bin) bin.count++;
  }
  for (const bin of histogram) bin.density = bin.count / prices.length;
  const aboveMarket = prices.reduce((sum, price) => sum + (price > inputs.currentMarketPrice ? 1 : 0), 0);
  return { trials: prices.length, p10, p25, p50, p75, p90, mean, probUndervalued: aboveMarket / prices.length * 100, histogram, seed: seed >>> 0 };
}

export function sensitivityAxis(center: number, step: number, min: number, max: number) {
  const start = Math.min(max - step * 4, Math.max(min, center - step * 2));
  return Array.from({ length: 5 }, (_, index) => Number((start + index * step).toFixed(4)));
}

export function calculateSensitivity(inputs: DCFInputs, waccValues: number[], growthValues: number[]): SensitivityCell[][] {
  const model: DCFInputs = { ...inputs, terminalMethod: 'Value Driver' };
  return waccValues.map(wacc => growthValues.map(terminalGrowth => {
    const result = calculateDcfCore(model, { wacc, terminalGrowth });
    return { wacc, terminalGrowth, price: result?.impliedPrice ?? null };
  }));
}

export function calculateExitSensitivity(inputs: DCFInputs, waccValues: number[], multipleValues: number[]): ExitSensitivityCell[][] {
  return waccValues.map(wacc => multipleValues.map(exitMultiple => {
    const result = calculateDcfCore({ ...inputs, terminalMethod: 'Exit Multiple', exitMultiple }, { wacc });
    return { wacc, exitMultiple, price: result?.impliedPrice ?? null };
  }));
}
