import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowDownToLine,
  ChevronDown,
  ClipboardCopy,
  Moon,
  Printer,
  Search,
  Sun,
  LayoutDashboard,
  SlidersHorizontal,
  ChartNoAxesCombined,
  BookOpen,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  MoreHorizontal,
  ShieldCheck
} from 'lucide-react';
import { useValuation } from '../context/ValuationContext';
import { presets } from '../lib/presets';
import { calculateDcf, calculateMonteCarlo } from '../lib/dcf-engine';
import { exportWorkbook, safeFilenamePart, sanitizeCsvValue } from '../lib/xlsx-export';

type NoticeTone = 'positive' | 'warning' | 'negative';
type NoticeState = { text: string; tone: NoticeTone };

const PRIMARY_ROUTES = [
  { to: '/', label: 'Overview', icon: LayoutDashboard },
  { to: '/sandbox', label: 'Valuation studio', icon: SlidersHorizontal },
  { to: '/compare', label: 'Compare models', icon: ChartNoAxesCombined },
  { to: '/methodology', label: 'Methodology', icon: BookOpen }
] as const;

const QUICK_EXTRA_TICKERS = [
  'TCS.NS',
  'RELIANCE.NS',
  'HDFCBANK.NS',
  'INFY.NS',
  'ICICIBANK.NS',
  'SBIN.NS'
] as const;

const SEARCH_EXTRA_TICKERS = [
  ...QUICK_EXTRA_TICKERS,
  'WIPRO.NS',
  'TCS.BO',
  'RELIANCE.BO',
  'GOOGL',
  'AMZN',
  'META'
] as const;

const PRESET_OPTIONS = (() => {
  const seen = new Set<string>();
  const items: Array<{ value: string; label: string }> = [];
  for (const preset of presets) {
    const key = preset.ticker.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ value: preset.ticker, label: `${preset.ticker}: ${preset.name}` });
  }
  for (const ticker of QUICK_EXTRA_TICKERS) {
    const key = ticker.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ value: ticker, label: ticker });
  }
  return items;
})();

const DATALIST_OPTIONS = (() => {
  const seen = new Set<string>();
  const items: Array<{ value: string; label?: string }> = [];
  for (const preset of presets) {
    const key = preset.ticker.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ value: preset.ticker, label: preset.name });
  }
  for (const ticker of SEARCH_EXTRA_TICKERS) {
    const key = ticker.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ value: ticker });
  }
  return items;
})();

