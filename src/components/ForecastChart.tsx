import { useState } from 'react';
import type { Projection } from '../lib/dcf-engine';
import { compactMoney, type CurrencyCode } from '../lib/format';

/** Every point is a DCF projection, not a historical market price. */
export function ForecastChart({ projections, currency, baseYear }: { projections: Projection[]; currency: CurrencyCode; baseYear: number }) {
  const [metric, setMetric] = useState<'revenue' | 'ufcf'>('revenue');
  const [selected, setSelected] = useState<number | null>(null);
  const width = 720, height = 218, left = 58, right = 20, top = 18, bottom = 30;
  const values = projections.map(row => row[metric]);
  const low = Math.min(0, ...values), high = Math.max(1, ...values) * 1.15;
  const x = (index: number) => left + index / Math.max(1, projections.length - 1) * (width - left - right);
  const y = (value: number) => top + (high - value) / (high - low) * (height - top - bottom);
  const points = values.map((value, index) => `${x(index)},${y(value)}`).join(' L ');
  const active = selected ?? projections.length - 1;
  const row = projections[active];
  return <div className="forecast-chart">
    <div className="forecast-chart-toolbar"><div className="forecast-readout"><strong>{row ? compactMoney(row[metric], currency) : 'N/A'}</strong><span>{row ? baseYear + row.year : '—'} estimate</span></div><div className="chart-segment" aria-label="Forecast metric"><button aria-pressed={metric === 'revenue'} className={metric === 'revenue' ? 'is-active' : ''} onClick={() => setMetric('revenue')}>Revenue</button><button aria-pressed={metric === 'ufcf'} className={metric === 'ufcf' ? 'is-active' : ''} onClick={() => setMetric('ufcf')}>Free cash flow</button></div></div>
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${metric === 'revenue' ? 'Revenue' : 'Free cash flow'} forecast for ${baseYear + 1} to ${baseYear + 10}. Use the year selector below to inspect values.`}>
      {[0, 0.25, 0.5, 0.75, 1].map(ratio => { const value = low + (high - low) * ratio; return <g key={ratio}><line x1={left} x2={width - right} y1={y(value)} y2={y(value)} stroke="var(--line)" strokeDasharray="3 5" /><text x={left - 10} y={y(value) + 4} textAnchor="end" className="forecast-axis">{compactMoney(value, currency)}</text></g>; })}
      {values.length > 0 && <g className="forecast-series" key={metric}>
        <path d={`M ${left},${y(low)} L ${points} L ${x(values.length - 1)},${y(low)} Z`} fill="var(--brand)" fillOpacity=".09" />
        <path d={`M ${points}`} fill="none" stroke="var(--brand)" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
      </g>}
      <line x1={x(4)} x2={x(4)} y1={top} y2={height - bottom} stroke="var(--line-strong)" strokeDasharray="4 5" />
      {row && <><line x1={x(active)} x2={x(active)} y1={y(row[metric])} y2={height - bottom} stroke="var(--brand)" strokeOpacity=".3" strokeDasharray="3 4" /><circle cx={x(active)} cy={y(row[metric])} r="6" fill="var(--brand)" stroke="var(--surface)" strokeWidth="3" /></>}
      {projections.map((item, index) => <g key={item.year} onMouseEnter={() => setSelected(index)} onMouseLeave={() => setSelected(null)}><rect x={x(index) - 22} y={top} width="44" height={height - top - bottom} fill="transparent" /><text x={x(index)} y={height - 8} textAnchor="middle" className="forecast-axis">{baseYear + item.year}</text></g>)}
    </svg>
    <div className="forecast-footer"><span><i />{metric === 'revenue' ? 'Projected revenue' : 'Unlevered free cash flow'}</span><label>Inspect year <select aria-label="Inspect forecast year" value={active} onChange={event => setSelected(Number(event.target.value))}>{projections.map((item, index) => <option value={index} key={item.year}>{baseYear + item.year}</option>)}</select></label></div>
  </div>;
}
