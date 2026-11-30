import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createBlankModel, makeScenarioSet, presets, type CompanyPreset } from '../lib/presets';
import { isDCFInputs, type DCFInputs, type ScenarioKey } from '../lib/dcf-engine';
import { fallbackCompanySelection, hasPreset, loadCompanySelection } from '../lib/company-loader';

export type ValuationState = {
  company: CompanyPreset;
  scenarios: Record<ScenarioKey, DCFInputs>;
  activeScenario: ScenarioKey;
};

export type CompanyMetaPatch = Partial<Pick<CompanyPreset, 'ticker' | 'name' | 'sector' | 'currency'>>;
export type LoadTickerResult = { ok: boolean; fallbackUsed: boolean; error?: string };

export type SavedSnapshot = {
  id: string;
  savedAt: string;
  company: CompanyPreset;
  scenarios: Record<ScenarioKey, DCFInputs>;
  activeScenario: ScenarioKey;
  isModified: boolean;
};

export type ValuationContextValue = ValuationState & {
  isModified: boolean;
  isLoadingCompany: boolean;
  loadError: string | null;
  lastNotice: string | null;
  savedSnapshots: SavedSnapshot[];
  chooseCompany: (company: CompanyPreset) => void;
  chooseCustom: () => void;
  setActiveScenario: (scenario: ScenarioKey) => void;
  updateAssumption: <K extends keyof DCFInputs>(key: K, value: DCFInputs[K]) => void;
  updateCompanyMeta: (patch: CompanyMetaPatch) => void;
  resetActiveScenario: () => void;
  resetAll: () => void;
  loadTicker: (ticker: string) => Promise<LoadTickerResult>;
  clearStatus: () => void;
  pinSnapshot: () => SavedSnapshot;
  removeSnapshot: (id: string) => void;
  loadSnapshot: (id: string) => boolean;
  clearSnapshots: () => void;
};

const STORAGE_KEY = 'valu-sh-state-v3';
const LEGACY_STORAGE_KEY = 'dcf-studio-state-v2';
const SNAPSHOTS_STORAGE_KEY = 'valu-sh-snapshots-v1';
const MAX_SNAPSHOTS = 12;

const SHARED_COMPANY_KEYS: ReadonlyArray<keyof DCFInputs> = [
  'revenue',
  'cash',
  'debt',
  'shares',
  'currentMarketPrice',
  'terminalMethod',
];
const SHARED_COMPANY_KEY_SET = new Set<keyof DCFInputs>(SHARED_COMPANY_KEYS);

