import {
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { DistributionStrip } from '../components/DistributionStrip';
import { TrajectoryChart } from '../components/TrajectoryChart';
import { WaterfallBridge } from '../components/WaterfallBridge';
import { useValuation } from '../context/ValuationContext';
import {
  calculateDcf,
  calculateExitSensitivity,
  calculateMonteCarlo,
  calculateSensitivity,
  calculateWacc,
  sensitivityAxis,
  type DCFInputs,
  type ScenarioKey,
} from '../lib/dcf-engine';
import {
  compactMoney,
  formatAccounting,
  formatMoney,
  formatNumber,
  formatPercent,
  type CurrencyCode,
} from '../lib/format';
import { parseSnapshot, serializeSnapshot } from '../lib/company-loader';

const SUPPORTED_CURRENCIES: readonly CurrencyCode[] = ['USD', 'INR', 'EUR', 'GBP', 'JPY', 'CAD', 'AUD', 'CHF'];
const INCOMPLETE_NUMBER_TOKENS = new Set(['', '-', '+', '.', '-.', '+.']);
const STRICT_NUMBER_RE = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;

function parseNumericDraft(
  raw: string,
  min: number,
  max: number,
  options: { nullable?: boolean; requirePositive?: boolean } = {}
): { state: 'empty' | 'incomplete' | 'valid' | 'error'; value: number | null; error: string | null } {
  const cleaned = raw.replace(/,/g, '').trim();
  if (cleaned === '') {
    if (options.nullable) return { state: 'empty', value: null, error: null };
    return { state: 'error', value: null, error: 'Enter a numeric value.' };
  }
  if (INCOMPLETE_NUMBER_TOKENS.has(cleaned)) {
    if (cleaned.startsWith('-') && min >= 0) {
      return { state: 'error', value: null, error: `Must be ≥ ${min}.` };
    }
    return { state: 'incomplete', value: null, error: null };
  }
  if (!STRICT_NUMBER_RE.test(cleaned)) {
    return { state: 'error', value: null, error: 'Invalid numeric format.' };
  }
  const num = Number(cleaned);
  if (!Number.isFinite(num)) {
    return { state: 'error', value: null, error: 'Value must be finite.' };
  }
  if (options.requirePositive && num <= 0) {
    return {
      state: 'error',
      value: num,
      error: options.nullable ? 'Must be > 0 or blank for N/A.' : 'Must be > 0.',
    };
  }
  if (num < min || num > max) {
    return {
      state: 'error',
      value: num,
      error: `Range: ${min.toLocaleString('en-US')} to ${max.toLocaleString('en-US')}.`,
    };
  }
  return { state: 'valid', value: num, error: null };
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function TickSlider({
  label,
  value,
  min,
  max,
  step = 0.1,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  format: (n: number) => string;
  onChange: (n: number) => void;
}) {
  const sliderRef = useRef<HTMLDivElement>(null);
  const inputId = useId();
  const errorId = useId();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => format(value));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!editing) {
      setDraft(format(value));
      setError(null);
    }
  }, [value, editing, format]);

  const percent = clamp(((value - min) / (max - min || 1)) * 100, 0, 100);

  function seek(clientX: number) {
    const rect = sliderRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
    const snapped = Number((Math.round((min + ratio * (max - min)) / step) * step).toFixed(4));
    setError(null);
    onChange(clamp(snapped, min, max));
  }

  function sliderPointerDown(event: PointerEvent<HTMLDivElement>) {
    event.currentTarget.setPointerCapture(event.pointerId);
    seek(event.clientX);
  }

  function sliderKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const delta = step * (event.shiftKey ? 5 : 1);
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      event.preventDefault();
      onChange(clamp(Number((value + delta).toFixed(4)), min, max));
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      event.preventDefault();
      onChange(clamp(Number((value - delta).toFixed(4)), min, max));
    } else if (event.key === 'Home') {
      event.preventDefault();
      onChange(min);
    } else if (event.key === 'End') {
      event.preventDefault();
      onChange(max);
    }
  }

  function handleFocus(event: FocusEvent<HTMLInputElement>) {
    setEditing(true);
    setError(null);
    setDraft(String(Number(value.toFixed(4))));
    event.currentTarget.select();
  }

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const nextRaw = event.target.value;
    setDraft(nextRaw);
    const parsed = parseNumericDraft(nextRaw, min, max);
    if (parsed.state === 'valid' && parsed.value !== null) {
      setError(null);
      onChange(parsed.value);
    } else if (parsed.state === 'incomplete') {
      setError(null);
    } else {
      setError(parsed.error);
    }
  }

  function commit() {
    const parsed = parseNumericDraft(draft, min, max);
    if (parsed.state === 'valid' && parsed.value !== null) {
      onChange(parsed.value);
      setDraft(format(parsed.value));
    } else if (parsed.value !== null && Number.isFinite(parsed.value)) {
      const clamped = clamp(parsed.value, min, max);
      onChange(clamped);
      setDraft(format(clamped));
    } else {
      setDraft(format(value));
    }
    setError(null);
    setEditing(false);
  }

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const delta = step * (event.shiftKey ? 5 : 1) * (event.key === 'ArrowUp' ? 1 : -1);
      const next = clamp(Number((value + delta).toFixed(4)), min, max);
      onChange(next);
      setDraft(String(next));
      setError(null);
    } else if (event.key === 'Enter') {
      event.currentTarget.blur();
    } else if (event.key === 'Escape') {
      setDraft(format(value));
      setError(null);
      setEditing(false);
      event.currentTarget.blur();
    }
  }

  return (
    <div className="field-row">
      <div className="field-top">
        <label className="field-name" htmlFor={inputId}>
          {label}
        </label>
        <input
          id={inputId}
          aria-label={`${label} value`}
          aria-invalid={error !== null}
          aria-describedby={error ? errorId : undefined}
          className={`field-value ${error ? 'is-invalid' : ''}`}
          type="text"
          inputMode="decimal"
          value={draft}
          onFocus={handleFocus}
          onChange={handleChange}
          onBlur={commit}
          onKeyDown={handleInputKeyDown}
        />
      </div>
      <div
        ref={sliderRef}
        className="tick-slider"
        role="slider"
        tabIndex={0}
        aria-label={`${label} slider`}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={format(value)}
        onPointerDown={sliderPointerDown}
        onPointerMove={event => event.buttons === 1 && seek(event.clientX)}
        onKeyDown={sliderKeyDown}
      >
        <span className="tick-track" />
        <span className="tick-fill" style={{ width: `${percent}%` }} />
        <span className="tick-thumb" style={{ left: `${percent}%` }} />
      </div>
      {error && (
        <div id={errorId} className="field-error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

function NumericField({
  label,
  value,
  currency,
  min = 0,
  max = 1e12,
  digits = 0,
  nullable = false,
  requirePositive = false,
  placeholder,
  onChange,
}: {
  label: string;
  value: number | null;
  currency: CurrencyCode;
  min?: number;
  max?: number;
  digits?: number;
  nullable?: boolean;
  requirePositive?: boolean;
  placeholder?: string;
  onChange: (value: number | null) => void;
}) {
  const inputId = useId();
  const errorId = useId();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => (value === null ? '' : formatNumber(value, currency, digits)));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!editing) {
      setDraft(value === null ? '' : formatNumber(value, currency, digits));
      setError(null);
    }
  }, [value, currency, digits, editing]);

  function handleFocus(event: FocusEvent<HTMLInputElement>) {
    setEditing(true);
    setError(null);
    setDraft(value === null ? '' : String(value));
    event.currentTarget.select();
  }

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const nextRaw = event.target.value;
    setDraft(nextRaw);
    const parsed = parseNumericDraft(nextRaw, min, max, { nullable, requirePositive });
    if (parsed.state === 'empty' && nullable) {
      setError(null);
      onChange(null);
    } else if (parsed.state === 'valid' && parsed.value !== null) {
      setError(null);
      onChange(parsed.value);
    } else if (parsed.state === 'incomplete') {
      setError(null);
    } else {
      setError(parsed.error);
    }
  }

  function commit() {
    const parsed = parseNumericDraft(draft, min, max, { nullable, requirePositive });
    if (parsed.state === 'empty' && nullable) {
      onChange(null);
      setDraft('');
    } else if (parsed.state === 'valid' && parsed.value !== null) {
      onChange(parsed.value);
      setDraft(formatNumber(parsed.value, currency, digits));
    } else if (parsed.value !== null && Number.isFinite(parsed.value) && !(requirePositive && parsed.value <= 0)) {
      const clamped = clamp(parsed.value, min, max);
      onChange(clamped);
      setDraft(formatNumber(clamped, currency, digits));
    } else {
      setDraft(value === null ? '' : formatNumber(value, currency, digits));
    }
    setError(null);
    setEditing(false);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.currentTarget.blur();
    } else if (event.key === 'Escape') {
      setDraft(value === null ? '' : formatNumber(value, currency, digits));
      setError(null);
      setEditing(false);
      event.currentTarget.blur();
    }
  }

  return (
    <div className="field-row">
      <div className="field-top">
        <label className="field-name" htmlFor={inputId}>
          {label}
        </label>
        <input
          id={inputId}
          aria-label={`${label} value`}
          aria-invalid={error !== null}
          aria-describedby={error ? errorId : undefined}
          className={`field-value ${error ? 'is-invalid' : ''}`}
          type="text"
          inputMode="decimal"
          placeholder={placeholder}
          value={draft}
          onFocus={handleFocus}
          onChange={handleChange}
          onBlur={commit}
          onKeyDown={handleKeyDown}
        />
      </div>
      {error && (
        <div id={errorId} className="field-error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

function ScenarioStrip({
  active,
  onChange,
}: {
  active: ScenarioKey;
  onChange: (key: ScenarioKey) => void;
}) {
  const items: { key: ScenarioKey; label: string }[] = [
    { key: 'bear', label: '[1] BEAR' },
    { key: 'base', label: '[2] BASE' },
    { key: 'bull', label: '[3] BULL' },
  ];

  return (
    <div className="scenario-strip" role="group" aria-label="Valuation scenarios">
      {items.map(item => (
        <button
          key={item.key}
          type="button"
          className={`scenario-cell ${active === item.key ? 'is-active' : ''}`}
          aria-pressed={active === item.key}
          onClick={() => onChange(item.key)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

type ValuationFieldItem = {
  label: string;
  fullLabel: string;
  low: number;
  high: number;
};

function ValuationField({
  items,
  current,
  currency,
}: {
  items: ValuationFieldItem[];
  current: number | null;
  currency: CurrencyCode;
}) {
  const values = items
    .flatMap(item => [item.low, item.high])
    .concat(current !== null && current > 0 ? [current] : [])
    .filter(Number.isFinite);

  if (!values.length) {
    return <div className="empty-state">No per-share valuation ranges available.</div>;
  }

  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const padding = Math.max((rawMax - rawMin) * 0.1, Math.abs(rawMax) * 0.08, 1);
  const min = Math.max(0, rawMin - padding);
  const max = rawMax + padding;
  const span = Math.max(max - min, 1);
  const pos = (value: number) => clamp(((value - min) / span) * 100, 0, 100);

  const currentPos = current !== null && current > 0 ? pos(current) : null;
  const refBadgeStyle =
    currentPos === null
      ? undefined
      : currentPos <= 18
        ? { left: 0, transform: 'translateX(0)' }
        : currentPos >= 82
          ? { left: 'auto', right: 0, transform: 'translateX(0)' }
          : undefined;

  return (
    <div className="football">
      <div className="football-axis">
        {[0, 0.25, 0.5, 0.75, 1].map(ratio => (
          <span key={ratio} style={{ left: `${ratio * 100}%` }}>
            {formatNumber(min + span * ratio, currency, 0)}
          </span>
        ))}
      </div>
      <div className="football-body">
        <div className="football-labels">
          {items.map(item => (
            <span key={item.label} className="football-label" title={item.fullLabel}>
              {item.label}
            </span>
          ))}
        </div>
        <div className="football-plot">
          {currentPos !== null && current !== null && (
            <span className="football-reference-global" style={{ left: `${currentPos}%` }}>
              <span className="football-ref-top" style={refBadgeStyle}>
                {formatMoney(current, currency, 2)} CURRENT
              </span>
              <span className="football-ref-bottom" style={refBadgeStyle}>
                CURRENT
              </span>
            </span>
          )}
          {items.map(item => {
            const low = pos(Math.min(item.low, item.high));
            const high = pos(Math.max(item.low, item.high));
            const mid = (low + high) / 2;
            const midPrice = (item.low + item.high) / 2;
            const tooltip = `${item.fullLabel}: Low ${formatMoney(item.low, currency, 2)} · Mid ${formatMoney(midPrice, currency, 2)} · High ${formatMoney(item.high, currency, 2)}`;

            return (
              <div
                key={item.label}
                className="football-plot-row"
                tabIndex={0}
                role="img"
                title={tooltip}
                aria-label={tooltip}
              >
                <span
                  className="football-range"
                  style={{ left: `${low}%`, width: `${Math.max(1.5, high - low)}%` }}
                />
                <span
                  className="football-wire"
                  style={{ left: `${low}%`, width: `${Math.max(1.5, high - low)}%` }}
                />
                <span className="football-node" style={{ left: `${low}%` }} />
                <span className="football-node" style={{ left: `${high}%` }} />
                <span className="football-mid" style={{ left: `${mid}%` }} />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function compactCellPrice(price: number, currency: CurrencyCode): string {
  const abs = Math.abs(price);
  const digits = abs >= 1000 ? 0 : abs >= 100 ? 1 : 2;
  return formatNumber(price, currency, digits);
}

export function SandboxPage() {
  const {
    company,
    scenarios,
    activeScenario,
    isModified,
    isLoadingCompany,
    loadError,
    setActiveScenario,
    updateAssumption,
    updateCompanyMeta,
    resetActiveScenario,
    chooseCompany,
    clearStatus,
    pinSnapshot,
  } = useValuation();

  const a = scenarios[activeScenario];

  // Accordions & rail UI state
  const [openOperating, setOpenOperating] = useState(true);
  const [mobileControls, setMobileControls] = useState(false);
  const [openCostOfCapital, setOpenCostOfCapital] = useState(true);
  const [showCapm, setShowCapm] = useState(false);
  const [openTerminal, setOpenTerminal] = useState(true);
  const [openSimulation, setOpenSimulation] = useState(false);
  const [showMetaEditor, setShowMetaEditor] = useState(() => company.id === 'custom');

  // Custom metadata buffered drafts
  const [tickerDraft, setTickerDraft] = useState(company.ticker);
  const [nameDraft, setNameDraft] = useState(company.name);

  useEffect(() => {
    setTickerDraft(company.ticker);
    setNameDraft(company.name);
    if (company.id === 'custom') {
      setShowMetaEditor(true);
    }
  }, [company.id, company.ticker, company.name]);

  // Tier 2 Workspace tabs & schedule options
  const [workspaceTab, setWorkspaceTab] = useState<'schedule' | 'visuals'>('visuals');
  const [scheduleYears, setScheduleYears] = useState<5 | 10>(5);
  const [scheduleDensity, setScheduleDensity] = useState<'compact' | 'full'>('compact');

  // Rail snapshot feedback & timer cleanup
  const [snapshotNotice, setSnapshotNotice] = useState('');
  const noticeTimerRef = useRef<number | null>(null);
  const snapshotInputRef = useRef<HTMLInputElement>(null);

  function showNotice(text: string, duration = 2200) {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    setSnapshotNotice(text);
    noticeTimerRef.current = window.setTimeout(() => {
      setSnapshotNotice('');
      noticeTimerRef.current = null;
    }, duration);
  }

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const set = <K extends keyof DCFInputs>(key: K, value: DCFInputs[K]) => {
    updateAssumption(key, value);
  };

  function exportSnapshot() {
    const blob = new Blob([JSON.stringify(serializeSnapshot(company, a), null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${company.ticker}_${activeScenario.toUpperCase()}_snapshot.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    showNotice('SNAPSHOT EXPORTED', 1800);
  }

  async function importSnapshot(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      chooseCompany(parseSnapshot(await file.text()));
      showNotice('SNAPSHOT LOADED', 2000);
    } catch (error) {
      showNotice(`IMPORT FAILED · ${error instanceof Error ? error.message : 'INVALID JSON'}`, 3200);
    }
    event.target.value = '';
  }

  // Core DCF & Monte Carlo computations
  const result = useMemo(() => calculateDcf(a), [a]);
  const deferredInputs = useDeferredValue(a);
  const monteCarlo = useMemo(() => calculateMonteCarlo(deferredInputs), [deferredInputs]);
  const waccEstimate = useMemo(() => calculateWacc(a), [a]);

  // Sensitivity grids (Value Driver & Exit Multiple)
  const waccAxis = useMemo(() => sensitivityAxis(a.wacc, 1, 5, 20), [a.wacc]);
  const growthAxis = useMemo(() => sensitivityAxis(a.terminalGrowth, 0.5, 0.5, 5), [a.terminalGrowth]);
  const multipleAxis = useMemo(() => sensitivityAxis(a.exitMultiple, 2, 4, 35), [a.exitMultiple]);

  const sensitivityGrid = useMemo(() => {
    if (a.terminalMethod === 'Value Driver') {
      return calculateSensitivity(a, waccAxis, growthAxis);
    }
    return calculateExitSensitivity(a, waccAxis, multipleAxis);
  }, [a, waccAxis, growthAxis, multipleAxis]);

  // Guardrails & blockers
  const rateInvalid = (a.wacc - a.terminalGrowth) / 100 <= 0.005;
  const ronicInvalid =
    a.terminalMethod === 'Value Driver' &&
    a.useRonicOverride &&
    a.ronic !== null &&
    a.ronic <= a.terminalGrowth;
  const invalid = rateInvalid || ronicInvalid;
  const sharesMissing = a.shares === null || !Number.isFinite(a.shares) || a.shares <= 0;
  const priceMissing = !(a.currentMarketPrice > 0);

  const scheduleBlockedReason = rateInvalid
    ? `DCF blocked: WACC (${a.wacc.toFixed(2)}%) must exceed Terminal Growth (${a.terminalGrowth.toFixed(2)}%) by more than 50 bps.`
    : ronicInvalid
      ? `DCF blocked: RONIC override (${(a.ronic ?? 0).toFixed(2)}%) must exceed Terminal Growth (${a.terminalGrowth.toFixed(2)}%).`
      : 'DCF schedule unavailable: check operating and capital structure inputs.';

  const distributionBlockedReason = rateInvalid
    ? `Monte Carlo blocked: WACC (${a.wacc.toFixed(2)}%) must exceed Terminal Growth (${a.terminalGrowth.toFixed(2)}%) by > 50 bps.`
    : ronicInvalid
      ? `Monte Carlo blocked: RONIC override (${(a.ronic ?? 0).toFixed(2)}%) must exceed Terminal Growth (${a.terminalGrowth.toFixed(2)}%).`
      : sharesMissing && priceMissing
        ? 'Distribution unavailable: enter positive diluted shares and current market price.'
        : sharesMissing
          ? 'Distribution unavailable: enter diluted share count (> 0 mm).'
          : priceMissing
            ? 'Distribution unavailable: enter current market price (> 0) for P(Undervalued).'
            : null;

  // Schedule rows
  const visible = result?.projections.slice(0, scheduleYears) ?? [];
  const baseYear = company.marketData?.baseYear ?? company.baseYear ?? new Date().getFullYear() - 1;
  const projectionYears = [`${baseYear}A`, ...visible.map(row => `${baseYear + row.year}E`)];

  type ScheduleRow = {
    label: string;
    values: (string | null)[];
    negativeFlags?: boolean[];
    rowClass?: string;
  };

  const scheduleRows: ScheduleRow[] = useMemo(() => {
    if (!result) return [];
    const fmtAcct = (value: number) => formatAccounting(value, company.currency, 0);
    const compactRows: ScheduleRow[] = [
      {
        label: 'Revenues',
        values: [fmtAcct(a.revenue), ...visible.map(row => fmtAcct(row.revenue))],
      },
      {
        label: 'EBIT',
        values: ['—', ...visible.map(row => fmtAcct(row.ebit))],
      },
      {
        label: '(-) Taxes',
        values: ['—', ...visible.map(row => fmtAcct(-row.taxes))],
        negativeFlags: [false, ...visible.map(row => -row.taxes < 0)],
      },
      {
        label: 'NOPAT',
        values: ['—', ...visible.map(row => fmtAcct(row.nopat))],
        rowClass: 'emphasis',
      },
      {
        label: '(+) D&A',
        values: ['—', ...visible.map(row => fmtAcct(row.da))],
      },
      {
        label: '(-) CapEx',
        values: ['—', ...visible.map(row => fmtAcct(-row.capex))],
        negativeFlags: [false, ...visible.map(row => -row.capex < 0)],
      },
      {
        label: '(-) ΔNWC',
        values: ['—', ...visible.map(row => fmtAcct(-row.deltaNwc))],
        negativeFlags: [false, ...visible.map(row => -row.deltaNwc < 0)],
      },
      {
        label: 'UFCF',
        values: ['—', ...visible.map(row => fmtAcct(row.ufcf))],
        negativeFlags: [false, ...visible.map(row => row.ufcf < 0)],
        rowClass: 'emphasis ufcf',
      },
      {
        label: 'PV [UFCF]',
        values: ['—', ...visible.map(row => fmtAcct(row.pvFcf))],
        negativeFlags: [false, ...visible.map(row => row.pvFcf < 0)],
        rowClass: 'pv-row',
      },
    ];

    if (scheduleYears === 10 || scheduleDensity === 'full') {
      compactRows.push({
        label: 'PV [Terminal Value]',
        values: [
          '—',
          ...visible.map(row => (row.year === 10 ? fmtAcct(result.pvTerminalValue) : '—')),
        ],
        rowClass: 'pv-row',
      });
    }

    if (scheduleDensity === 'compact') {
      return compactRows;
    }

    // Full mode exposes all 15 Projection fields + PV Terminal Value
    return [
      {
        label: 'Projection Stage',
        values: ['Base', ...visible.map(row => `Stage ${row.stage}`)],
        rowClass: 'sub-row',
      },
      {
        label: 'Revenue Growth %',
        values: ['—', ...visible.map(row => `${row.growth.toFixed(2)}%`)],
        negativeFlags: [false, ...visible.map(row => row.growth < 0)],
        rowClass: 'sub-row',
      },
      {
        label: 'EBIT Margin %',
        values: ['—', ...visible.map(row => `${row.ebitMargin.toFixed(2)}%`)],
        rowClass: 'sub-row',
      },
      ...compactRows.slice(0, 8),
      {
        label: 'EBITDA',
        values: ['—', ...visible.map(row => fmtAcct(row.ebitda))],
      },
      {
        label: 'Discount Factor',
        values: ['1.0000', ...visible.map(row => row.discountFactor.toFixed(4))],
        rowClass: 'sub-row',
      },
      ...compactRows.slice(8),
    ];
  }, [result, visible, a.revenue, scheduleYears, scheduleDensity, company.currency]);

  // Football Field items (with PV-discounted Exit EV/EBITDA 12-20x and ONLY live 52W when available)
  const fieldItems: ValuationFieldItem[] = useMemo(() => {
    const cases: { label: string; fullLabel: string; price: number | null | undefined }[] = [
      { label: 'Bear DCF ±5%', fullLabel: 'Bear DCF (±5% sensitivity)', price: calculateDcf(scenarios.bear)?.impliedPrice },
      { label: 'Base DCF ±5%', fullLabel: 'Base DCF (±5% sensitivity)', price: calculateDcf(scenarios.base)?.impliedPrice },
      { label: 'Bull DCF ±5%', fullLabel: 'Bull DCF (±5% sensitivity)', price: calculateDcf(scenarios.bull)?.impliedPrice },
    ];
    const rows: ValuationFieldItem[] = cases.flatMap(item =>
      item.price === null || item.price === undefined || !Number.isFinite(item.price)
        ? []
        : [{ label: item.label, fullLabel: item.fullLabel, low: item.price * 0.95, high: item.price * 1.05 }]
    );

    const year10 = result?.projections[9];
    if (year10 && a.shares !== null && Number.isFinite(a.shares) && a.shares > 0) {
      const pvFactor = Math.pow(1 + a.wacc / 100, 10);
      const pvLowEv = (year10.ebitda * 12) / pvFactor;
      const pvHighEv = (year10.ebitda * 20) / pvFactor;
      rows.push({
        label: 'PV Exit 12–20x',
        fullLabel: 'PV Exit EV/EBITDA 12–20x (discounted at WACC)',
        low: (pvLowEv + a.cash - a.debt) / a.shares,
        high: (pvHighEv + a.cash - a.debt) / a.shares,
      });
    }

    if (
      company.marketData?.week52Low !== null &&
      company.marketData?.week52Low !== undefined &&
      company.marketData?.week52High !== null &&
      company.marketData?.week52High !== undefined
    ) {
      rows.push({
        label: '52W Live Range',
        fullLabel: '52-Week Live Market Range',
        low: company.marketData.week52Low,
        high: company.marketData.week52High,
      });
    }

    return rows;
  }, [a.cash, a.debt, a.shares, a.wacc, result, scenarios, company.marketData]);

  // EV Bridge bar proportional segments
  const bridgeSegments = useMemo(() => {
    if (!result) return { fcf: 0, tv: 0, cash: 0, debt: 0 };
    const posFcf = Math.max(0, result.pvExplicitFcf);
    const posTv = Math.max(0, result.pvTerminalValue);
    const total = Math.max(1, posFcf + posTv + a.cash + a.debt);
    return {
      fcf: (posFcf / total) * 100,
      tv: (posTv / total) * 100,
      cash: (a.cash / total) * 100,
      debt: (a.debt / total) * 100,
    };
  }, [result, a.cash, a.debt]);

  const upside = result?.upside ?? null;
  const currentGrowth = result?.impliedMarketCAGR ?? null;
  const tvWarning =
    result?.terminalValuePercent !== null &&
    result?.terminalValuePercent !== undefined &&
    result.terminalValuePercent > 85;
  const impliedPerpWarning =
    a.terminalMethod === 'Exit Multiple' &&
    result?.impliedPerpetuityGrowth !== null &&
    result?.impliedPerpetuityGrowth !== undefined &&
    result.impliedPerpetuityGrowth > 5;

  const currencyOptions = SUPPORTED_CURRENCIES.includes(company.currency)
    ? SUPPORTED_CURRENCIES
    : [company.currency, ...SUPPORTED_CURRENCIES];

  const provenanceText = company.marketData
    ? isModified
      ? `LIVE DATA · MODIFIED · ${new Date(company.marketData.asOf).toLocaleString()}`
      : `LIVE DATA · ${new Date(company.marketData.asOf).toLocaleString()}`
    : isModified
      ? 'LOCAL MODEL · MODIFIED'
      : 'LOCAL PRESET ASSUMPTIONS';

  return (
    <div className="terminal-view sandbox-page">
      <div className="studio-page-heading"><div><div className="section-kicker">VALUATION STUDIO</div><h1>Your assumptions. <em>A clearer picture.</em></h1><p>Explore what drives {company.ticker}'s intrinsic value.</p></div><button className="secondary-button mobile-assumptions" aria-expanded={mobileControls} aria-controls="model-assumptions" onClick={() => setMobileControls(value => !value)}>{mobileControls ? 'Hide assumptions' : 'Edit assumptions'}</button></div>
      <div className={`studio-layout${mobileControls ? ' show-mobile-controls' : ''}`}>
        <aside className="control-rail" id="model-assumptions" aria-label="DCF Assumptions Control Rail">
          {/* Scenario & Quick Actions */}
          <section className="rail-section">
            <div className="eyebrow">
              <span>Model assumptions</span>
              <span className="unit-note">{company.ticker}</span>
            </div>
            <ScenarioStrip active={activeScenario} onChange={setActiveScenario} />
            <div className="button-row">
              <button
                type="button"
                className="plain-button"
                onClick={() => {
                  resetActiveScenario();
                  showNotice(`${activeScenario.toUpperCase()} RESET`, 1600);
                }}
                title="Reset active scenario to baseline assumptions (Shortcut: R)"
              >
                Reset
              </button>
              <button
                type="button"
                className="plain-button"
                onClick={() => {
                  pinSnapshot();
                  showNotice('PINNED TO COMPARE', 1800);
                }}
                title="Pin current company valuation snapshot for side-by-side comparison"
              >
                Pin model
              </button>
              <button
                type="button"
                className={`plain-button ${showMetaEditor ? 'active' : ''}`}
                aria-expanded={showMetaEditor}
                onClick={() => setShowMetaEditor(v => !v)}
              >
                Edit details
              </button>
            </div>

            {showMetaEditor && (
              <div className="meta-editor-grid" aria-label="Company metadata editor">
                <div>
                  <label className="eyebrow" htmlFor="meta-ticker">
                    TICKER
                  </label>
                  <input
                    id="meta-ticker"
                    className="inline-input"
                    value={tickerDraft}
                    maxLength={24}
                    aria-label="Company ticker"
                    onChange={event => {
                      const next = event.target.value.toUpperCase();
                      setTickerDraft(next);
                      if (next.trim()) updateCompanyMeta({ ticker: next.trim() });
                    }}
                    onBlur={() => {
                      if (!tickerDraft.trim()) setTickerDraft(company.ticker);
                      else updateCompanyMeta({ ticker: tickerDraft.trim() });
                    }}
                  />
                </div>
                <div>
                  <label className="eyebrow" htmlFor="meta-currency">
                    CURRENCY
                  </label>
                  <select
                    id="meta-currency"
                    className="inline-select"
                    value={company.currency}
                    aria-label="Reporting currency"
                    onChange={event => updateCompanyMeta({ currency: event.target.value })}
                  >
                    {currencyOptions.map(code => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </select>
                </div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <label className="eyebrow" htmlFor="meta-name">
                    COMPANY NAME
                  </label>
                  <input
                    id="meta-name"
                    className="inline-input"
                    value={nameDraft}
                    maxLength={120}
                    aria-label="Company name"
                    onChange={event => {
                      const next = event.target.value;
                      setNameDraft(next);
                      if (next.trim()) updateCompanyMeta({ name: next.trim() });
                    }}
                    onBlur={() => {
                      if (!nameDraft.trim()) setNameDraft(company.name);
                      else updateCompanyMeta({ name: nameDraft.trim() });
                    }}
                  />
                </div>
              </div>
            )}
          </section>

          {/* I. Operating Inputs */}
          <section className="rail-section">
            <div className="accordion-section">
              <button
                type="button"
                className="accordion-trigger"
                aria-expanded={openOperating}
                onClick={() => setOpenOperating(v => !v)}
              >
                <span>
                  <b className="eyebrow-index">I.</b> OPERATING INPUTS
                </span>
                <span>{openOperating ? '[−] HIDE' : '[+] SHOW'}</span>
              </button>
              {openOperating && (
                <div className="accordion-body">
                  <div className="eyebrow">
                    <span>STAGE 1–2 DRIVERS</span>
                    <span className="unit-note">{company.currency} mm / %</span>
                  </div>
                  <TickSlider
                    label="Stage-1 Revenue CAGR · Y1–Y5"
                    value={a.revenueGrowth}
                    min={-30}
                    max={80}
                    step={0.25}
                    format={v => `${v.toFixed(2)}%`}
                    onChange={v => set('revenueGrowth', v)}
                  />
                  <TickSlider
                    label="Target EBIT Margin · Y1–Y5"
                    value={a.ebitMargin}
                    min={0}
                    max={65}
                    step={0.25}
                    format={v => `${v.toFixed(2)}%`}
                    onChange={v => set('ebitMargin', v)}
                  />
                  <TickSlider
                    label="Long-Run EBIT Margin · Y10+"
                    value={a.longRunEbitMargin}
                    min={0}
                    max={65}
                    step={0.25}
                    format={v => `${v.toFixed(2)}%`}
                    onChange={v => set('longRunEbitMargin', v)}
                  />
                  <TickSlider
                    label="Effective Tax Rate"
                    value={a.taxRate}
                    min={0}
                    max={50}
                    step={0.25}
                    format={v => `${v.toFixed(2)}%`}
                    onChange={v => set('taxRate', v)}
                  />
                  <TickSlider
                    label="D&A / Revenue"
                    value={a.daPercent}
                    min={0}
                    max={20}
                    step={0.1}
                    format={v => `${v.toFixed(2)}%`}
                    onChange={v => set('daPercent', v)}
                  />
                  <TickSlider
                    label="CapEx / Revenue"
                    value={a.capexPercent}
                    min={0}
                    max={30}
                    step={0.1}
                    format={v => `${v.toFixed(2)}%`}
                    onChange={v => set('capexPercent', v)}
                  />
                  <TickSlider
                    label="ΔNWC / ΔRevenue"
                    value={a.nwcPercent}
                    min={-10}
                    max={20}
                    step={0.1}
                    format={v => `${v.toFixed(2)}%`}
                    onChange={v => set('nwcPercent', v)}
                  />
                  <div className="unit-note">Positive ΔNWC is a cash use as revenue grows.</div>
                </div>
              )}
            </div>

            {/* II. Cost of Capital */}
            <div className="accordion-section">
              <button
                type="button"
                className="accordion-trigger"
                aria-expanded={openCostOfCapital}
                onClick={() => setOpenCostOfCapital(v => !v)}
              >
                <span>
                  <b className="eyebrow-index">II.</b> COST OF CAPITAL
                </span>
                <span>{a.wacc.toFixed(2)}% · {openCostOfCapital ? '[−]' : '[+]'}</span>
              </button>
              {openCostOfCapital && (
                <div className="accordion-body">
                  <TickSlider
                    label="WACC"
                    value={a.wacc}
                    min={5}
                    max={20}
                    step={0.1}
                    format={v => `${v.toFixed(2)}%`}
                    onChange={v => set('wacc', v)}
                  />
                  <button
                    type="button"
                    className="details-toggle"
                    aria-expanded={showCapm}
                    onClick={() => setShowCapm(v => !v)}
                  >
                    <span>{showCapm ? '[−]' : '[+]'} CAPM / HAMADA BREAKDOWN</span>
                    <span>{waccEstimate.wacc.toFixed(2)}%</span>
                  </button>
                  {showCapm && (
                    <div>
                      <div className="capm-grid">
                        <TickSlider
                          label="Risk-Free Rate"
                          value={a.riskFreeRate}
                          min={0}
                          max={15}
                          step={0.1}
                          format={v => `${v.toFixed(2)}%`}
                          onChange={v => set('riskFreeRate', v)}
                        />
                        <TickSlider
                          label="Unlevered Beta"
                          value={a.betaUnlevered}
                          min={0}
                          max={3}
                          step={0.05}
                          format={v => `${v.toFixed(2)}x`}
                          onChange={v => set('betaUnlevered', v)}
                        />
                        <TickSlider
                          label="Equity Risk Premium"
                          value={a.equityRiskPremium}
                          min={0}
                          max={15}
                          step={0.1}
                          format={v => `${v.toFixed(2)}%`}
                          onChange={v => set('equityRiskPremium', v)}
                        />
                        <TickSlider
                          label="Debt / Capital"
                          value={a.debtWeight}
                          min={0}
                          max={85}
                          step={0.5}
                          format={v => `${v.toFixed(2)}%`}
                          onChange={v => set('debtWeight', v)}
                        />
                      </div>
                      <TickSlider
                        label="Pre-Tax Cost of Debt"
                        value={a.costOfDebt}
                        min={0}
                        max={25}
                        step={0.1}
                        format={v => `${v.toFixed(2)}%`}
                        onChange={v => set('costOfDebt', v)}
                      />
                      <div className="field-meta-readout">
                        <span>
                          βL {waccEstimate.leveredBeta.toFixed(2)}x · COE{' '}
                          {waccEstimate.costOfEquity.toFixed(2)}%
                        </span>
                        <button
                          type="button"
                          className="pill-button"
                          onClick={() => set('wacc', Number(waccEstimate.wacc.toFixed(2)))}
                        >
                          APPLY {waccEstimate.wacc.toFixed(2)}%
                        </button>
                      </div>
                      {company.marketData?.betaSource && (
                        <div className="unit-note">
                          β SOURCE {company.marketData.betaSource.toUpperCase()} · BENCHMARK{' '}
                          {company.marketData.benchmarkTicker}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* III. Terminal & Balance Sheet */}
            <div className="accordion-section">
              <button
                type="button"
                className="accordion-trigger"
                aria-expanded={openTerminal}
                onClick={() => setOpenTerminal(v => !v)}
              >
                <span>
                  <b className="eyebrow-index">III.</b> TERMINAL &amp; BALANCE SHEET
                </span>
                <span>{openTerminal ? '[−] HIDE' : '[+] SHOW'}</span>
              </button>
              {openTerminal && (
                <div className="accordion-body">
                  <div className="terminal-options" role="group" aria-label="Terminal value method">
                    <button
                      type="button"
                      className={`plain-button ${a.terminalMethod === 'Value Driver' ? 'active' : ''}`}
                      aria-pressed={a.terminalMethod === 'Value Driver'}
                      onClick={() => set('terminalMethod', 'Value Driver')}
                    >
                      VALUE DRIVER TV
                    </button>
                    <button
                      type="button"
                      className={`plain-button ${a.terminalMethod === 'Exit Multiple' ? 'active' : ''}`}
                      aria-pressed={a.terminalMethod === 'Exit Multiple'}
                      onClick={() => set('terminalMethod', 'Exit Multiple')}
                    >
                      EXIT EV / EBITDA
                    </button>
                  </div>

                  <TickSlider
                    label="Terminal Growth g"
                    value={a.terminalGrowth}
                    min={0.5}
                    max={5}
                    step={0.1}
                    format={v => `${v.toFixed(2)}%`}
                    onChange={v => set('terminalGrowth', v)}
                  />

                  {a.terminalMethod === 'Exit Multiple' ? (
                    <>
                      <TickSlider
                        label="Exit EV / EBITDA"
                        value={a.exitMultiple}
                        min={4}
                        max={35}
                        step={0.25}
                        format={v => `${v.toFixed(2)}x`}
                        onChange={v => set('exitMultiple', v)}
                      />
                      <div className="field-meta-readout">
                        <span>Implied Perpetuity g</span>
                        <strong className={impliedPerpWarning ? 'warning-ink' : ''}>
                          {result?.impliedPerpetuityGrowth !== null &&
                          result?.impliedPerpetuityGrowth !== undefined
                            ? `${result.impliedPerpetuityGrowth.toFixed(2)}%`
                            : 'N/A'}
                        </strong>
                      </div>
                      <div className="unit-note">
                        Terminal Growth g drives Y6–Y10 Stage-2 fade. RONIC override applies to Value Driver TV only.
                      </div>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="details-toggle"
                        aria-expanded={a.useRonicOverride}
                        onClick={() => set('useRonicOverride', !a.useRonicOverride)}
                      >
                        <span>{a.useRonicOverride ? '[−]' : '[+]'} RONIC OVERRIDE</span>
                        <span>{a.useRonicOverride ? 'CUSTOM ON' : 'WACC DEFAULT'}</span>
                      </button>
                      {a.useRonicOverride && (
                        <TickSlider
                          label="Return on New Invested Capital"
                          value={a.ronic ?? a.wacc}
                          min={3}
                          max={30}
                          step={0.25}
                          format={v => `${v.toFixed(2)}%`}
                          onChange={v => set('ronic', v)}
                        />
                      )}
                    </>
                  )}

                  <NumericField
                    label={`Base Revenue · ${company.currency} mm`}
                    value={a.revenue}
                    currency={company.currency}
                    min={0}
                    max={1e12}
                    digits={0}
                    onChange={v => v !== null && set('revenue', v)}
                  />
                  <NumericField
                    label={`Cash & Equivalents · ${company.currency} mm`}
                    value={a.cash}
                    currency={company.currency}
                    min={0}
                    max={1e12}
                    digits={0}
                    onChange={v => v !== null && set('cash', v)}
                  />
                  <NumericField
                    label={`Total Debt · ${company.currency} mm`}
                    value={a.debt}
                    currency={company.currency}
                    min={0}
                    max={1e12}
                    digits={0}
                    onChange={v => v !== null && set('debt', v)}
                  />
                  <div className="field-meta-readout">
                    <span>Net Debt (Debt − Cash)</span>
                    <strong>{formatMoney(a.debt - a.cash, company.currency)} mm</strong>
                  </div>
                  <NumericField
                    label={`Market Price · ${company.currency}`}
                    value={a.currentMarketPrice}
                    currency={company.currency}
                    min={0}
                    max={1e9}
                    digits={2}
                    onChange={v => v !== null && set('currentMarketPrice', v)}
                  />
                  <NumericField
                    label="Diluted Shares · mm"
                    value={a.shares}
                    currency={company.currency}
                    min={0.0001}
                    max={1e9}
                    digits={1}
                    nullable
                    requirePositive
                    placeholder="N/A"
                    onChange={v => set('shares', v)}
                  />
                </div>
              )}
            </div>

            {/* IV. Monte Carlo Volatility */}
            <div className="accordion-section">
              <button
                type="button"
                className="accordion-trigger"
                aria-expanded={openSimulation}
                onClick={() => setOpenSimulation(v => !v)}
              >
                <span>
                  <b className="eyebrow-index">IV.</b> MONTE CARLO VOLATILITY
                </span>
                <span>{openSimulation ? '[−] HIDE' : '[+] SHOW'}</span>
              </button>
              {openSimulation && (
                <div className="accordion-body">
                  <TickSlider
                    label="Stage-1 Growth Sigma"
                    value={a.growthVolatility}
                    min={0}
                    max={20}
                    step={0.25}
                    format={v => `${v.toFixed(2)} pp`}
                    onChange={v => set('growthVolatility', v)}
                  />
                  <TickSlider
                    label="EBIT Margin Sigma"
                    value={a.marginVolatility}
                    min={0}
                    max={10}
                    step={0.1}
                    format={v => `${v.toFixed(2)} pp`}
                    onChange={v => set('marginVolatility', v)}
                  />
                  <TickSlider
                    label="WACC Sigma"
                    value={a.waccVolatility}
                    min={0}
                    max={5}
                    step={0.05}
                    format={v => `${v.toFixed(2)} pp`}
                    onChange={v => set('waccVolatility', v)}
                  />
                  <div className="unit-note">ρ(G,M) +0.35 · ρ(G,W) −0.25 · ρ(M,W) −0.20</div>
                </div>
              )}
            </div>
          </section>

          {/* Offline JSON Snapshot */}
          <section className="rail-section">
            <div className="eyebrow">
              <span>
                <b className="eyebrow-index">V.</b> OFFLINE SNAPSHOT
              </span>
              <span className="unit-note">JSON</span>
            </div>
            <div className="button-row">
              <button type="button" className="plain-button" onClick={exportSnapshot}>
                EXPORT JSON
              </button>
              <button
                type="button"
                className="plain-button"
                onClick={() => snapshotInputRef.current?.click()}
              >
                IMPORT JSON
              </button>
            </div>
            <input
              ref={snapshotInputRef}
              type="file"
              accept="application/json,.json"
              className="sr-only"
              aria-label="Import valuation JSON snapshot"
              onChange={event => void importSnapshot(event)}
            />
            <div className="unit-note" role="status" style={{ marginTop: 6 }}>
              {snapshotNotice || 'PORTABLE INPUTS · NO YAHOO REQUIRED'}
            </div>
          </section>
        </aside>

        <div className="analysis-canvas">
          {loadError && (
            <div className="error-banner" role="alert">
              <span>{loadError}</span>
              <button type="button" className="plain-button" onClick={clearStatus}>
                DISMISS
              </button>
            </div>
          )}

          {/* Tier 1: Hero Valuation + EV Bridge Strip + Key Ledger */}
          <section className="hero-tier" aria-busy={isLoadingCompany}>
            <div className="hero-primary">
              <div className="hero-title-row">
                <h2 className="hero-company-title">
                  {company.ticker} · {company.name}
                </h2>
              </div>
              <div className="hero-label">IMPLIED VALUE PER SHARE · {company.currency}</div>
              <div className="hero-line">
                <span className="hero-price">
                  {invalid || sharesMissing || !result || result.impliedPrice === null
                    ? 'N/A'
                    : formatMoney(result.impliedPrice, company.currency, 2)}
                </span>
                {upside !== null && result?.impliedPrice !== null && result?.impliedPrice !== undefined && (
                  <span className={`hero-delta ${upside < 0 ? 'is-negative' : ''}`}>
                    {upside >= 0 ? '↗' : '↘'} {formatPercent(upside, 1)} [
                    {formatMoney(result.impliedPrice - a.currentMarketPrice, company.currency, 2)}]
                  </span>
                )}
              </div>
              <div className="hero-meta">
                {isLoadingCompany && (
                  <span className="live-badge is-loading" role="status">
                    LOADING LIVE DATA...
                  </span>
                )}
                <span className="badge">[{activeScenario.toUpperCase()}]</span>
                {isModified && <span className="live-badge is-modified">[MODIFIED]</span>}
                <span className="unit-note">
                  CURRENT {formatMoney(a.currentMarketPrice, company.currency, 2)}
                </span>
              </div>
              {(invalid || sharesMissing) && (
                <div
                  role={invalid ? 'alert' : 'status'}
                  className={`unit-note ${invalid ? 'negative-text' : 'warning-text'}`}
                  style={{ marginTop: 4 }}
                >
                  {rateInvalid
                    ? '[INVALID] WACC must exceed terminal growth by > 50 bps.'
                    : ronicInvalid
                      ? '[INVALID] RONIC must exceed terminal growth.'
                      : '[ENTER DILUTED SHARE COUNT > 0]'}
                </div>
              )}
            </div>

            <div className="ev-bridge-strip" aria-label="Enterprise Value to Equity Bridge">
              <div className="ev-bridge-steps">
                <div className="ev-bridge-step">
                  <span className="ev-bridge-label">PV(UFCF)</span>
                  <span className="ev-bridge-val">
                    {result ? compactMoney(result.pvExplicitFcf, company.currency) : 'N/A'}
                  </span>
                </div>
                <div className="ev-bridge-step">
                  <span className="ev-bridge-label">+ PV(TV)</span>
                  <span className="ev-bridge-val">
                    {result ? compactMoney(result.pvTerminalValue, company.currency) : 'N/A'}
                  </span>
                </div>
                <div className="ev-bridge-step">
                  <span className="ev-bridge-label">= EV</span>
                  <span className="ev-bridge-val">
                    {result ? compactMoney(result.enterpriseValue, company.currency) : 'N/A'}
                  </span>
                </div>
                <div className="ev-bridge-step">
                  <span className="ev-bridge-label">+CASH −DEBT</span>
                  <span className="ev-bridge-val">
                    {compactMoney(a.cash - a.debt, company.currency)}
                  </span>
                </div>
                <div className="ev-bridge-step">
                  <span className="ev-bridge-label">= EQUITY</span>
                  <span className="ev-bridge-val">
                    {result ? compactMoney(result.equityValue, company.currency) : 'N/A'}
                  </span>
                </div>
              </div>
              <div className="ev-bridge-bar" aria-hidden="true">
                <span
                  className="ev-bridge-seg is-fcf"
                  style={{ width: `${bridgeSegments.fcf}%` }}
                />
                <span
                  className="ev-bridge-seg is-tv"
                  style={{ width: `${bridgeSegments.tv}%` }}
                />
                <span
                  className="ev-bridge-seg is-cash"
                  style={{ width: `${bridgeSegments.cash}%` }}
                />
                <span
                  className="ev-bridge-seg is-debt"
                  style={{ width: `${bridgeSegments.debt}%` }}
                />
              </div>
              <div className="keyline">
                <span>CASH {compactMoney(a.cash, company.currency)}</span>
                <span>DEBT {compactMoney(a.debt, company.currency)}</span>
                <span>{a.terminalMethod.toUpperCase()}</span>
              </div>
            </div>

            <div className="hero-ledger">
              <div className="ledger-row">
                <span>ENTERPRISE VALUE</span>
                <strong>{result ? compactMoney(result.enterpriseValue, company.currency) : 'N/A'}</strong>
              </div>
              <div className="ledger-row">
                <span>EQUITY VALUE</span>
                <strong>{result ? compactMoney(result.equityValue, company.currency) : 'N/A'}</strong>
              </div>
              <div className="ledger-row">
                <span>TV / EV RATIO</span>
                <strong
                  className={tvWarning ? 'warning-ink' : ''}
                  title={
                    tvWarning
                      ? 'Diagnostic warning: terminal value exceeds 85% of enterprise value'
                      : ''
                  }
                >
                  {result && result.terminalValuePercent !== null
                    ? `${result.terminalValuePercent.toFixed(1)}%`
                    : 'N/A'}
                  {tvWarning && (
                    <>
                      {' '}
                      <span className="badge badge-warning">&gt;85%</span>
                    </>
                  )}
                </strong>
              </div>
              <div className="ledger-row">
                <span>MARKET IMPLIED CAGR</span>
                <strong>{currentGrowth === null ? 'N/A' : `${currentGrowth.toFixed(2)}%`}</strong>
              </div>
              <div className="ledger-row">
                <span>P(UNDERVALUED)</span>
                <strong
                  className={
                    monteCarlo === null
                      ? ''
                      : monteCarlo.probUndervalued >= 50
                        ? 'positive-ink'
                        : 'negative-ink'
                  }
                >
                  {monteCarlo ? `${monteCarlo.probUndervalued.toFixed(1)}%` : 'N/A'}
                </strong>
              </div>
              {a.terminalMethod === 'Exit Multiple' ? (
                <div className="ledger-row">
                  <span>IMPLIED PERP. g</span>
                  <strong className={impliedPerpWarning ? 'warning-ink' : ''}>
                    {result?.impliedPerpetuityGrowth !== null &&
                    result?.impliedPerpetuityGrowth !== undefined
                      ? `${result.impliedPerpetuityGrowth.toFixed(2)}%`
                      : 'N/A'}
                  </strong>
                </div>
              ) : (
                <div className="ledger-row">
                  <span>RONIC USED</span>
                  <strong>{result ? `${result.ronicUsed.toFixed(2)}%` : 'N/A'}</strong>
                </div>
              )}
            </div>
          </section>

          {/* Tier 2: Tabbed Engine Workspace */}
          <section className="engine-tier">
            <div className="schedule-heading">
              <div className="panel-title">
                <span className="panel-index">02 /</span> 10-YEAR TWO-STAGE UFCF ENGINE
                <span className="unit-note">· {company.currency} MM · MID-YEAR DISCOUNT</span>
              </div>
              <div className="engine-controls">
                <div className="tab-strip" role="tablist" aria-label="Engine workspace view">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={workspaceTab === 'schedule'}
                    className={`tab-button ${workspaceTab === 'schedule' ? 'is-active' : ''}`}
                    onClick={() => setWorkspaceTab('schedule')}
                  >
                    10Y SCHEDULE
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={workspaceTab === 'visuals'}
                    className={`tab-button ${workspaceTab === 'visuals' ? 'is-active' : ''}`}
                    onClick={() => setWorkspaceTab('visuals')}
                  >
                    TRAJECTORY &amp; WATERFALL
                  </button>
                </div>

                {workspaceTab === 'schedule' && (
                  <>
                    <div className="view-toggle" role="group" aria-label="Projection horizon">
                      <button
                        type="button"
                        className={scheduleYears === 5 ? 'active' : ''}
                        onClick={() => setScheduleYears(5)}
                      >
                        5Y
                      </button>
                      <button
                        type="button"
                        className={scheduleYears === 10 ? 'active' : ''}
                        onClick={() => setScheduleYears(10)}
                      >
                        10Y FADE
                      </button>
                    </div>
                    <div className="view-toggle" role="group" aria-label="Schedule columns and rows detail">
                      <button
                        type="button"
                        className={scheduleDensity === 'compact' ? 'active' : ''}
                        onClick={() => setScheduleDensity('compact')}
                      >
                        COMPACT
                      </button>
                      <button
                        type="button"
                        className={scheduleDensity === 'full' ? 'active' : ''}
                        onClick={() => setScheduleDensity('full')}
                      >
                        FULL
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="engine-body">
              {!result ? (
                <div className="empty-state" role="status">
                  {scheduleBlockedReason}
                </div>
              ) : workspaceTab === 'schedule' ? (
                <>
                  <div className="schedule-scroll" role="region" aria-label="Cash flow projections" tabIndex={0}>
                    <table className="financial-table">
                      <thead>
                        <tr>
                          <th scope="col">PERIOD ({company.currency} MM)</th>
                          {projectionYears.map(year => (
                            <th key={year} scope="col">
                              {year}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {scheduleRows.map(row => (
                          <tr key={row.label} className={row.rowClass}>
                            <td>{row.label}</td>
                            {row.values.map((cell, index) => (
                              <td
                                key={index}
                                className={row.negativeFlags?.[index] ? 'outflow' : ''}
                              >
                                {cell ?? '—'}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="unit-note schedule-note">
                    Y1–Y5 STAGE-1 CAGR {a.revenueGrowth.toFixed(2)}% · Y6–Y10 GROWTH FADES TO{' '}
                    {a.terminalGrowth.toFixed(2)}% · EBIT MARGIN CONVERGES TO{' '}
                    {a.longRunEbitMargin.toFixed(2)}%
                    {scheduleDensity === 'full' && scheduleYears === 5
                      ? ' · SWITCH TO 10Y FADE FOR Y6–Y10 & TERMINAL VALUE COLUMNS'
                      : ''}
                  </div>
                </>
              ) : (
                <div className="visuals-grid">
                  <TrajectoryChart
                    projections={result.projections}
                    currency={company.currency}
                    baseYear={baseYear}
                  />
                  <WaterfallBridge
                    pvExplicitFcf={result.pvExplicitFcf}
                    pvTerminalValue={result.pvTerminalValue}
                    enterpriseValue={result.enterpriseValue}
                    cash={a.cash}
                    debt={a.debt}
                    equityValue={result.equityValue}
                    shares={a.shares}
                    currency={company.currency}
                  />
                </div>
              )}
            </div>
          </section>

          {/* Tier 3: 3-Column Analytics Strip */}
          <section className="analytics-tier">
            <DistributionStrip
              result={monteCarlo}
              currentPrice={a.currentMarketPrice}
              currency={company.currency}
              title="03 / MONTE CARLO DISTRIBUTION"
              blockedReason={distributionBlockedReason}
            />

            {/* Sensitivity Matrix */}
            <section className="sensitivity-panel">
              <div className="panel-header">
                <div className="panel-title">
                  <span className="panel-index">04 /</span>{' '}
                  {a.terminalMethod === 'Value Driver'
                    ? 'VALUE DRIVER · WACC × g'
                    : 'EXIT MULTIPLE · WACC × EV/EBITDA'}
                </div>
                <span className="unit-note">CLICK CELL TO APPLY</span>
              </div>

              <div className="sensitivity-wrap" role="region" aria-label="Valuation sensitivity table" tabIndex={0}>
                <table className="heatmap">
                  <thead>
                    <tr>
                      <th scope="col">
                        {a.terminalMethod === 'Value Driver' ? 'WACC ↓ / g →' : 'WACC ↓ / MULT →'}
                      </th>
                      {(a.terminalMethod === 'Value Driver' ? growthAxis : multipleAxis).map(
                        (value, index) => (
                          <th key={index} scope="col">
                            {a.terminalMethod === 'Value Driver'
                              ? `${value.toFixed(1)}%`
                              : `${value.toFixed(1)}x`}
                          </th>
                        )
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {sensitivityGrid.map((row, rowIndex) => {
                      const rowWacc = waccAxis[rowIndex]!;
                      const waccMatches = Math.abs(rowWacc - a.wacc) < 0.05;
                      return (
                        <tr key={rowIndex}>
                          <th scope="row">{rowWacc.toFixed(1)}%</th>
                          {row.map((cell, columnIndex) => {
                            const price = cell.price;
                            const isValueDriver = 'terminalGrowth' in cell;
                            const colVal = isValueDriver
                              ? cell.terminalGrowth
                              : cell.exitMultiple;
                            const targetColVal = isValueDriver ? a.terminalGrowth : a.exitMultiple;
                            const colMatches = Math.abs(colVal - targetColVal) < 0.05;
                            const isCenter = waccMatches && colMatches;

                            const pctUpside =
                              price !== null && a.currentMarketPrice > 0
                                ? (price / a.currentMarketPrice - 1) * 100
                                : null;

                            let tierClass = '';
                            let symbol = '';
                            if (pctUpside !== null) {
                              if (pctUpside > 10) {
                                tierClass = 'up-strong';
                                symbol = '▲';
                              } else if (pctUpside >= 0) {
                                tierClass = 'up';
                                symbol = '↗';
                              } else if (pctUpside >= -10) {
                                tierClass = 'down';
                                symbol = '↘';
                              } else {
                                tierClass = 'down-strong';
                                symbol = '▼';
                              }
                            }

                            const colLabel = isValueDriver
                              ? `Terminal g ${colVal.toFixed(1)}%`
                              : `Exit ${colVal.toFixed(1)}x`;
                            const cellTooltip =
                              price === null
                                ? `Blocked at WACC ${rowWacc.toFixed(1)}%, ${colLabel}: requires WACC > g + 50 bps, RONIC > g, and shares > 0`
                                : `Apply WACC ${rowWacc.toFixed(1)}% & ${colLabel}: ${formatMoney(price, company.currency, 2)}${pctUpside !== null ? ` (${formatPercent(pctUpside, 1)})` : ''}`;

                            return (
                              <td
                                key={columnIndex}
                                className={`${price === null ? 'is-disabled' : tierClass} ${isCenter ? 'center' : ''}`}
                                title={cellTooltip}
                              >
                                {price === null ? (
                                  <span aria-label={cellTooltip}>—</span>
                                ) : (
                                  <button
                                    type="button"
                                    aria-label={cellTooltip}
                                    onClick={() => {
                                      set('wacc', Number(rowWacc.toFixed(2)));
                                      if (isValueDriver) {
                                        set('terminalGrowth', Number(colVal.toFixed(2)));
                                      } else {
                                        set('exitMultiple', Number(colVal.toFixed(2)));
                                      }
                                    }}
                                  >
                                    {symbol}
                                    {compactCellPrice(price, company.currency)}
                                  </button>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="panel-footer">
                <span>▼ &lt;−10% · ↘ −10..0%</span>
                <span>↗ 0..+10% · ▲ &gt;+10%</span>
              </div>
            </section>

            {/* Valuation Football Field */}
            <section className="football-panel">
              <div className="panel-header">
                <div className="panel-title">
                  <span className="panel-index">05 /</span> VALUATIONS ({company.currency})
                </div>
                <span className="unit-note">PER SHARE</span>
              </div>

              <div className="football-wrap">
                {fieldItems.length > 0 ? (
                  <ValuationField
                    items={fieldItems}
                    current={a.currentMarketPrice > 0 ? a.currentMarketPrice : null}
                    currency={company.currency}
                  />
                ) : (
                  <div className="empty-state">
                    Valuation field unavailable: valid DCF or share count (&gt; 0) required.
                  </div>
                )}
              </div>

              <div className="panel-footer">
                <span>○ BOUNDS · ● MID · ⋮ CURRENT</span>
                <span>
                  DCF ±5% · PV EXIT 12–20x
                  {company.marketData?.week52Low != null ? ' · LIVE 52W' : ''}
                </span>
              </div>
            </section>
          </section>
        </div>
      </div>

      <footer className="print-footer">
        <b>
          {company.ticker} · {company.name}
        </b>
        <span>
          SCENARIO {activeScenario.toUpperCase()} · {company.currency} MM
        </span>
        <span>
          Revenue {formatNumber(a.revenue, company.currency, 0)} · Growth {a.revenueGrowth.toFixed(2)}%
          {' · '}EBIT Margin {a.ebitMargin.toFixed(2)}%
        </span>
        <span>
          Tax {a.taxRate.toFixed(2)}% · WACC {a.wacc.toFixed(2)}% · Terminal g{' '}
          {a.terminalGrowth.toFixed(2)}% · {a.terminalMethod}
        </span>
        <span>
          ΔNWC {a.nwcPercent.toFixed(2)}% · Cash {formatNumber(a.cash, company.currency, 0)} · Debt{' '}
          {formatNumber(a.debt, company.currency, 0)} · Shares{' '}
          {a.shares === null ? 'N/A' : formatNumber(a.shares, company.currency, 1)}
        </span>
        <span>
          {provenanceText} · Generated {new Date().toLocaleString()}
        </span>
      </footer>
    </div>
  );
}
