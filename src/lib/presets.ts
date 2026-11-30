import type { DCFInputs, ScenarioKey } from './dcf-engine';
import type { CurrencyCode } from './format';

export type CompanyPreset = {
  id: string;
  ticker: string;
  name: string;
  sector: string;
  currency: CurrencyCode;
  assumptions: DCFInputs;
  baseYear?: number;
  marketData?: { week52Low: number | null; week52High: number | null; asOf: string; baseYear?: number | null; periodType?: string; betaSource?: 'calculated-2y-weekly' | 'yahoo-summary' | 'fallback'; benchmarkTicker?: string };
};

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

export function makeScenarioSet(base: DCFInputs): Record<ScenarioKey, DCFInputs> {
  const bearGrowth = Math.min(base.revenueGrowth, Math.max(-95, base.revenueGrowth - 4));
  const bullGrowth = Math.max(base.revenueGrowth, Math.min(150, base.revenueGrowth + 3));

  const bearMargin = clamp(base.ebitMargin - 3, 0, 100);
  const bearLongMargin = clamp(base.longRunEbitMargin - 2, 0, 100);
  const bullMargin = clamp(base.ebitMargin + 2, 0, 100);
  const bullLongMargin = clamp(base.longRunEbitMargin + 1, 0, 100);

  const bearTerminalGrowth = base.terminalGrowth > 0.5
    ? Math.max(0.5, base.terminalGrowth - 0.5)
    : base.terminalGrowth;
  let bearWacc = Math.max(base.wacc, Math.min(Math.max(base.wacc, 40), base.wacc + 1));
  if (bearWacc < bearTerminalGrowth + 0.6) {
    bearWacc = Math.min(99, bearTerminalGrowth + 0.6);
  }

  let bullTerminalGrowth = base.terminalGrowth < 5
    ? Math.min(5, base.terminalGrowth + 0.5)
    : base.terminalGrowth;
  let bullWacc = base.wacc >= 5
    ? Math.max(5, base.wacc - 0.5)
    : Math.max(1, base.wacc - 0.5);
  if (bullWacc > base.wacc) bullWacc = base.wacc;

  // Keep Bull valid against the 50 bps rate guard without inverting above Base WACC or below Base g
  if (bullWacc < bullTerminalGrowth + 0.6) {
    bullWacc = Math.min(base.wacc, bullTerminalGrowth + 0.6);
    if (bullWacc < bullTerminalGrowth + 0.6) {
      bullTerminalGrowth = Math.max(base.terminalGrowth, bullWacc - 0.6);
    }
  }

  if (base.useRonicOverride && base.ronic !== null && bullTerminalGrowth >= base.ronic) {
    bullTerminalGrowth = Math.max(
      Math.min(base.terminalGrowth, base.ronic - 0.1),
      Math.min(bullTerminalGrowth, base.ronic - 0.1)
    );
  }

  const bearExitMultiple = base.exitMultiple > 5
    ? Math.max(5, base.exitMultiple - 3)
    : Math.max(0.5, Math.min(base.exitMultiple, base.exitMultiple - 1));
  const bullExitMultiple = base.exitMultiple + 3;

  return {
    bear: {
      ...base,
      revenueGrowth: Number(bearGrowth.toFixed(4)),
      ebitMargin: Number(bearMargin.toFixed(4)),
      longRunEbitMargin: Number(bearLongMargin.toFixed(4)),
      wacc: Number(bearWacc.toFixed(4)),
      terminalGrowth: Number(bearTerminalGrowth.toFixed(4)),
      exitMultiple: Number(bearExitMultiple.toFixed(4))
    },
    base: { ...base },
    bull: {
      ...base,
      revenueGrowth: Number(bullGrowth.toFixed(4)),
      ebitMargin: Number(bullMargin.toFixed(4)),
      longRunEbitMargin: Number(bullLongMargin.toFixed(4)),
      wacc: Number(bullWacc.toFixed(4)),
      terminalGrowth: Number(bullTerminalGrowth.toFixed(4)),
      exitMultiple: Number(bullExitMultiple.toFixed(4))
    }
  };
}