function finiteOr(value: unknown, fallback: number, min = -Infinity, max = Infinity): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function upgradeInputs(value: unknown): DCFInputs {
  if (isDCFInputs(value)) return { ...value };
  const raw = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const defaults = createBlankModel().assumptions;
  const growthRates = Array.isArray(raw.growthRates) ? raw.growthRates.filter((g): g is number => typeof g === 'number' && Number.isFinite(g)) : null;
  const legacyGrowth = growthRates && growthRates.length > 0
    ? growthRates.reduce((sum, g) => sum + g, 0) / growthRates.length
    : defaults.revenueGrowth;

  const rawShares = raw.shares === null || raw.shares === undefined || raw.shares === ''
    ? null
    : finiteOr(raw.shares, defaults.shares ?? 1000, -1e12, 1e12);
  const rawRonic = raw.ronic === null || raw.ronic === undefined || raw.ronic === ''
    ? null
    : finiteOr(raw.ronic, 10, 0.01, 1000);

  const candidate: DCFInputs = {
    revenue: finiteOr(raw.revenue, defaults.revenue, 0, 1e15),
    revenueGrowth: finiteOr(raw.revenueGrowth, legacyGrowth, -99.9, 500),
    ebitMargin: finiteOr(raw.ebitMargin, defaults.ebitMargin, 0, 100),
    longRunEbitMargin: finiteOr(raw.longRunEbitMargin, finiteOr(raw.ebitMargin, defaults.longRunEbitMargin, 0, 100), 0, 100),
    taxRate: finiteOr(raw.taxRate, defaults.taxRate, 0, 100),
    daPercent: finiteOr(raw.daPercent, defaults.daPercent, 0, 100),
    capexPercent: finiteOr(raw.capexPercent, defaults.capexPercent, 0, 100),
    nwcPercent: finiteOr(raw.nwcPercent, defaults.nwcPercent, -100, 100),
    wacc: finiteOr(raw.wacc, defaults.wacc, -99, 100),
    terminalGrowth: finiteOr(raw.terminalGrowth, defaults.terminalGrowth, -99, 99),
    terminalMethod: raw.terminalMethod === 'Exit Multiple' ? 'Exit Multiple' : 'Value Driver',
    exitMultiple: finiteOr(raw.exitMultiple, defaults.exitMultiple, 0.1, 500),
    ronic: rawRonic !== null && rawRonic > 0 ? rawRonic : null,
    useRonicOverride: Boolean(raw.useRonicOverride),
    cash: finiteOr(raw.cash, defaults.cash, 0, 1e15),
    debt: finiteOr(raw.debt, defaults.debt, 0, 1e15),
    shares: rawShares,
    currentMarketPrice: finiteOr(raw.currentMarketPrice ?? raw.currentPrice, defaults.currentMarketPrice, 0, 1e12),
    riskFreeRate: finiteOr(raw.riskFreeRate, defaults.riskFreeRate, 0, 100),
    betaUnlevered: finiteOr(raw.betaUnlevered ?? raw.beta, defaults.betaUnlevered, 0, 20),
    equityRiskPremium: finiteOr(raw.equityRiskPremium, defaults.equityRiskPremium, 0, 100),
    costOfDebt: finiteOr(raw.costOfDebt, defaults.costOfDebt, 0, 100),
    debtWeight: finiteOr(raw.debtWeight, defaults.debtWeight, 0, 99.9),
    growthVolatility: finiteOr(raw.growthVolatility, defaults.growthVolatility, 0, 100),
    marginVolatility: finiteOr(raw.marginVolatility, defaults.marginVolatility, 0, 100),
    waccVolatility: finiteOr(raw.waccVolatility, defaults.waccVolatility, 0, 100)
  };
  return isDCFInputs(candidate) ? candidate : defaults;
}

function sanitizeCompany(rawCompany: unknown): CompanyPreset | null {
  if (typeof rawCompany !== 'object' || rawCompany === null) return null;
  const raw = rawCompany as Record<string, unknown>;
  const blank = createBlankModel();
  const ticker = typeof raw.ticker === 'string' && raw.ticker.trim() ? raw.ticker.trim().slice(0, 24) : blank.ticker;
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 120) : ticker;
  const sector = typeof raw.sector === 'string' && raw.sector.trim() ? raw.sector.trim().slice(0, 120) : blank.sector;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 48) : ticker.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  const currency = typeof raw.currency === 'string' && raw.currency.trim() ? raw.currency.trim().toUpperCase().slice(0, 6) : 'USD';
  const baseYear = typeof raw.baseYear === 'number' && Number.isFinite(raw.baseYear) ? raw.baseYear : undefined;
  const marketData = typeof raw.marketData === 'object' && raw.marketData !== null
    ? raw.marketData as CompanyPreset['marketData']
    : undefined;
  return {
    id,
    ticker,
    name,
    sector,
    currency: currency === 'GBP' || currency === 'GBX' ? 'GBP' : currency,
    assumptions: upgradeInputs(raw.assumptions),
    ...(baseYear !== undefined ? { baseYear } : {}),
    ...(marketData ? { marketData } : {})
  };
}

function syncSharedKeys(scenarios: Record<ScenarioKey, DCFInputs>, sourceKey: ScenarioKey): Record<ScenarioKey, DCFInputs> {
  const source = scenarios[sourceKey];
  const patch = {
    revenue: source.revenue,
    cash: source.cash,
    debt: source.debt,
    shares: source.shares,
    currentMarketPrice: source.currentMarketPrice,
    terminalMethod: source.terminalMethod,
  };
  return {
    bear: { ...scenarios.bear, ...patch },
    base: { ...scenarios.base, ...patch },
    bull: { ...scenarios.bull, ...patch },
  };
}