function formatAsOfTime(asOf: string): string {
  const date = new Date(asOf);
  if (!Number.isFinite(date.getTime())) return 'LIVE';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function AppShell({ children }: { children: ReactNode }) {
  const {
    company,
    scenarios,
    activeScenario,
    isModified,
    isLoadingCompany,
    loadError,
    lastNotice,
    setActiveScenario,
    resetActiveScenario,
    loadTicker
  } = useValuation();

  const [light, setLight] = useState(() => {
    try {
      return window.localStorage.getItem('valu-theme') !== 'dark';
    } catch {
      return true;
    }
  });
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const [tickerSearch, setTickerSearch] = useState('');
  const [copied, setCopied] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [navCollapsed, setNavCollapsed] = useState(() => {
    try { return window.localStorage.getItem('valu-nav-collapsed') === 'true'; }
    catch { return false; }
  });
  const actionsRef = useRef<HTMLDetailsElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  const navigate = useNavigate();
  const location = useLocation();
  useEffect(() => { setNavOpen(false); }, [location.pathname]);
  useEffect(() => {
    if (!navOpen) return;
    const sidebar = sidebarRef.current;
    const focusable = () => Array.from(sidebar?.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), select:not(:disabled)') ?? [])
      .filter(element => element.getClientRects().length > 0);
    const focusFrame = window.requestAnimationFrame(() => focusable()[0]?.focus());
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setNavOpen(false); menuButtonRef.current?.focus(); }
      if (event.key !== 'Tab') return;
      const items = focusable();
      const first = items[0], last = items[items.length - 1];
      if (!sidebar?.contains(document.activeElement)) { event.preventDefault(); first?.focus(); }
      else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    const media = window.matchMedia('(max-width: 800px)');
    const resize = () => { if (!media.matches) setNavOpen(false); };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', keydown);
    media.addEventListener('change', resize);
    return () => { window.cancelAnimationFrame(focusFrame); document.body.style.overflow = previousOverflow; document.removeEventListener('keydown', keydown); media.removeEventListener('change', resize); };
  }, [navOpen]);
  useEffect(() => {
    const dismiss = (event: PointerEvent) => { if (!actionsRef.current?.contains(event.target as Node) && actionsRef.current) actionsRef.current.open = false; };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && actionsRef.current?.open) { actionsRef.current.open = false; actionsRef.current.querySelector('summary')?.focus(); } };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', escape); };
  }, []);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const printTimerRef = useRef<number | null>(null);
  const prevLastNoticeRef = useRef<string | null>(lastNotice);
  const prevLoadErrorRef = useRef<string | null>(loadError);

  const searchInputId = useId();
  const presetSelectId = useId();
  const datalistId = useId();

  const assumptions = scenarios[activeScenario];
  const result = useMemo(() => calculateDcf(assumptions), [assumptions]);

  const activePresetValue = useMemo(() => {
    if (company.id === 'custom') return 'custom';
    const upper = company.ticker.toUpperCase();
    const match = PRESET_OPTIONS.find((item) => item.value.toUpperCase() === upper);
    return match ? match.value : '';
  }, [company.id, company.ticker]);

  const showNotice = useCallback((text: string, tone: NoticeTone = 'positive', durationMs = 2400) => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
    setNotice({ text, tone });
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice(null);
      noticeTimerRef.current = null;
    }, durationMs);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      if (printTimerRef.current !== null) window.clearTimeout(printTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const themeColor = light ? '#eeede7' : '#191c19';
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'theme-color');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', themeColor);
  }, [light]);

  useEffect(() => {
    try { window.localStorage.setItem('valu-nav-collapsed', String(navCollapsed)); }
    catch { /* Navigation remains usable when storage is unavailable. */ }
  }, [navCollapsed]);

  useEffect(() => {
    const noticeChanged = lastNotice !== prevLastNoticeRef.current;
    const errorChanged = loadError !== prevLoadErrorRef.current;
    prevLastNoticeRef.current = lastNotice;
    prevLoadErrorRef.current = loadError;

    if (!noticeChanged && !errorChanged) return;

    if (loadError && lastNotice) {
      showNotice(lastNotice, 'warning', 3400);
    } else if (loadError) {
      showNotice(loadError.toUpperCase(), 'negative', 3800);
    } else if (lastNotice) {
      showNotice(lastNotice, 'positive', 2200);
    }
  }, [lastNotice, loadError, showNotice]);

  const toggleTheme = useCallback(() => {
    setLight((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('valu-theme', next ? 'light' : 'dark');
      } catch {
        /* Theme changes remain usable when storage is unavailable. */
      }
      return next;
    });
  }, []);

  const doExport = useCallback(async () => {
    try {
      await exportWorkbook({
        company,
        assumptions,
        result,
        monteCarlo: calculateMonteCarlo(assumptions),
        scenario: activeScenario,
        scenarios
      });
      showNotice('XLSX EXPORTED', 'positive', 2000);
    } catch (error) {
      const message =
        error instanceof Error && error.message.trim()
          ? error.message.trim().toUpperCase()
          : 'XLSX EXPORT FAILED';
      showNotice(message, 'negative', 3600);
    }
  }, [activeScenario, assumptions, company, result, scenarios, showNotice]);

  const downloadCsv = useCallback(() => {
    try {
      const distribution = calculateMonteCarlo(assumptions);
      const provenance = company.marketData
        ? isModified
          ? 'LIVE · EDITED'
          : 'LIVE'
        : isModified
          ? 'DEMO · EDITED'
          : 'DEMO';
      const rows: unknown[][] = [
        ['Company', company.name],
        ['Ticker', company.ticker],
        ['Scenario', activeScenario.toUpperCase()],
        ['Currency', company.currency],
        ['Provenance', provenance],
        ['Base Revenue (mm)', assumptions.revenue],
        ['Stage-1 Revenue CAGR (%)', assumptions.revenueGrowth],
        ['Target EBIT Margin (%)', assumptions.ebitMargin],
        ['Long-Run EBIT Margin (%)', assumptions.longRunEbitMargin],
        ['Tax Rate (%)', assumptions.taxRate],
        ['D&A / Revenue (%)', assumptions.daPercent],
        ['CapEx / Revenue (%)', assumptions.capexPercent],
        ['Change in NWC / Incremental Revenue (%)', assumptions.nwcPercent],
        ['WACC (%)', assumptions.wacc],
        ['Terminal Method', assumptions.terminalMethod],
        ['Terminal Growth (%)', assumptions.terminalGrowth],
        ['Exit EV / EBITDA (x)', assumptions.exitMultiple],
        ['RONIC Used (%)', result?.ronicUsed ?? 'N/A'],
        ['Current Market Price', assumptions.currentMarketPrice],
        ['Diluted Shares (mm)', assumptions.shares ?? 'N/A'],
        [],
        ['EV-TO-EQUITY BRIDGE', 'Value'],
        ['PV of Explicit UFCF (mm)', result?.pvExplicitFcf ?? 'N/A'],
        ['Terminal Value Year 10 (mm)', result?.terminalValue ?? 'N/A'],
        ['PV of Terminal Value (mm)', result?.pvTerminalValue ?? 'N/A'],
        ['TV / EV (%)', result?.terminalValuePercent ?? 'N/A'],
        ['Implied Perpetuity Growth (%)', result?.impliedPerpetuityGrowth ?? 'N/A'],
        ['Enterprise Value (mm)', result?.enterpriseValue ?? 'N/A'],
        ['+ Cash (mm)', assumptions.cash],
        ['- Debt (mm)', -assumptions.debt],
        ['Implied Equity Value (mm)', result?.equityValue ?? 'N/A'],
        ['Implied Share Price', result?.impliedPrice ?? 'N/A'],
        ['Upside / Downside (%)', result?.upside ?? 'N/A'],
        ['Market-Implied CAGR (%)', result?.impliedMarketCAGR ?? 'N/A'],
        ['CAGR Spread vs. Case (pp)', result?.cagrSpread ?? 'N/A'],
        ['P(Undervalued) (%)', distribution?.probUndervalued ?? 'N/A'],
        ['Monte Carlo P10', distribution?.p10 ?? 'N/A'],
        ['Monte Carlo P50', distribution?.p50 ?? 'N/A'],
        ['Monte Carlo P90', distribution?.p90 ?? 'N/A'],
        [],
        [
          'Year',
          'Stage',
          'Revenue',
          'Growth (%)',
          'EBIT Margin (%)',
          'EBIT',
          'Taxes',
          'NOPAT',
          'D&A',
          'CapEx',
          'Change in NWC',
          'UFCF',
          'EBITDA',
          'Discount Factor',
          'PV UFCF'
        ],
        ...(result?.projections.map((row) => [
          row.year,
          row.stage,
          row.revenue,
          row.growth,
          row.ebitMargin,
          row.ebit,
          -row.taxes,
          row.nopat,
          row.da,
          -row.capex,
          -row.deltaNwc,
          row.ufcf,
          row.ebitda,
          row.discountFactor,
          row.pvFcf
        ]) ?? [])
      ];

      const csv = rows.map((row) => row.map((cell) => sanitizeCsvValue(cell)).join(',')).join('\r\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${safeFilenamePart(company.ticker)}_${activeScenario.toUpperCase()}_DCF.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      showNotice('CSV EXPORTED', 'positive', 2000);
    } catch (error) {
      const message =
        error instanceof Error && error.message.trim()
          ? error.message.trim().toUpperCase()
          : 'CSV EXPORT FAILED';
      showNotice(message, 'negative', 3400);
    }
  }, [activeScenario, assumptions, company, isModified, result, showNotice]);

  const selectTicker = useCallback(
    async (value: string) => {
      const ticker = value.trim();
      if (!ticker) {
        showNotice('ENTER A TICKER SYMBOL', 'warning', 2200);
        searchInputRef.current?.focus();
        return;
      }
      setTickerSearch(ticker.toUpperCase());
      const outcome = await loadTicker(ticker);
      if (outcome.ok) {
        showNotice(
          ticker.toLowerCase() === 'custom' ? 'CUSTOM BLANK MODEL' : 'LIVE FUNDAMENTALS UPDATED',
          'positive',
          2200
        );
        if (location.pathname !== '/sandbox') navigate('/sandbox');
        return;
      }
      if (outcome.fallbackUsed) {
        showNotice('LIVE DATA UNAVAILABLE · PRESET ASSUMPTIONS', 'warning', 3400);
        if (location.pathname !== '/sandbox') navigate('/sandbox');
        return;
      }
      if (outcome.error) {
        showNotice(outcome.error.toUpperCase(), 'negative', 3800);
      }
    },
    [loadTicker, location.pathname, navigate, showNotice]
  );

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void selectTicker(tickerSearch);
  };

  const copyResearchSnapshot = useCallback(async () => {
    const cases = (['bear', 'base', 'bull'] as const).map((key) => {
      const inputs = scenarios[key];
      const valuation = calculateDcf(inputs);
      const simulation = calculateMonteCarlo(inputs);
      return {
        scenario: key.toUpperCase(),
        assumptions: inputs,
        valuation: valuation
          ? {
              impliedSharePrice: valuation.impliedPrice,
              enterpriseValue: valuation.enterpriseValue,
              equityValue: valuation.equityValue,
              terminalValue: valuation.terminalValue,
              pvExplicitFcf: valuation.pvExplicitFcf,
              pvTerminalValue: valuation.pvTerminalValue,
              terminalValueAsPercentOfEV: valuation.terminalValuePercent,
              impliedPerpetuityGrowth: valuation.impliedPerpetuityGrowth,
              ronicUsed: valuation.ronicUsed,
              marketImpliedCAGR: valuation.impliedMarketCAGR,
              cagrSpread: valuation.cagrSpread,
              tenYearUFCF: valuation.projections.map((row) => ({
                year: row.year,
                revenue: row.revenue,
                ebit: row.ebit,
                ebitda: row.ebitda,
                nopat: row.nopat,
                da: row.da,
                capex: row.capex,
                deltaNwc: row.deltaNwc,
                ufcf: row.ufcf,
                discountFactor: row.discountFactor,
                pvUfcf: row.pvFcf
              }))
            }
          : null,
        monteCarlo: simulation
          ? {
              p10: simulation.p10,
              p50: simulation.p50,
              p90: simulation.p90,
              mean: simulation.mean,
              probUndervalued: simulation.probUndervalued,
              seed: simulation.seed
            }
          : null
      };
    });

    const warnings = [
      !result
        ? 'Valuation invalid: WACC must exceed terminal growth by more than 50 bps and an enabled RONIC override must exceed terminal growth.'
        : null,
      assumptions.shares === null || assumptions.shares <= 0
        ? 'Diluted shares are missing or nonpositive; implied share price and Monte Carlo outputs are N/A.'
        : null,
      result?.terminalValuePercent !== null &&
      result?.terminalValuePercent !== undefined &&
      result.terminalValuePercent > 85
        ? 'Terminal value exceeds 85% of enterprise value.'
        : null,
      result?.impliedPerpetuityGrowth !== null &&
      result?.impliedPerpetuityGrowth !== undefined &&
      result.impliedPerpetuityGrowth > 5
        ? 'Exit multiple implies perpetuity growth above 5%.'
        : null,
      result?.impliedPerpetuityGrowth !== null &&
      result?.impliedPerpetuityGrowth !== undefined &&
      result.impliedPerpetuityGrowth < 0
        ? 'Exit multiple implies negative perpetuity growth.'
        : null,
      company.marketData
        ? null
        : 'No live fundamentals timestamp is attached; baseline inputs reflect preset assumptions.',
      isModified
        ? 'Model assumptions or company metadata were modified locally in this session.'
        : null
    ].filter((warning): warning is string => Boolean(warning));

    const snapshot = {
      company: {
        ticker: company.ticker,
        name: company.name,
        currency: company.currency,
        isModified,
        marketData: company.marketData ?? null
      },
      currentMarketPrice: assumptions.currentMarketPrice,
      activeScenario: activeScenario.toUpperCase(),
      impliedPerpetuityGrowth: result?.impliedPerpetuityGrowth ?? null,
      cases,
      warnings
    };

    const markdown = `# ${company.ticker} DCF Research Snapshot\n\nReview the valuation assumptions, identify key sensitivities and risks, and draft an institutional equity research memo. Separate sourced market facts from model assumptions; do not invent missing data.\n\n## Active Inputs\n\n\`\`\`json\n${JSON.stringify({ ...snapshot.company, currentMarketPrice: snapshot.currentMarketPrice, assumptions }, null, 2)}\n\`\`\`\n\n## Bear / Base / Bull Cases\n\n\`\`\`json\n${JSON.stringify(cases, null, 2)}\n\`\`\`\n\n## Diagnostics\n\n${warnings.length ? warnings.map((warning) => `- ${warning}`).join('\n') : '- No model guardrail warnings.'}\n\n## Full Snapshot JSON\n\n\`\`\`json\n${JSON.stringify(snapshot, null, 2)}\n\`\`\`\n`;

    let didCopy = false;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(markdown);
        didCopy = true;
      } catch {
        didCopy = false;
      }
    }

    if (!didCopy) {
      const temporary = document.createElement('textarea');
      temporary.value = markdown;
      temporary.className = 'sr-only';
      temporary.setAttribute('readonly', '');
      temporary.setAttribute('aria-hidden', 'true');
      document.body.appendChild(temporary);
      temporary.focus();
      temporary.select();
      temporary.setSelectionRange(0, markdown.length);
      try {
        didCopy = document.execCommand('copy');
      } catch {
        didCopy = false;
      } finally {
        temporary.remove();
      }
    }

    if (!didCopy) {
      showNotice('CLIPBOARD COPY FAILED · CHECK BROWSER PERMISSIONS', 'negative', 3200);
      return;
    }

    setCopied(true);
    if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copiedTimerRef.current = null;
    }, 1600);
    showNotice('RESEARCH SNAPSHOT COPIED', 'positive', 1800);
  }, [activeScenario, assumptions, company, isModified, result, scenarios, showNotice]);

  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      const target = event.target;
      if (target instanceof HTMLElement) {
        if (
          target.isContentEditable ||
          /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(target.tagName) ||
          target.closest('button, a, select, input, textarea, [role="slider"]') !== null
        ) {
          return;
        }
      }

      const key = event.key.toLowerCase();
      if (event.altKey && !event.metaKey && !event.ctrlKey && (key === 't' || event.code === 'KeyT')) {
        event.preventDefault();
        toggleTheme();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && !event.altKey && key === 'e') {
        event.preventDefault();
        if (event.shiftKey) downloadCsv();
        else void doExport();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      const scenarioByShortcut = { '1': 'bear', '2': 'base', '3': 'bull' } as const;
      if (key === '1' || key === '2' || key === '3') {
        setActiveScenario(scenarioByShortcut[key]);
      } else if (key === 'r') {
        resetActiveScenario();
        showNotice(`${activeScenario.toUpperCase()} CASE RESET TO BASELINE`, 'warning', 2000);
      } else if (key === 'e') {
        if (event.shiftKey) downloadCsv();
        else void doExport();
      } else if (key === '/') {
        event.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    }

    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [activeScenario, doExport, downloadCsv, resetActiveScenario, setActiveScenario, showNotice, toggleTheme]);

  const handlePrint = () => {
    if (location.pathname !== '/sandbox') {
      navigate('/sandbox');
      if (printTimerRef.current !== null) window.clearTimeout(printTimerRef.current);
      printTimerRef.current = window.setTimeout(() => {
        printTimerRef.current = null;
        window.print();
      }, 150);
      return;
    }
    window.print();
  };

  let liveBadgeClass = 'live-badge';
  let liveBadgeText = 'Preset data';
  let liveBadgeTitle = 'Using baseline local preset assumptions';

  if (isLoadingCompany) {
    liveBadgeClass = 'live-badge is-loading';
    liveBadgeText = 'Updating data';
    liveBadgeTitle = 'Fetching live market fundamentals';
  } else if (company.marketData && isModified) {
    liveBadgeClass = 'live-badge is-modified';
    liveBadgeText = 'Live · edited';
    liveBadgeTitle = 'Live fundamentals with local session edits';
  } else if (company.marketData) {
    liveBadgeClass = 'live-badge';
    liveBadgeText = `Live · ${formatAsOfTime(company.marketData.asOf)}`;
    liveBadgeTitle = `Live market data timestamp (${company.marketData.asOf})`;
  } else if (isModified) {
    liveBadgeClass = 'live-badge is-modified';
    liveBadgeText = 'Preset · edited';
    liveBadgeTitle = 'Baseline preset with local session edits';
  } else {
    liveBadgeClass = 'live-badge is-demo';
  }

  const isStudioRoute = location.pathname === '/sandbox';

  return (
    <div
      className={`valu-app workspace-app${isStudioRoute ? ' is-studio' : ''}${navOpen ? ' nav-open' : ''}${navCollapsed ? ' nav-collapsed' : ''}`}
      data-theme={light ? 'light' : 'dark'}
    >
      <a className="skip-link" href="#workspace-content">Skip to content</a>
      {navOpen && <button className="nav-backdrop" aria-label="Close navigation" onClick={() => setNavOpen(false)} />}
      <aside ref={sidebarRef} className="workspace-sidebar" id="workspace-navigation" aria-label="Workspace navigation">
        <div className="sidebar-heading">
          <NavLink className="brand" to="/" aria-label="VALU.SH home">
            <span className="brand-symbol"><ChartNoAxesCombined size={21} aria-hidden="true" /></span>
            <span className="brand-name">VALU<span className="brand-dot">.</span>SH</span>
          </NavLink>
          <button type="button" className="desktop-nav-toggle icon-button" aria-label={navCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!navCollapsed} title={navCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={() => setNavCollapsed(value => !value)}>
            {navCollapsed ? <PanelLeftOpen size={17} aria-hidden="true" /> : <PanelLeftClose size={17} aria-hidden="true" />}
          </button>
          <button className="mobile-nav-close icon-button" aria-label="Close navigation" onClick={() => { setNavOpen(false); menuButtonRef.current?.focus(); }}><PanelLeftClose size={20} aria-hidden="true" /></button>
        </div>
        <div className="sidebar-section-label">Workspace</div>
        <nav className="workspace-nav" aria-label="Primary sections">
          {PRIMARY_ROUTES.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end
              aria-label={item.label}
              title={item.label}
              className={({ isActive }) => `workspace-nav-link${isActive ? ' is-active' : ''}`}
            >
              <item.icon size={19} strokeWidth={1.8} aria-hidden="true" /><span>{item.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-section-label">Active model</div>
        <div className="sidebar-model">
          <span className="company-monogram">{company.ticker.slice(0, 1)}</span>
          <div><strong>{company.ticker}</strong><span>{company.name}</span></div>
        </div>
        <div className="preset-control sidebar-preset">
          <label htmlFor={presetSelectId} className="sr-only">Quick-select company preset</label>
          <select id={presetSelectId} value={activePresetValue} disabled={isLoadingCompany} onChange={(event) => { if (event.target.value) void selectTicker(event.target.value); }}>
            <option value="">Select a company</option>
            {PRESET_OPTIONS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
            <option value="custom">Custom blank model</option>
          </select>
          <ChevronDown size={14} aria-hidden="true" />
        </div>
        <div className="sidebar-bottom">
          <button type="button" className="sidebar-theme" aria-pressed={light} aria-label={light ? 'Switch to dark theme' : 'Switch to light theme'} title="Toggle theme (Alt+T)" onClick={toggleTheme}>
            {light ? <Moon size={18} /> : <Sun size={18} />}<span>{light ? 'Dark appearance' : 'Light appearance'}</span><kbd>Alt T</kbd>
          </button>
          <div className="local-status"><ShieldCheck size={15} aria-hidden="true" /><span>Models saved on this device</span></div>
        </div>
      </aside>
      <header className="workspace-topbar">
        <button ref={menuButtonRef} className="mobile-menu icon-button" aria-label="Open navigation" aria-expanded={navOpen} aria-controls="workspace-navigation" onClick={() => setNavOpen(!navOpen)}><Menu size={21} /></button>
        <div className="workspace-breadcrumb"><span>Workspace</span><span className="breadcrumb-divider">/</span><strong>{PRIMARY_ROUTES.find(route => route.to === location.pathname)?.label ?? 'Overview'}</strong></div>
        <div className="workspace-top-actions">
          <form className="ticker-control" role="search" onSubmit={handleSearchSubmit}>
            <label htmlFor={searchInputId} className="sr-only">
              Search ticker symbol
            </label>
            <input
              id={searchInputId}
              ref={searchInputRef}
              type="text"
              value={tickerSearch}
              disabled={isLoadingCompany}
              onChange={(event) => setTickerSearch(event.target.value)}
              list={datalistId}
              placeholder="Search ticker, e.g. AAPL"
              autoComplete="off"
              spellCheck={false}
            />
            <datalist id={datalistId}>
              {DATALIST_OPTIONS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label ?? item.value}
                </option>
              ))}
            </datalist>
            <button
              type="submit"
              disabled={isLoadingCompany}
              aria-label={isLoadingCompany ? 'Loading ticker fundamentals' : 'Load ticker'}
              title={isLoadingCompany ? 'Loading fundamentals...' : 'Load ticker (Enter)'}
            >
              <Search size={17} aria-hidden="true" />
            </button>
          </form>

          <span className={liveBadgeClass} title={liveBadgeTitle} aria-live="polite">
            {liveBadgeText}
          </span>
          <details className="workspace-more" ref={actionsRef}>
            <summary className="icon-button" aria-label="More report actions"><MoreHorizontal size={20} /></summary>
            <div className="workspace-more-menu">
            <button
              type="button"
              className="command-button"
              onClick={() => { if (actionsRef.current) actionsRef.current.open = false; void copyResearchSnapshot(); }}
              title="Copy structured JSON + Markdown valuation memo for AI review"
            >
              <ClipboardCopy size={16} aria-hidden="true" />
              {copied ? 'Copied' : 'Copy research snapshot'}
            </button>
            <button
              type="button"
              className="command-button"
              onClick={() => { if (actionsRef.current) actionsRef.current.open = false; handlePrint(); }}
              title="Print Studio report or save as PDF"
            >
              <Printer size={16} aria-hidden="true" />
              Print / save PDF
            </button>
            <button type="button" className="command-button" onClick={() => { if (actionsRef.current) actionsRef.current.open = false; downloadCsv(); }}><ArrowDownToLine size={16} />Export CSV</button>
            </div>
          </details>
            <button
              type="button"
              title="Click to download XLSX · Shift-click for CSV"
              aria-label="Export model"
              className="command-button export-button"
              onClick={(event) => {
                if (event.shiftKey) downloadCsv();
                else void doExport();
              }}
            >
              <ArrowDownToLine size={16} aria-hidden="true" /> <span>Export model</span>
            </button>
        </div>
      </header>

      <main className="app-main" id="workspace-content" tabIndex={-1}>{children}</main>

      {notice && (
        <div
          className={`system-notice is-${notice.tone}`}
          role={notice.tone === 'negative' ? 'alert' : 'status'}
          aria-live={notice.tone === 'negative' ? 'assertive' : 'polite'}
        >
          {notice.text}
        </div>
      )}
    </div>
  );
}