const common = { terminalMethod: 'Value Driver' as const, ronic: null, useRonicOverride: false, growthVolatility: 5, marginVolatility: 2, waccVolatility: .75 };

export const presets: CompanyPreset[] = [
  { id:'aapl',ticker:'AAPL',name:'Apple Inc.',sector:'Technology · Consumer electronics',currency:'USD',baseYear:2024,assumptions:{...common,revenue:391035,revenueGrowth:6,ebitMargin:31.5,longRunEbitMargin:29,taxRate:16,daPercent:3.1,capexPercent:3.4,nwcPercent:2.2,wacc:9.22,terminalGrowth:2.5,exitMultiple:20,cash:65000,debt:100000,shares:15200,currentMarketPrice:228.5,riskFreeRate:4.2,betaUnlevered:1.05,equityRiskPremium:5,costOfDebt:4.5,debtWeight:18} },
  { id:'nvda',ticker:'NVDA',name:'NVIDIA Corporation',sector:'Technology · Semiconductors',currency:'USD',baseYear:2024,assumptions:{...common,revenue:130497,revenueGrowth:18,ebitMargin:55,longRunEbitMargin:42,taxRate:14,daPercent:3,capexPercent:2.5,nwcPercent:3.5,wacc:11.36,terminalGrowth:3,exitMultiple:24,cash:38000,debt:10000,shares:24500,currentMarketPrice:140,riskFreeRate:4.2,betaUnlevered:1.45,equityRiskPremium:5,costOfDebt:4.8,debtWeight:8} },
  { id:'msft',ticker:'MSFT',name:'Microsoft Corporation',sector:'Technology · Software & Cloud',currency:'USD',baseYear:2024,assumptions:{...common,revenue:245122,revenueGrowth:10,ebitMargin:44,longRunEbitMargin:40,taxRate:18,daPercent:5,capexPercent:8,nwcPercent:1.2,wacc:8.13,terminalGrowth:2.5,exitMultiple:22,cash:75000,debt:80000,shares:7440,currentMarketPrice:430,riskFreeRate:4.2,betaUnlevered:.82,equityRiskPremium:5,costOfDebt:4.6,debtWeight:15} },
  { id:'tcs',ticker:'TCS',name:'Tata Consultancy Services',sector:'Information technology services',currency:'INR',baseYear:2024,assumptions:{...common,revenue:2550000,revenueGrowth:7,ebitMargin:24.5,longRunEbitMargin:23,taxRate:25,daPercent:3,capexPercent:2.1,nwcPercent:1.5,wacc:10.53,terminalGrowth:5,exitMultiple:23,cash:400000,debt:30000,shares:3620,currentMarketPrice:4050,riskFreeRate:6.8,betaUnlevered:.64,equityRiskPremium:6,costOfDebt:7.5,debtWeight:5} },
  { id:'reliance',ticker:'RELIANCE',name:'Reliance Industries',sector:'Energy · Retail · Telecom',currency:'INR',baseYear:2024,assumptions:{...common,revenue:10500000,revenueGrowth:7,ebitMargin:15,longRunEbitMargin:13,taxRate:25,daPercent:5,capexPercent:7,nwcPercent:2,wacc:10.95,terminalGrowth:5,exitMultiple:12,cash:1900000,debt:3200000,shares:13500,currentMarketPrice:1450,riskFreeRate:6.8,betaUnlevered:.78,equityRiskPremium:6,costOfDebt:7.8,debtWeight:25} }
];

export function createBlankModel(): CompanyPreset {
  return { id:'custom',ticker:'CUSTOM',name:'Custom Blank Model',sector:'User-defined company',currency:'USD',baseYear:new Date().getFullYear()-1,assumptions:{...common,revenue:10000,revenueGrowth:5,ebitMargin:15,longRunEbitMargin:13,taxRate:21,daPercent:4,capexPercent:5,nwcPercent:2,wacc:8.94,terminalGrowth:2.5,exitMultiple:12,cash:0,debt:0,shares:null,currentMarketPrice:0,riskFreeRate:4,betaUnlevered:1,equityRiskPremium:5,costOfDebt:6,debtWeight:20} };
}