function upgradeState(value: unknown): (ValuationState & { isModified: boolean }) | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Record<string, unknown>;
  const company = sanitizeCompany(raw.company);
  const rawScenarios = raw.scenarios as Record<string, unknown> | undefined;
  if (!company || !rawScenarios || !rawScenarios.base || !rawScenarios.bear || !rawScenarios.bull) return null;
  const activeScenario: ScenarioKey = raw.activeScenario === 'bear' || raw.activeScenario === 'bull' || raw.activeScenario === 'base'
    ? raw.activeScenario
    : 'base';
  const scenarios = syncSharedKeys({
    bear: upgradeInputs(rawScenarios.bear),
    base: upgradeInputs(rawScenarios.base),
    bull: upgradeInputs(rawScenarios.bull)
  }, activeScenario);
  const isModified = typeof raw.isModified === 'boolean'
    ? raw.isModified
    : scenariosDiffer(scenarios, makeScenarioSet(company.assumptions));
  return { company, scenarios, activeScenario, isModified };
}

function scenariosDiffer(a: Record<ScenarioKey, DCFInputs>, b: Record<ScenarioKey, DCFInputs>): boolean {
  return (['bear', 'base', 'bull'] as const).some(key => {
    const left = a[key];
    const right = b[key];
    return (Object.keys(right) as Array<keyof DCFInputs>).some(field => left[field] !== right[field]);
  });
}

function readUrlSelection(): { ticker: string | null; scenario: ScenarioKey | null } {
  if (typeof window === 'undefined') return { ticker: null, scenario: null };
  try {
    const params = new URLSearchParams(window.location.search);
    const rawScenario = params.get('scenario')?.toLowerCase();
    const scenario: ScenarioKey | null = rawScenario === 'bear' || rawScenario === 'base' || rawScenario === 'bull'
      ? rawScenario
      : null;
    const rawTicker = params.get('ticker')?.trim() ?? '';
    return { ticker: rawTicker || null, scenario };
  } catch {
    return { ticker: null, scenario: null };
  }
}

function initialState(): ValuationState & { isModified: boolean } {
  const url = readUrlSelection();
  let restored: (ValuationState & { isModified: boolean }) | null = null;
  if (typeof window !== 'undefined') {
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY) ?? window.localStorage.getItem(LEGACY_STORAGE_KEY);
      if (stored) restored = upgradeState(JSON.parse(stored));
    } catch { /* Start with a clean local demo if storage is unavailable or malformed. */ }
  }
  if (restored) {
    return url.scenario ? { ...restored, activeScenario: url.scenario } : restored;
  }
  const company = presets[0]!;
  return {
    company,
    scenarios: makeScenarioSet(company.assumptions),
    activeScenario: url.scenario ?? 'base',
    isModified: false
  };
}

function initialSnapshots(): SavedSnapshot[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(SNAPSHOTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((entry): SavedSnapshot[] => {
      if (typeof entry !== 'object' || entry === null) return [];
      const item = entry as Record<string, unknown>;
      const upgraded = upgradeState(item);
      if (!upgraded || typeof item.id !== 'string' || !item.id.trim()) return [];
      return [{
        id: item.id,
        savedAt: typeof item.savedAt === 'string' ? item.savedAt : new Date().toISOString(),
        company: upgraded.company,
        scenarios: upgraded.scenarios,
        activeScenario: upgraded.activeScenario,
        isModified: upgraded.isModified
      }];
    }).slice(0, MAX_SNAPSHOTS);
  } catch {
    return [];
  }
}

const ValuationContext = createContext<ValuationContextValue | null>(null);

