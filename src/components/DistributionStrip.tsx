import { useMemo, useState } from 'react';
import type { MonteCarloResult } from '../lib/dcf-engine';
import { formatMoney, formatNumber, type CurrencyCode } from '../lib/format';

export type DistributionStripProps = {
  result: MonteCarloResult | null;
  currentPrice: number;
  currency: CurrencyCode;
  title?: string;
  blockedReason?: string | null;
};

type MarkerPosition = {
  key: 'P10' | 'P50' | 'P90';
  pos: number;
};

function spreadMarkers(items: MarkerPosition[], minGap = 11): MarkerPosition[] {
  const out = items.map(item => ({ ...item, pos: Math.max(5, Math.min(95, item.pos)) }));
  if (out.length < 3) return out;
  if (out[1]!.pos - out[0]!.pos < minGap) {
    out[0]!.pos = Math.max(5, out[1]!.pos - minGap);
  }
  if (out[2]!.pos - out[1]!.pos < minGap) {
    out[2]!.pos = Math.min(95, out[1]!.pos + minGap);
    if (out[2]!.pos - out[1]!.pos < minGap) {
      out[1]!.pos = Math.max(5 + minGap, out[2]!.pos - minGap);
      if (out[1]!.pos - out[0]!.pos < minGap) {
        out[0]!.pos = Math.max(5, out[1]!.pos - minGap);
      }
    }
  }
  return out;
}

