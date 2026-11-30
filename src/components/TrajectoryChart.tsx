import { useMemo, useState } from 'react';
import type { Projection } from '../lib/dcf-engine';
import { compactMoney, formatPercent, type CurrencyCode } from '../lib/format';

export type TrajectoryChartProps = {
  projections: Projection[];
  currency: CurrencyCode;
  baseYear: number;
};

export function TrajectoryChart({ projections, currency, baseYear }: TrajectoryChartProps) {
  const [hoveredYear, setHoveredYear] = useState<number | null>(null);

  const chart = useMemo(() => {
    const padLeft = 64;
    const padRight = 46;
    const padTop = 22;
    const padBottom = 30;
    const width = 640;
    const height = 224;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const moneyValues = projections.flatMap(p => [0, p.revenue, p.ufcf]);
    const rawMin = Math.min(0, ...moneyValues);
    const rawMax = Math.max(1, ...moneyValues);
    const minMoney = rawMin < 0 ? rawMin * 1.15 : 0;
    const maxMoney = rawMax * 1.12;
    const moneySpan = Math.max(maxMoney - minMoney, 1);

    const maxMarginRaw = Math.max(15, ...projections.map(p => p.ebitMargin));
    const maxMargin = Math.ceil(maxMarginRaw / 10) * 10;

    const yMoney = (value: number) => padTop + ((maxMoney - value) / moneySpan) * plotH;
    const yMargin = (marginPct: number) =>
      padTop + (1 - Math.max(0, Math.min(maxMargin, marginPct)) / maxMargin) * plotH;
    const zeroY = yMoney(0);

    const slotW = plotW / Math.max(projections.length, 1);
    const barW = Math.min(18, Math.max(8, slotW * 0.34));

    const moneyTicks = [0, 0.25, 0.5, 0.75, 1].map(ratio => minMoney + moneySpan * ratio);
    const marginTicks = [0, 0.5, 1].map(ratio => maxMargin * ratio);

    const marginPoints = projections
      .map((row, idx) => `${(padLeft + idx * slotW + slotW / 2).toFixed(1)},${yMargin(row.ebitMargin).toFixed(1)}`)
      .join(' ');

    return {
      width,
      height,
      padLeft,
      padRight,
      padTop,
      padBottom,
      plotW,
      plotH,
      slotW,
      barW,
      zeroY,
      yMoney,
      yMargin,
      moneyTicks,
      marginTicks,
      marginPoints,
    };
  }, [projections]);

  const activeRow =
    (hoveredYear !== null ? projections.find(row => row.year === hoveredYear) : null) ??
    projections[projections.length - 1] ??
    null;

  return (
    <div className="visual-card">
      <div className="visual-card-header">
        <span>10Y REVENUE, UFCF &amp; EBIT MARGIN FADE</span>
        <div className="chart-legend">
          <span className="chart-legend-item">
            <span className="chart-swatch" style={{ background: 'var(--line-strong)' }} />
            REV
          </span>
          <span className="chart-legend-item">
            <span className="chart-swatch" style={{ background: 'var(--positive)' }} />
            UFCF
          </span>
          <span className="chart-legend-item">
            <span className="chart-swatch" style={{ background: 'var(--warning)' }} />
            EBIT %
          </span>
        </div>
      </div>

      {activeRow && (
        <div className="tooltip-note font-mono" role="status" style={{ marginBottom: 6 }}>
          {baseYear + activeRow.year}E (S{activeRow.stage}) · REV{' '}
          {compactMoney(activeRow.revenue, currency)} ({formatPercent(activeRow.growth, 1)}) · UFCF{' '}
          {compactMoney(activeRow.ufcf, currency)} · EBIT {activeRow.ebitMargin.toFixed(1)}%
        </div>
      )}

      <div className="visual-svg-wrap">
        <svg
          viewBox={`0 0 ${chart.width} ${chart.height}`}
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label="Ten-year revenue, unlevered free cash flow, and EBIT margin trajectory chart"
        >
          {/* Horizontal gridlines + Y axes */}
          {chart.moneyTicks.map((tick, index) => {
            const y = chart.yMoney(tick);
            return (
              <g key={index}>
                <line
                  x1={chart.padLeft}
                  x2={chart.width - chart.padRight}
                  y1={y}
                  y2={y}
                  stroke={Math.abs(tick) < 1e-6 ? 'var(--line-strong)' : 'var(--line)'}
                  strokeDasharray={Math.abs(tick) < 1e-6 ? undefined : '2 3'}
                  strokeWidth="1"
                />
                <text
                  x={chart.padLeft - 6}
                  y={y + 3}
                  textAnchor="end"
                  className="chart-axis-text"
                  fontSize={10}
                >
                  {compactMoney(tick, currency)}
                </text>
              </g>
            );
          })}

          {chart.marginTicks.map((tick, index) => {
            const y = chart.yMargin(tick);
            return (
              <text
                key={index}
                x={chart.width - chart.padRight + 6}
                y={y + 3}
                textAnchor="start"
                className="chart-axis-text"
                fontSize={10}
                fill="var(--warning)"
              >
                {tick.toFixed(0)}%
              </text>
            );
          })}

          {/* Stage 1 -> Stage 2 boundary */}
          {projections.length >= 6 && (
            <g>
              <line
                x1={chart.padLeft + chart.slotW * 5}
                x2={chart.padLeft + chart.slotW * 5}
                y1={chart.padTop}
                y2={chart.padTop + chart.plotH}
                stroke="var(--line-strong)"
                strokeDasharray="3 3"
                strokeWidth="1"
              />
              <text
                x={chart.padLeft + chart.slotW * 2.5}
                y={chart.padTop - 8}
                textAnchor="middle"
                className="chart-axis-text"
                fontSize={10}
              >
                STAGE 1 (Y1–Y5)
              </text>
              <text
                x={chart.padLeft + chart.slotW * 7.5}
                y={chart.padTop - 8}
                textAnchor="middle"
                className="chart-axis-text"
                fontSize={10}
              >
                STAGE 2 FADE (Y6–Y10)
              </text>
            </g>
          )}

          {/* Bars per projection year */}
          {projections.map((row, index) => {
            const cx = chart.padLeft + index * chart.slotW + chart.slotW / 2;
            const revY = chart.yMoney(row.revenue);
            const revH = Math.max(1, Math.abs(chart.zeroY - revY));
            const ufcfYVal = chart.yMoney(row.ufcf);
            const ufcfTop = Math.min(chart.zeroY, ufcfYVal);
            const ufcfH = Math.max(1, Math.abs(chart.zeroY - ufcfYVal));
            const isHovered = hoveredYear === row.year;

            return (
              <g key={row.year}>
                {isHovered && (
                  <rect
                    x={chart.padLeft + index * chart.slotW + 1}
                    y={chart.padTop}
                    width={chart.slotW - 2}
                    height={chart.plotH}
                    fill="var(--surface-2)"
                    fillOpacity={0.75}
                    rx={2}
                  />
                )}
                <rect
                  x={cx - chart.barW - 1}
                  y={Math.min(revY, chart.zeroY)}
                  width={chart.barW}
                  height={revH}
                  rx={1}
                  fill="var(--line-strong)"
                  fillOpacity={isHovered ? 0.95 : 0.65}
                />
                <rect
                  x={cx + 1}
                  y={ufcfTop}
                  width={chart.barW}
                  height={ufcfH}
                  rx={1}
                  fill={row.ufcf >= 0 ? 'var(--positive)' : 'var(--negative)'}
                  fillOpacity={isHovered ? 1 : 0.82}
                />
                <text
                  x={cx}
                  y={chart.height - 8}
                  textAnchor="middle"
                  className={isHovered ? 'chart-value-label' : 'chart-axis-text'}
                  fontSize={10}
                >
                  {baseYear + row.year}E
                </text>
              </g>
            );
          })}

          {/* EBIT Margin Fade polyline + points */}
          {projections.length > 0 && (
            <polyline
              fill="none"
              stroke="var(--warning)"
              strokeWidth="2"
              points={chart.marginPoints}
              pointerEvents="none"
            />
          )}
          {projections.map((row, index) => {
            const cx = chart.padLeft + index * chart.slotW + chart.slotW / 2;
            const cy = chart.yMargin(row.ebitMargin);
            const isHovered = hoveredYear === row.year;
            return (
              <circle
                key={`pt-${row.year}`}
                cx={cx}
                cy={cy}
                r={isHovered ? 4.5 : 3}
                fill="var(--warning)"
                stroke="var(--canvas)"
                strokeWidth="1.5"
                pointerEvents="none"
              />
            );
          })}

          {/* Interactive hit targets per year column */}
          {projections.map((row, index) => (
            <rect
              key={`hit-${row.year}`}
              x={chart.padLeft + index * chart.slotW}
              y={chart.padTop}
              width={chart.slotW}
              height={chart.plotH + 22}
              fill="transparent"
              tabIndex={0}
              role="button"
              aria-label={`${baseYear + row.year}E: Revenue ${compactMoney(row.revenue, currency)}, UFCF ${compactMoney(row.ufcf, currency)}, EBIT Margin ${row.ebitMargin.toFixed(1)}%`}
              onMouseEnter={() => setHoveredYear(row.year)}
              onFocus={() => setHoveredYear(row.year)}
              onMouseLeave={() => setHoveredYear(current => (current === row.year ? null : current))}
              onBlur={() => setHoveredYear(current => (current === row.year ? null : current))}
            />
          ))}
        </svg>
      </div>
    </div>
  );
}