export function ValuationProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ValuationState & { isModified: boolean }>(initialState);
  const [savedSnapshots, setSavedSnapshots] = useState<SavedSnapshot[]>(initialSnapshots);
  const [isLoadingCompany, setIsLoadingCompany] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastNotice, setLastNotice] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const didCheckInitialUrlRef = useRef(false);

  const abortPendingLoad = useCallback(() => {
    requestSeqRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsLoadingCompany(false);
  }, []);

  useEffect(() => () => {
    abortControllerRef.current?.abort();
  }, []);

  useEffect(() => {
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* Storage quota/private browsing must not block editing. */ }
  }, [state]);

  useEffect(() => {
    try { window.localStorage.setItem(SNAPSHOTS_STORAGE_KEY, JSON.stringify(savedSnapshots)); } catch { /* Storage quota/private browsing must not block editing. */ }
  }, [savedSnapshots]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('ticker', state.company.ticker);
      url.searchParams.set('scenario', state.activeScenario);
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    } catch { /* Ignore history restrictions in constrained environments. */ }
  }, [state.activeScenario, state.company.ticker]);

  const chooseCompany = useCallback((company: CompanyPreset) => {
    abortPendingLoad();
    setLoadError(null);
    setState({ company, scenarios: makeScenarioSet(company.assumptions), activeScenario: 'base', isModified: false });
  }, [abortPendingLoad]);

  const chooseCustom = useCallback(() => {
    abortPendingLoad();
    setLoadError(null);
    const company = createBlankModel();
    setState({ company, scenarios: makeScenarioSet(company.assumptions), activeScenario: 'base', isModified: false });
  }, [abortPendingLoad]);

  const setActiveScenario = useCallback((activeScenario: ScenarioKey) => {
    setState(current => ({ ...current, activeScenario }));
  }, []);

  const updateAssumption = useCallback(<K extends keyof DCFInputs,>(key: K, value: DCFInputs[K]) => {
    setState(current => {
      if (SHARED_COMPANY_KEY_SET.has(key)) {
        return {
          ...current,
          isModified: true,
          scenarios: {
            bear: { ...current.scenarios.bear, [key]: value },
            base: { ...current.scenarios.base, [key]: value },
            bull: { ...current.scenarios.bull, [key]: value },
          }
        };
      }
      const nextAssumptions = { ...current.scenarios[current.activeScenario], [key]: value } as DCFInputs;
      return {
        ...current,
        isModified: true,
        scenarios: { ...current.scenarios, [current.activeScenario]: nextAssumptions }
      };
    });
  }, []);

  const updateCompanyMeta = useCallback((patch: CompanyMetaPatch) => {
    setState(current => {
      const nextTicker = typeof patch.ticker === 'string' && patch.ticker.trim()
        ? patch.ticker.trim().toUpperCase().slice(0, 24)
        : current.company.ticker;
      const nextName = typeof patch.name === 'string' && patch.name.trim()
        ? patch.name.trim().slice(0, 120)
        : current.company.name;
      const nextSector = typeof patch.sector === 'string' && patch.sector.trim()
        ? patch.sector.trim().slice(0, 120)
        : current.company.sector;
      const nextCurrency = typeof patch.currency === 'string' && patch.currency.trim()
        ? patch.currency.trim().toUpperCase().slice(0, 6)
        : current.company.currency;
      return {
        ...current,
        isModified: true,
        company: {
          ...current.company,
          ticker: nextTicker,
          name: nextName,
          sector: nextSector,
          currency: nextCurrency
        }
      };
    });
  }, []);

  const resetActiveScenario = useCallback(() => {
    setState(current => {
      const baselineSet = makeScenarioSet(current.company.assumptions);
      const resetCase = baselineSet[current.activeScenario];
      const nextScenarios = syncSharedKeys(
        { ...current.scenarios, [current.activeScenario]: resetCase },
        current.activeScenario
      );
      return {
        ...current,
        scenarios: nextScenarios,
        isModified: scenariosDiffer(nextScenarios, baselineSet)
      };
    });
  }, []);

  const resetAll = useCallback(() => {
    setLoadError(null);
    setState(current => ({
      ...current,
      scenarios: makeScenarioSet(current.company.assumptions),
      isModified: false
    }));
    setLastNotice('ALL SCENARIOS RESET');
  }, []);

  const clearStatus = useCallback(() => {
    setLoadError(null);
    setLastNotice(null);
  }, []);

  const loadTicker = useCallback(async (rawTicker: string): Promise<LoadTickerResult> => {
    const ticker = rawTicker.trim();
    if (!ticker) return { ok: false, fallbackUsed: false, error: 'Enter a ticker symbol.' };
    if (ticker.toLowerCase() === 'custom') {
      chooseCustom();
      setLastNotice('CUSTOM BLANK MODEL');
      return { ok: true, fallbackUsed: false };
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const seq = ++requestSeqRef.current;

    setIsLoadingCompany(true);
    setLoadError(null);

    try {
      const loaded = await loadCompanySelection(ticker, controller.signal);
      if (seq !== requestSeqRef.current || controller.signal.aborted) {
        return { ok: false, fallbackUsed: false };
      }
      setIsLoadingCompany(false);
      setLoadError(null);
      setLastNotice('LIVE FUNDAMENTALS UPDATED');
      setState({
        company: loaded.company,
        scenarios: makeScenarioSet(loaded.company.assumptions),
        activeScenario: 'base',
        isModified: false
      });
      return { ok: true, fallbackUsed: false };
    } catch (error) {
      if (seq !== requestSeqRef.current || controller.signal.aborted) {
        return { ok: false, fallbackUsed: false };
      }
      const message = error instanceof Error && error.message.trim()
        ? error.message.trim()
        : 'Live market data is unavailable.';
      setIsLoadingCompany(false);
      setLoadError(message);

      if (hasPreset(ticker)) {
        const fallback = fallbackCompanySelection(ticker);
        setLastNotice('LIVE DATA UNAVAILABLE · PRESET ASSUMPTIONS');
        setState({
          company: fallback,
          scenarios: makeScenarioSet(fallback.assumptions),
          activeScenario: 'base',
          isModified: false
        });
        return { ok: false, fallbackUsed: true, error: message };
      }

      setLastNotice(null);
      return { ok: false, fallbackUsed: false, error: message };
    }
  }, [chooseCustom]);

  useEffect(() => {
    if (didCheckInitialUrlRef.current) return;
    didCheckInitialUrlRef.current = true;
    const { ticker } = readUrlSelection();
    if (!ticker) return;
    if (ticker.toLowerCase() === 'custom') {
      if (state.company.id !== 'custom') chooseCustom();
      return;
    }
    if (ticker.toUpperCase() !== state.company.ticker.toUpperCase()) {
      void loadTicker(ticker);
    }
  }, [chooseCustom, loadTicker, state.company.id, state.company.ticker]);

  const pinSnapshot = useCallback((): SavedSnapshot => {
    const snapshot: SavedSnapshot = {
      id: `${state.company.id}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      savedAt: new Date().toISOString(),
      company: {
        ...state.company,
        assumptions: { ...state.company.assumptions },
        ...(state.company.marketData ? { marketData: { ...state.company.marketData } } : {})
      },
      scenarios: {
        bear: { ...state.scenarios.bear },
        base: { ...state.scenarios.base },
        bull: { ...state.scenarios.bull }
      },
      activeScenario: state.activeScenario,
      isModified: state.isModified
    };
    setSavedSnapshots(prev => [snapshot, ...prev].slice(0, MAX_SNAPSHOTS));
    setLastNotice(`PINNED ${state.company.ticker} SNAPSHOT`);
    return snapshot;
  }, [state]);

  const removeSnapshot = useCallback((id: string) => {
    setSavedSnapshots(prev => prev.filter(item => item.id !== id));
  }, []);

  const loadSnapshot = useCallback((id: string): boolean => {
    const target = savedSnapshots.find(item => item.id === id);
    if (!target) return false;
    abortPendingLoad();
    setLoadError(null);
    setState({
      company: target.company,
      scenarios: target.scenarios,
      activeScenario: target.activeScenario,
      isModified: target.isModified
    });
    setLastNotice(`LOADED ${target.company.ticker} SNAPSHOT`);
    return true;
  }, [abortPendingLoad, savedSnapshots]);

  const clearSnapshots = useCallback(() => {
    setSavedSnapshots([]);
  }, []);

  const value = useMemo<ValuationContextValue>(() => ({
    company: state.company,
    scenarios: state.scenarios,
    activeScenario: state.activeScenario,
    isModified: state.isModified,
    isLoadingCompany,
    loadError,
    lastNotice,
    savedSnapshots,
    chooseCompany,
    chooseCustom,
    setActiveScenario,
    updateAssumption,
    updateCompanyMeta,
    resetActiveScenario,
    resetAll,
    loadTicker,
    clearStatus,
    pinSnapshot,
    removeSnapshot,
    loadSnapshot,
    clearSnapshots
  }), [
    state.company,
    state.scenarios,
    state.activeScenario,
    state.isModified,
    isLoadingCompany,
    loadError,
    lastNotice,
    savedSnapshots,
    chooseCompany,
    chooseCustom,
    setActiveScenario,
    updateAssumption,
    updateCompanyMeta,
    resetActiveScenario,
    resetAll,
    loadTicker,
    clearStatus,
    pinSnapshot,
    removeSnapshot,
    loadSnapshot,
    clearSnapshots
  ]);

  return <ValuationContext.Provider value={value}>{children}</ValuationContext.Provider>;
}

export function useValuation() {
  const context = useContext(ValuationContext);
  if (!context) throw new Error('useValuation must be used inside ValuationProvider.');
  return context;
}