export function DistributionStrip({
  result,
  currentPrice,
  currency,
  title = 'MONTE CARLO / IMPLIED PRICE DISTRIBUTION',
  blockedReason,
}: DistributionStripProps) {
  const [activeBinIndex, setActiveBinIndex] = useState<number | null>(null);

  const markerPositions = useMemo(() => {
    if (!result) return [] as MarkerPosition[];
    const min = result.histogram[0]?.lower ?? result.p10;
    const max = result.histogram.at(-1)?.upper ?? result.p90;
    const span = Math.max(max - min, 1e-9);
    const pct = (value: number) => Math.max(0, Math.min(100, ((value - min) / span) * 100));
    return spreadMarkers([
      { key: 'P10', pos: pct(result.p10) },
      { key: 'P50', pos: pct(result.p50) },
      { key: 'P90', pos: pct(result.p90) },
    ]);
  }, [result]);

  if (!result) {
    return (
      <section className="distribution-panel">
        <div className="distribution-heading">
          <div className="panel-title">{title}</div>
          <span className="unit-note">SEEDED 10,000 TRIALS</span>
        </div>
        <div className="panel-body">
          <div className="empty-state">
            {blockedReason ??
              'Monte Carlo distribution unavailable: requires valid WACC (> g + 50 bps), valid RONIC (> g), diluted shares > 0, and current price > 0.'}
          </div>
        </div>
      </section>
    );
  }

  const min = result.histogram[0]?.lower ?? result.p10;
  const max = result.histogram.at(-1)?.upper ?? result.p90;
  const span = Math.max(max - min, 1e-9);
  const pct = (value: number) => Math.max(0, Math.min(100, ((value - min) / span) * 100));
  const svgX = (value: number) => (pct(value) / 100) * 600;
  const maxCount = Math.max(...result.histogram.map(bin => bin.count), 1);
  const barWidth = 600 / Math.max(result.histogram.length, 1);
  const activeBin = activeBinIndex !== null ? result.histogram[activeBinIndex] ?? null : null;
  const activePct = activeBinIndex !== null ? ((activeBinIndex + 0.5) / result.histogram.length) * 100 : 50;
  const currentPct = Math.max(9, Math.min(91, pct(currentPrice)));

  const tooltipStyle =
    activePct < 24
      ? { left: '0%', top: 18 }
      : activePct > 76
        ? { right: '0%', top: 18 }
        : { left: `${activePct}%`, top: 18, transform: 'translateX(-50%)' };

  return (
    <section className="distribution-panel">
      <div className="distribution-heading">
        <div className="panel-title">{title}</div>
        <span className="unit-note">
          SEEDED · {formatNumber(result.trials, currency, 0)} TRIALS · {result.histogram.length} BINS
        </span>
      </div>

      <div className="distribution-stats">
        <span>
          P10 <b>{formatMoney(result.p10, currency, 2)}</b>
        </span>
        <span>
          P25 <b>{formatMoney(result.p25, currency, 2)}</b>
        </span>
        <span>
          P50 <b>{formatMoney(result.p50, currency, 2)}</b>
        </span>
        <span>
          P75 <b>{formatMoney(result.p75, currency, 2)}</b>
        </span>
        <span>
          P90 <b>{formatMoney(result.p90, currency, 2)}</b>
        </span>
        <span>
          MEAN <b>{formatMoney(result.mean, currency, 2)}</b>
        </span>
        <span>
          P(UNDERVALUED){' '}
          <b className={result.probUndervalued >= 50 ? 'positive-ink' : 'negative-ink'}>
            {result.probUndervalued.toFixed(1)}%
          </b>
        </span>
      </div>

      <div className="distribution-chart">
        <div
          className="distribution-plot"
          style={{ display: 'flex', flexDirection: 'column' }}
        >
          {markerPositions.map(marker => (
            <span
              key={marker.key}
              className="distribution-marker"
              style={{ left: `${marker.pos}%` }}
            >
              {marker.key}
            </span>
          ))}

          <svg
            viewBox="0 0 600 100"
            preserveAspectRatio="none"
            style={{ flex: '1 1 0', minHeight: 56, height: 'auto' }}
            role="img"
            aria-label={`Monte Carlo price distribution: P10 ${formatMoney(result.p10, currency, 2)}, median P50 ${formatMoney(result.p50, currency, 2)}, P90 ${formatMoney(result.p90, currency, 2)}, current price ${formatMoney(currentPrice, currency, 2)}`}
          >
            {result.histogram.map((bin, index) => {
              const height = bin.count > 0 ? Math.max(2, (bin.count / maxCount) * 88) : 0;
              const isUndervalued = currentPrice > 0 && bin.midpoint > currentPrice;
              const isActive = activeBinIndex === index;
              const rangeLabel = `${formatMoney(bin.lower, currency, 2)}–${formatMoney(bin.upper, currency, 2)}`;
              return (
                <g key={index}>
                  <rect
                    x={index * barWidth + 1.5}
                    y={98 - height}
                    width={Math.max(1.5, barWidth - 3)}
                    height={height}
                    rx={1}
                    fill={isUndervalued ? 'var(--positive)' : 'var(--muted)'}
                    fillOpacity={isActive ? 0.96 : isUndervalued ? 0.74 : 0.45}
                  />
                  <rect
                    x={index * barWidth}
                    y={0}
                    width={barWidth}
                    height={100}
                    fill="transparent"
                    tabIndex={0}
                    role="button"
                    aria-label={`${rangeLabel}: ${formatNumber(bin.count, currency, 0)} trials (${(bin.density * 100).toFixed(1)}%)`}
                    onMouseEnter={() => setActiveBinIndex(index)}
                    onFocus={() => setActiveBinIndex(index)}
                    onMouseLeave={() => setActiveBinIndex(current => (current === index ? null : current))}
                    onBlur={() => setActiveBinIndex(current => (current === index ? null : current))}
                  />
                </g>
              );
            })}

            <line
              x1={svgX(result.p10)}
              x2={svgX(result.p10)}
              y1="4"
              y2="98"
              stroke="var(--ink-2)"
              strokeOpacity="0.6"
              strokeWidth="1"
              pointerEvents="none"
            />
            <line
              x1={svgX(result.p50)}
              x2={svgX(result.p50)}
              y1="0"
              y2="98"
              stroke="var(--ink)"
              strokeWidth="1.5"
              pointerEvents="none"
            />
            <line
              x1={svgX(result.p90)}
              x2={svgX(result.p90)}
              y1="4"
              y2="98"
              stroke="var(--ink-2)"
              strokeOpacity="0.6"
              strokeWidth="1"
              pointerEvents="none"
            />
            {currentPrice > 0 && (
              <line
                x1={svgX(currentPrice)}
                x2={svgX(currentPrice)}
                y1="0"
                y2="100"
                stroke="var(--negative)"
                strokeWidth="1.5"
                strokeDasharray="3 3"
                pointerEvents="none"
              />
            )}
            <line x1="0" x2="600" y1="98" y2="98" stroke="var(--line)" strokeWidth="1" pointerEvents="none" />
          </svg>

          {currentPrice > 0 && (
            <span className="distribution-market-tag" style={{ left: `${currentPct}%` }}>
              CURRENT
            </span>
          )}

          {activeBin && (
            <div className="distribution-tooltip" role="status" style={tooltipStyle}>
              {formatMoney(activeBin.lower, currency, 2)}–{formatMoney(activeBin.upper, currency, 2)} ·{' '}
              {formatNumber(activeBin.count, currency, 0)} ({(activeBin.density * 100).toFixed(1)}%)
            </div>
          )}
        </div>
      </div>

      <div className="distribution-axis">
        <span>{formatMoney(min, currency, 0)}</span>
        <span>WINSORIZED &lt;P01 / &gt;P99 OUTER BINS</span>
        <span>{formatMoney(max, currency, 0)}</span>
      </div>
      <div className="panel-footer">
        <span className="positive-ink">EMERALD: BIN &gt; CURRENT</span>
        <span>HOVER OR TAB BINS FOR COUNT</span>
      </div>
    </section>
  );
}
