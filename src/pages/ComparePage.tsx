import { useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight, BookmarkPlus, Pin, Plus, Trash2 } from 'lucide-react';
import { DistributionStrip } from '../components/DistributionStrip';
import { useValuation } from '../context/ValuationContext';
import {
  calculateDcf,
  calculateMonteCarlo,
  calculateWacc,
  type DCFInputs,
  type DCFResult,
  type MonteCarloResult,
  type ScenarioKey
} from '../lib/dcf-engine';
import { compactMoney, formatMoney, formatNumber, formatPercent } from '../lib/format';
import { presets, type CompanyPreset } from '../lib/presets';

type CompareTab = 'cases' | 'snapshots';

const SCENARIO_KEYS: readonly ScenarioKey[] = ['bear', 'base', 'bull'];
const PEERS_STORAGE_KEY = 'valu-sh-compare-peers-v1';

type CaseRow = {
  id: string;
  label: string;
  cellClass?: (inputs: DCFInputs, result: DCFResult | null, mc: MonteCarloResult | null) => string;
  render: (
    inputs: DCFInputs,
    result: DCFResult | null,
    mc: MonteCarloResult | null,
    currency: string
  ) => ReactNode;
};

type PeerComparisonItem = {
  key: string;
  kind: 'snapshot' | 'preset';
  id: string;
  ticker: string;
  name: string;
  currency: string;
  scenarioLabel: string;
  isModified: boolean;
  isLive: boolean;
  savedAt?: string;
  inputs: DCFInputs;
  dcf: DCFResult | null;
  preset?: CompanyPreset;
};

function loadInitialPeerIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(PEERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const validIds = new Set(presets.map((p) => p.id));
    return parsed.filter((item): item is string => typeof item === 'string' && validIds.has(item));
  } catch {
    return [];
  }
}

