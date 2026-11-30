import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Search, SlidersHorizontal, Bookmark, ChartNoAxesCombined, Scale, Wallet, Info } from 'lucide-react';
import { calculateDcf, type ScenarioKey } from '../lib/dcf-engine';
import { compactMoney, formatMoney, formatPercent } from '../lib/format';
import { presets, type CompanyPreset } from '../lib/presets';
import { useValuation } from '../context/ValuationContext';
import { ForecastChart } from '../components/ForecastChart';

export function HomePage() {
  const { company, scenarios, activeScenario, isModified, isLoadingCompany, savedSnapshots, chooseCompany, chooseCustom, loadTicker, setActiveScenario } = useValuation();
  const navigate = useNavigate();
  const [filter, setFilter] = useState('');
  const [market, setMarket] = useState('all');
  const activeInputs = scenarios[activeScenario];
  const activeDcf = useMemo(() => calculateDcf(activeInputs), [activeInputs]);
  const cases = useMemo(() => (['bear', 'base', 'bull'] as ScenarioKey[]).map(key => ({ key, result: calculateDcf(scenarios[key]) })), [scenarios]);
  const maxCasePrice = Math.max(1, ...cases.map(item => item.result?.impliedPrice ?? 0));
  const companies = presets.some(item => item.id === company.id) ? presets : [company, ...presets];
  const visibleCompanies = companies.filter(item => (market === 'all' || item.currency === market) && `${item.ticker} ${item.name}`.toLowerCase().includes(filter.toLowerCase()));
  const provenance = isLoadingCompany ? 'Updating fundamentals' : company.marketData ? 'Live fundamentals' : 'Illustrative preset';

  function launchPreset(preset: CompanyPreset) {
    const isActive = preset.id === company.id;
    if (!isActive) chooseCompany(preset);
    navigate('/sandbox');
    if (!isActive || (!company.marketData && !isModified && presets.some(item => item.id === preset.id))) {
      void loadTicker(isActive ? company.ticker : preset.ticker);
    }
  }

  return (
    <div className="overview-page">
      <div className="overview-heading">
        <div><div className="section-kicker">YOUR INVESTMENT WORKSPACE</div><h1>See the value.<br className="mobile-break" /> <em>Know the drivers.</em></h1><p>A clearer view of your companies, assumptions, and investment thesis.</p></div>
        <button className="primary-button" onClick={() => { chooseCustom(); navigate('/sandbox'); }}><Plus size={18} />New valuation</button>
      </div>
      <div className="overview-metrics" aria-label="Active valuation metrics">
        <section className="metric-card metric-featured"><div className="metric-heading"><span>Intrinsic value / share</span><ChartNoAxesCombined size={18} /></div><strong>{formatMoney(activeDcf?.impliedPrice, company.currency, 2)}</strong><div className="metric-foot"><span className={`delta-pill ${(activeDcf?.upside ?? 0) < 0 ? 'is-negative' : ''}`}>{formatPercent(activeDcf?.upside, 1)}</span><span>vs. market price</span></div></section>
        <section className="metric-card"><div className="metric-heading"><span>Market price</span><Wallet size={18} /></div><strong>{formatMoney(activeInputs.currentMarketPrice, company.currency, 2)}</strong><div className="metric-foot"><span>{company.ticker}</span><span className="metric-divider">·</span><span>{provenance}</span></div></section>
        <section className="metric-card"><div className="metric-heading"><span>Enterprise value</span><Scale size={18} /></div><strong>{activeDcf ? compactMoney(activeDcf.enterpriseValue, company.currency) : 'N/A'}</strong><div className="metric-foot"><span className="case-text">{activeScenario} case</span><span className="metric-divider">·</span><span>10-year DCF</span></div></section>
        <section className="metric-card"><div className="metric-heading"><span>Saved snapshots</span><Bookmark size={18} /></div><strong>{String(savedSnapshots.length).padStart(2, '0')}</strong><div className="metric-foot"><button className="text-button" onClick={() => navigate('/compare')}>Review your models</button><span>On this device</span></div></section>
      </div>
      <div className="overview-analysis">
        <section className="forecast-panel">
          <div className="overview-panel-heading"><div><h2>Growth, in perspective</h2><p>{company.ticker} · Your 10-year operating forecast</p></div><span className="soft-badge">{activeScenario} case</span></div>
          {activeDcf ? <ForecastChart projections={activeDcf.projections} currency={company.currency} baseYear={company.baseYear ?? new Date().getFullYear() - 1} /> : <div className="empty-state">Update your assumptions in the Studio to see the forecast.</div>}
        </section>
        <section className="active-model-panel">
          <div className="overview-panel-heading"><h2>Active valuation</h2><SlidersHorizontal size={18} /></div>
          <div className="active-company"><span className="company-monogram large">{company.ticker.slice(0, 1)}</span><div><h3>{company.name}</h3><span>{company.ticker} <span className="metric-divider">/</span> {company.currency}</span></div></div>
          <div className="model-provenance"><span>{provenance}{isModified ? ' · edited' : ''}</span><span>{activeInputs.terminalMethod}</span></div>
          <div className="scenario-comparison" aria-label="Select valuation scenario">
            {cases.map(({ key, result }) => <button key={key} className={`scenario-preview ${key}${activeScenario === key ? ' is-selected' : ''}`} onClick={() => setActiveScenario(key)} aria-pressed={activeScenario === key}>
              <span className="scenario-preview-label">{key}<span>{formatMoney(result?.impliedPrice, company.currency, 2)}</span></span>
              <span className="scenario-preview-track"><span style={{ width: `${Math.max(0, (result?.impliedPrice ?? 0) / maxCasePrice * 100)}%` }} /></span>
            </button>)}
          </div>
          <button className="secondary-button model-open" onClick={() => launchPreset(company)}><SlidersHorizontal size={16} />Open valuation studio</button>
        </section>
      </div>
      <section className="coverage-panel" aria-label="Company coverage">
        <div className="overview-panel-heading"><div><h2>Your valuation universe <span className="count-badge">{companies.length}</span></h2><p>Start with a company. Make the assumptions your own.</p></div><label className="coverage-search"><Search size={16} /><input aria-label="Filter companies" placeholder="Find a company..." value={filter} onChange={event => setFilter(event.target.value)} /></label></div>
        <div className="coverage-toolbar"><div className="market-tabs" aria-label="Filter by currency">{[{ value: 'all', label: 'All companies' }, { value: 'USD', label: 'USD' }, { value: 'INR', label: 'INR' }].map(item => <button key={item.value} aria-pressed={market === item.value} className={market === item.value ? 'is-active' : ''} onClick={() => setMarket(item.value)}>{item.label}</button>)}</div><span className="secondary-meta">Values in company currency</span></div>
        <div className="table-scroll" role="region" aria-label="Company valuations" tabIndex={0}><table className="coverage-table"><thead><tr><th scope="col">Company</th><th scope="col">Market price</th><th scope="col">Intrinsic value</th><th scope="col">Upside / downside</th><th scope="col">Revenue growth</th><th scope="col">Model</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead><tbody>
          {visibleCompanies.map(item => {
            const isActive = company.id === item.id;
            const inputs = isActive ? activeInputs : item.assumptions;
            const valuation = calculateDcf(inputs);
            return <tr key={item.id} className={isActive ? 'is-active' : ''}>
              <td><button className="coverage-company" disabled={isLoadingCompany} onClick={() => launchPreset(item)}><span className={`company-monogram company-${item.id}`}>{item.ticker.slice(0, 1)}</span><span><strong>{isActive ? company.name : item.name}</strong><small>{item.ticker} <span>· {item.currency}</span></small></span></button></td>
              <td>{formatMoney(inputs.currentMarketPrice, item.currency, 2)}</td><td className="intrinsic-cell">{formatMoney(valuation?.impliedPrice, item.currency, 2)}</td><td><span className={`delta-pill ${(valuation?.upside ?? 0) < 0 ? 'is-negative' : ''}`}>{formatPercent(valuation?.upside, 1)}</span></td><td>{inputs.revenueGrowth.toFixed(1)}%</td><td><span className={`soft-badge ${isActive ? 'is-accent' : ''}`}>{isActive ? `${activeScenario} · active` : 'Preset'}</span></td><td><button className="table-open" aria-label={`Open ${item.ticker} in Studio`} disabled={isLoadingCompany} onClick={() => launchPreset(item)}>Open</button></td>
            </tr>;
          })}
        </tbody></table></div>
        {!visibleCompanies.length && <div className="empty-state">No companies match your filter. Try another name or currency.</div>}
        <div className="coverage-footnote"><Info size={15} aria-hidden="true" /><span>Presets are illustrative. Opening a new company requests live fundamentals; your assumptions remain editable.</span></div>
      </section>
      <footer className="workspace-page-footer"><span>VALU.SH <span className="metric-divider">/</span> Built for thoughtful investing.</span><span>DCF estimates depend on your assumptions.</span></footer>
    </div>
  );
}