function formatSnapshotTime(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return 'SAVED';
  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

const CASE_ROWS: CaseRow[] = [
  {
    id: 'implied-price',
    label: 'Implied share price',
    render: (_a, r, _mc, currency) => formatMoney(r?.impliedPrice, currency, 2)
  },
  {
    id: 'ev',
    label: 'Enterprise value · mm',
    render: (_a, r, _mc, currency) => formatNumber(r?.enterpriseValue, currency, 0)
  },
  {
    id: 'equity',
    label: 'Equity value · mm',
    render: (_a, r, _mc, currency) => formatNumber(r?.equityValue, currency, 0)
  },
  {
    id: 'upside',
    label: 'Upside / downside',
    cellClass: (_a, r) =>
      r?.upside !== null && r?.upside !== undefined
        ? r.upside >= 0
          ? 'status-text'
          : 'negative-text'
        : '',
    render: (_a, r) => (r?.upside !== null && r?.upside !== undefined ? formatPercent(r.upside, 1) : 'N/A')
  },
  {
    id: 'cagr',
    label: 'Stage-1 Revenue CAGR',
    render: (a) => `${a.revenueGrowth.toFixed(2)}%`
  },
  {
    id: 'ebit-margin',
    label: 'Target EBIT margin (Y1–5)',
    render: (a) => `${a.ebitMargin.toFixed(2)}%`
  },
  {
    id: 'long-margin',
    label: 'Long-run EBIT margin (Y10)',
    render: (a) => `${a.longRunEbitMargin.toFixed(2)}%`
  },
  {
    id: 'wacc',
    label: 'WACC · Hamada levered β',
    render: (a) => `${a.wacc.toFixed(2)}% · ${calculateWacc(a).leveredBeta.toFixed(2)}x`
  },
  {
    id: 'terminal-method',
    label: 'Terminal value method',
    render: (a) =>
      a.terminalMethod === 'Value Driver'
        ? `Value Driver · RONIC ${a.useRonicOverride && a.ronic !== null ? `${a.ronic.toFixed(2)}%` : 'WACC'}`
        : `Exit · ${a.exitMultiple.toFixed(1)}x EBITDA`
  },
  {
    id: 'implied-g',
    label: 'Implied perpetuity g (Exit)',
    render: (a, r) => {
      if (a.terminalMethod !== 'Exit Multiple') {
        return `${a.terminalGrowth.toFixed(2)}% (input)`;
      }
      const impliedG = r?.impliedPerpetuityGrowth ?? null;
      if (impliedG === null) return 'N/A';
      const outOfBand = impliedG > 5 || impliedG < 0;
      return (
        <>
          {impliedG.toFixed(2)}%
          {outOfBand && (
            <>
              {' '}
              <span className="badge badge-warning">{impliedG > 5 ? '> 5%' : '< 0%'}</span>
            </>
          )}
        </>
      );
    }
  },
  {
    id: 'tv-ev',
    label: 'TV / EV ratio',
    render: (_a, r) => {
      const tvPct = r?.terminalValuePercent ?? null;
      if (tvPct === null) return 'N/A';
      return (
        <>
          {tvPct.toFixed(1)}%
          {tvPct > 85 && (
            <>
              {' '}
              <span className="badge badge-warning">&gt; 85%</span>
            </>
          )}
        </>
      );
    }
  },
  {
    id: 'market-cagr',
    label: 'Market-implied CAGR',
    render: (_a, r) =>
      r?.impliedMarketCAGR !== null && r?.impliedMarketCAGR !== undefined
        ? `${r.impliedMarketCAGR.toFixed(2)}%`
        : 'N/A'
  },
  {
    id: 'cagr-spread',
    label: 'CAGR spread vs. case',
    render: (_a, r) =>
      r?.cagrSpread !== null && r?.cagrSpread !== undefined
        ? `${r.cagrSpread >= 0 ? '+' : ''}${r.cagrSpread.toFixed(2)} pp`
        : 'N/A'
  },
  {
    id: 'prob-undervalued',
    label: 'P(Undervalued)',
    render: (_a, _r, mc) => (mc ? `${mc.probUndervalued.toFixed(1)}%` : 'N/A')
  },
  {
    id: 'mc-percentiles',
    label: 'Monte Carlo P10 / P50 / P90',
    render: (_a, _r, mc, currency) =>
      mc
        ? `${formatMoney(mc.p10, currency, 2)} / ${formatMoney(mc.p50, currency, 2)} / ${formatMoney(mc.p90, currency, 2)}`
        : 'N/A'
  }
];

export function ComparePage() {
  const {
    company,
    scenarios,
    activeScenario,
    isModified,
    savedSnapshots,
    setActiveScenario,
    pinSnapshot,
    removeSnapshot,
    loadSnapshot,
    clearSnapshots,
    chooseCompany,
    loadTicker
  } = useValuation();
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState<CompareTab>('cases');
  const [pinnedPresetIds, setPinnedPresetIds] = useState<string[]>(loadInitialPeerIds);

  useEffect(() => {
    try {
      window.localStorage.setItem(PEERS_STORAGE_KEY, JSON.stringify(pinnedPresetIds));
    } catch {
      /* Peer selection remains interactive when storage is unavailable. */
    }
  }, [pinnedPresetIds]);

  const valuations = useMemo(
    () => SCENARIO_KEYS.map((key) => calculateDcf(scenarios[key])),
    [scenarios]
  );

  const deferredScenarios = useDeferredValue(scenarios);
  const deferredActiveScenario = useDeferredValue(activeScenario);
  const isSimulationDeferred =
    deferredScenarios !== scenarios || deferredActiveScenario !== activeScenario;

  const distributions = useMemo(
    () => SCENARIO_KEYS.map((key) => calculateMonteCarlo(deferredScenarios[key])),
    [deferredScenarios]
  );

  const activeCaseIndex = SCENARIO_KEYS.indexOf(deferredActiveScenario);
  const activeDistribution = distributions[activeCaseIndex] ?? null;

  const comparisonItems = useMemo<PeerComparisonItem[]>(() => {
    const snapshotRows: PeerComparisonItem[] = savedSnapshots.map((snap) => {
      const inputs = snap.scenarios[snap.activeScenario];
      return {
        key: `snap:${snap.id}`,
        kind: 'snapshot',
        id: snap.id,
        ticker: snap.company.ticker,
        name: snap.company.name,
        currency: snap.company.currency,
        scenarioLabel: snap.activeScenario.toUpperCase(),
        isModified: snap.isModified,
        isLive: Boolean(snap.company.marketData),
        savedAt: snap.savedAt,
        inputs,
        dcf: calculateDcf(inputs)
      };
    });

    const presetRows: PeerComparisonItem[] = pinnedPresetIds
      .map((presetId) => presets.find((p) => p.id === presetId))
      .filter((preset): preset is CompanyPreset => Boolean(preset))
      .map((preset) => ({
        key: `preset:${preset.id}`,
        kind: 'preset',
        id: preset.id,
        ticker: preset.ticker,
        name: preset.name,
        currency: preset.currency,
        scenarioLabel: 'BASE',
        isModified: false,
        isLive: Boolean(preset.marketData),
        inputs: preset.assumptions,
        dcf: calculateDcf(preset.assumptions),
        preset
      }));

    return [...snapshotRows, ...presetRows];
  }, [pinnedPresetIds, savedSnapshots]);

  function togglePresetPeer(presetId: string) {
    setPinnedPresetIds((prev) =>
      prev.includes(presetId) ? prev.filter((id) => id !== presetId) : [...prev, presetId]
    );
  }

  function pinAllPresets() {
    setPinnedPresetIds(presets.map((p) => p.id));
  }

  function handleOpenSnapshot(id: string) {
    if (loadSnapshot(id)) {
      navigate('/sandbox');
    }
  }

  function handleOpenPreset(preset: CompanyPreset) {
    chooseCompany(preset);
    navigate('/sandbox');
    void loadTicker(preset.ticker);
  }

  function handleClearAllPeers() {
    clearSnapshots();
    setPinnedPresetIds([]);
  }



  return (
    <div className="page-grid terminal-view compare-page">
      <header className="compare-intro">
        <div>
          <div className="section-kicker">SCENARIO ANALYSIS</div>
          <h1>One model. <em>Three outcomes.</em></h1>
          <p>{company.name} · Compare the assumptions behind every valuation.</p>
          <div className="compare-context"><span className="soft-badge">{company.ticker} / {company.currency}</span><span className="soft-badge">{isModified ? 'Edited assumptions' : company.marketData ? 'Live fundamentals' : 'Illustrative preset'}</span></div>
        </div>
        <button type="button" className="primary-button" onClick={() => { pinSnapshot(); setActiveTab('snapshots'); }}><Pin size={16} aria-hidden="true" />Pin active model</button>
      </header>
      <div className="compare-summary" aria-label="Scenario valuations">
        {SCENARIO_KEYS.map((key, index) => {
          const valuation = valuations[index];
          return <button type="button" key={key} className={`case-card ${key}${activeScenario === key ? ' is-selected' : ''}`} aria-pressed={activeScenario === key} onClick={() => setActiveScenario(key)}>
            <div className="case-card-heading"><span>{key} case</span><span>{activeScenario === key ? 'Active scenario' : 'Select scenario'}</span></div>
            <strong>{formatMoney(valuation?.impliedPrice, company.currency, 2)}</strong>
            <div className="case-card-caption"><span className={`delta-pill ${(valuation?.upside ?? 0) < 0 ? 'is-negative' : ''}`}>{formatPercent(valuation?.upside, 1)}</span><span>vs. market price</span></div>
            <div className="case-card-drivers"><span>Growth <b>{scenarios[key].revenueGrowth.toFixed(1)}%</b></span><span>WACC <b>{scenarios[key].wacc.toFixed(2)}%</b></span></div>
          </button>;
        })}
      </div>

      <div className="page-content">
        <div className="compare-toolbar">
          <div>
            <div className="eyebrow">
              <span>VALUATION COMPARISON WORKSPACE</span>
              <span>{company.currency} · PER SHARE &amp; MILLIONS</span>
            </div>
            <h2 className="large-title">
              {activeTab === 'cases' ? 'Behind the numbers' : 'Saved models & peers'}
            </h2>
          </div>

          <div className="tab-strip" role="tablist" aria-label="Comparison mode">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'cases'}
              className={`tab-button${activeTab === 'cases' ? ' is-active' : ''}`}
              onClick={() => setActiveTab('cases')}
            >
              Scenario details
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'snapshots'}
              className={`tab-button${activeTab === 'snapshots' ? ' is-active' : ''}`}
              onClick={() => setActiveTab('snapshots')}
            >
              Saved models ({comparisonItems.length})
            </button>
          </div>
        </div>

        {activeTab === 'cases' ? (
          <>
            <section className="panel">
              <div className="panel-header">
                <h3 className="panel-title">
                  <span className="panel-index">01</span> Valuation drivers
                </h3>
                <div className="engine-controls">
                  {isSimulationDeferred && (
                    <span className="badge badge-warning">UPDATING MONTE CARLO...</span>
                  )}
                  <span className="unit-note">Select a scenario to explore its distribution</span>
                </div>
              </div>

              <div className="table-scroll" role="region" aria-label="Scenario valuation drivers" tabIndex={0}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col">VALUATION DRIVER</th>
                      {SCENARIO_KEYS.map((key) => {
                        const isActive = activeScenario === key;
                        return (
                          <th key={key} scope="col">
                            <button
                              type="button"
                              className="col-header-btn"
                              aria-pressed={isActive}
                              onClick={() => setActiveScenario(key)}
                            >
                              <span>[{key.toUpperCase()}]</span>
                              {isActive && <span className="badge badge-positive">ACTIVE</span>}
                            </button>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {CASE_ROWS.map((row) => (
                      <tr key={row.id}>
                        <td>{row.label}</td>
                        {SCENARIO_KEYS.map((key, index) => {
                          const inputs = scenarios[key];
                          const valuation = valuations[index] ?? null;
                          const distribution = distributions[index] ?? null;
                          const cellClass = row.cellClass
                            ? row.cellClass(inputs, valuation, distribution)
                            : '';
                          return (
                            <td key={key} className={cellClass}>
                              {row.render(inputs, valuation, distribution, company.currency)}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="panel-footer">
                <span>
                  ACTIVE REGIME: [{activeScenario.toUpperCase()}] · {company.ticker}
                </span>
                <span>
                  10,000 SEEDED TRIALS PER CASE · ρ(g,m)=+0.35 · ρ(g,WACC)=−0.25 · ρ(m,WACC)=−0.20
                </span>
              </div>
            </section>

            <DistributionStrip
              result={activeDistribution}
              currentPrice={scenarios[deferredActiveScenario].currentMarketPrice}
              currency={company.currency}
              title={`MONTE CARLO / [${deferredActiveScenario.toUpperCase()}] CASE`}
            />

            <div className="keyline">
              <span>10,000 DETERMINISTIC SEEDED TRIALS PER CASE</span>
              <span>HISTOGRAM WINSORIZED TO [P01, P99] ACROSS 24 BINS</span>
            </div>
          </>
        ) : (
          <>
            <section className="panel">
              <div className="panel-header">
                <h3 className="panel-title">
                  <span className="panel-index">01</span> PIN SNAPSHOTS &amp; BENCHMARK PEERS
                </h3>
                <div className="engine-controls">
                  <button
                    type="button"
                    className="pill-button is-primary"
                    onClick={() => pinSnapshot()}
                  >
                    <BookmarkPlus size={12} aria-hidden="true" /> PIN {company.ticker} (
                    {activeScenario.toUpperCase()})
                  </button>
                  <button type="button" className="pill-button" onClick={pinAllPresets}>
                    + PIN ALL PRESETS
                  </button>
                  {comparisonItems.length > 0 && (
                    <button type="button" className="pill-button" onClick={handleClearAllPeers}>
                      <Trash2 size={12} aria-hidden="true" /> CLEAR ALL
                    </button>
                  )}
                </div>
              </div>

              <div className="panel-body">
                <div className="compare-toolbar">
                  <span className="unit-note">QUICK-PIN BENCHMARK PRESETS:</span>
                  <div className="engine-controls">
                    {presets.map((preset) => {
                      const isPinned = pinnedPresetIds.includes(preset.id);
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          aria-pressed={isPinned}
                          className={`pill-button${isPinned ? ' is-active' : ''}`}
                          onClick={() => togglePresetPeer(preset.id)}
                        >
                          <Plus size={11} aria-hidden="true" /> {preset.ticker}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>

            {savedSnapshots.length > 0 && (
              <section className="panel" aria-label="Pinned model snapshot cards">
                <div className="panel-header">
                  <h3 className="panel-title">
                    <span className="panel-index">02</span> SAVED MODEL SNAPSHOTS
                  </h3>
                  <span className="unit-note">PERSISTED LOCALLY · MAX 12</span>
                </div>
                <div className="panel-body">
                  <div className="snapshot-shelf">
                    {savedSnapshots.map((snap) => {
                      const snapInputs = snap.scenarios[snap.activeScenario];
                      const snapDcf = calculateDcf(snapInputs);
                      const snapUpside = snapDcf?.upside ?? null;
                      const isCurrent =
                        snap.company.id === company.id && snap.activeScenario === activeScenario;
                      return (
                        <article
                          key={snap.id}
                          className={`snapshot-card${isCurrent ? ' is-active' : ''}`}
                        >
                          <div className="eyebrow">
                            <span>
                              {snap.company.ticker} · {snap.activeScenario.toUpperCase()}
                            </span>
                            <span>{formatSnapshotTime(snap.savedAt)}</span>
                          </div>
                          <div className="hint">{snap.company.name}</div>
                          <div className="ledger">
                            <div className="ledger-row">
                              <span>Implied / Share</span>
                              <strong>
                                {formatMoney(snapDcf?.impliedPrice, snap.company.currency, 2)}
                              </strong>
                            </div>
                            <div className="ledger-row">
                              <span>Upside</span>
                              <strong
                                className={
                                  snapUpside !== null
                                    ? snapUpside >= 0
                                      ? 'positive-ink'
                                      : 'negative-ink'
                                    : ''
                                }
                              >
                                {snapUpside !== null ? formatPercent(snapUpside, 1) : 'N/A'}
                              </strong>
                            </div>
                          </div>
                          <div className="engine-controls">
                            <button
                              type="button"
                              className="pill-button is-primary"
                              onClick={() => handleOpenSnapshot(snap.id)}
                            >
                              LOAD <ArrowUpRight size={11} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="pill-button"
                              aria-label={`Remove ${snap.company.ticker} snapshot`}
                              onClick={() => removeSnapshot(snap.id)}
                            >
                              REMOVE
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </div>
              </section>
            )}

            <section className="panel">
              <div className="panel-header">
                <h3 className="panel-title">
                  <span className="panel-index">{savedSnapshots.length > 0 ? '03' : '02'}</span>{' '}
                  CROSS-COMPANY &amp; SNAPSHOT MATRIX
                </h3>
                <span className="unit-note">EACH ROW IN ITS OWN REPORTING CURRENCY</span>
              </div>

              {comparisonItems.length === 0 ? (
                <div className="panel-body">
                  <div className="empty-state">
                    No snapshots or benchmark peers pinned yet. Click{' '}
                    <strong>PIN {company.ticker}</strong> above to snapshot the current Studio
                    valuation, or toggle any quick-pin preset peer to compare models side-by-side.
                  </div>
                </div>
              ) : (
                <div className="table-scroll" role="region" aria-label="Saved model comparison" tabIndex={0}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th scope="col">TICKER</th>
                        <th scope="col">CCY</th>
                        <th scope="col">MARKET PRICE</th>
                        <th scope="col">IMPLIED PRICE</th>
                        <th scope="col">UPSIDE %</th>
                        <th scope="col">EV</th>
                        <th scope="col">EQUITY</th>
                        <th scope="col">STAGE-1 CAGR</th>
                        <th scope="col">EBIT MARGIN</th>
                        <th scope="col">WACC</th>
                        <th scope="col">TV / EV %</th>
                        <th scope="col">MKT-IMP. CAGR</th>
                        <th scope="col">ACTIONS</th>
                      </tr>
                    </thead>
                    <tbody>
                      {comparisonItems.map((item) => {
                        const upside = item.dcf?.upside ?? null;
                        const tvPct = item.dcf?.terminalValuePercent ?? null;
                        const impliedCagr = item.dcf?.impliedMarketCAGR ?? null;
                        return (
                          <tr key={item.key}>
                            <td>
                              <button
                                type="button"
                                className="row-action-btn"
                                onClick={() =>
                                  item.kind === 'snapshot'
                                    ? handleOpenSnapshot(item.id)
                                    : item.preset && handleOpenPreset(item.preset)
                                }
                              >
                                <strong>{item.ticker}</strong>
                                <span
                                  className={`badge ${
                                    item.kind === 'snapshot' ? 'badge-positive' : ''
                                  }`}
                                >
                                  {item.kind === 'snapshot'
                                    ? `${item.scenarioLabel}${item.isModified ? ' · EDITED' : ''}`
                                    : 'PRESET'}
                                </span>
                              </button>
                              <div className="hint">{item.name}</div>
                            </td>
                            <td>{item.currency}</td>
                            <td>
                              {item.inputs.currentMarketPrice > 0
                                ? formatMoney(item.inputs.currentMarketPrice, item.currency, 2)
                                : '—'}
                            </td>
                            <td>{formatMoney(item.dcf?.impliedPrice, item.currency, 2)}</td>
                            <td
                              className={
                                upside !== null
                                  ? upside >= 0
                                    ? 'status-text'
                                    : 'negative-text'
                                  : ''
                              }
                            >
                              {upside !== null ? formatPercent(upside, 1) : 'N/A'}
                            </td>
                            <td>
                              {item.dcf
                                ? compactMoney(item.dcf.enterpriseValue, item.currency)
                                : 'N/A'}
                            </td>
                            <td>
                              {item.dcf ? compactMoney(item.dcf.equityValue, item.currency) : 'N/A'}
                            </td>
                            <td>{item.inputs.revenueGrowth.toFixed(1)}%</td>
                            <td>
                              {item.inputs.ebitMargin.toFixed(1)}%
                              <div className="hint">→ {item.inputs.longRunEbitMargin.toFixed(1)}%</div>
                            </td>
                            <td>{item.inputs.wacc.toFixed(2)}%</td>
                            <td className={tvPct !== null && tvPct > 85 ? 'warning-text' : ''}>
                              {tvPct !== null ? `${tvPct.toFixed(1)}%` : 'N/A'}
                            </td>
                            <td>{impliedCagr !== null ? `${impliedCagr.toFixed(2)}%` : 'N/A'}</td>
                            <td>
                              <button
                                type="button"
                                className="pill-button"
                                onClick={() =>
                                  item.kind === 'snapshot'
                                    ? handleOpenSnapshot(item.id)
                                    : item.preset && handleOpenPreset(item.preset)
                                }
                              >
                                LOAD <ArrowUpRight size={11} aria-hidden="true" />
                              </button>{' '}
                              <button
                                type="button"
                                className="pill-button"
                                aria-label={`Remove ${item.ticker}`}
                                onClick={() =>
                                  item.kind === 'snapshot'
                                    ? removeSnapshot(item.id)
                                    : togglePresetPeer(item.id)
                                }
                              >
                                <Trash2 size={11} aria-hidden="true" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}

