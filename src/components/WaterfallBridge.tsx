import { useMemo, useState } from 'react';
import { compactMoney, formatMoney, type CurrencyCode } from '../lib/format';

export type WaterfallBridgeProps = {
  pvExplicitFcf: number;
  pvTerminalValue: number;
  enterpriseValue: number;
  cash: number;
  debt: number;
  equityValue: number;
  shares: number | null;
  currency: CurrencyCode;
};

type BridgeStep = {
  id: string;
  label: string;
  start: number;
  end: number;
  delta: number;
  isTotal: boolean;
  tone: 'positive' | 'negative' | 'neutral' | 'total';
};

export function WaterfallBridge({
  pvExplicitFcf,
  pvTerminalValue,
  enterpriseValue,
  cash,
  debt,
  equityValue,
  shares,
  currency,
}: WaterfallBridgeProps) {
  const [activeStepId, setActiveStepId] = useState<string | null>(null);

  const bridge = useMemo(() => {
    const steps: BridgeStep[] = [
      {
        id: 'pv-fcf',
        label: 'PV(UFCF)',
        start: 0,
        end: pvExplicitFcf,
        delta: pvExplicitFcf,
        isTotal: false,
        tone: pvExplicitFcf >= 0 ? 'positive' : 'negative',
      },
      {
        id: 'pv-tv',
        label: 'PV(TV)',
        start: pvExplicitFcf,
        end: enterpriseValue,
        delta: pvTerminalValue,
        isTotal: false,
        tone: pvTerminalValue >= 0 ? 'neutral' : 'negative',
      },
      {
        id: 'ev',
        label: 'EV',
        start: 0,
        end: enterpriseValue,
        delta: enterpriseValue,
        isTotal: true,
        tone: enterpriseValue >= 0 ? 'total' : 'negative',
      },
      {
        id: 'cash',
        label: '+CASH',
        start: enterpriseValue,
        end: enterpriseValue + cash,
        delta: cash,
        isTotal: false,
        tone: 'positive',
      },
      {
        id: 'debt',
        label: '−DEBT',
        start: enterpriseValue + cash,
        end: equityValue,
        delta: -debt,
        isTotal: false,
        tone: 'negative',
      },
      {
        id: 'equity',
        label: 'EQUITY',
        start: 0,
        end: equityValue,
        delta: equityValue,
        isTotal: true,
        tone: equityValue >= 0 ? 'positive' : 'negative',
      },
    ];

    const padLeft = 58;
    const padRight = 14;
    const padTop = 24;
    const padBottom = 32;
    const width = 480;
    const height = 224;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const allVals = [0, ...steps.flatMap(s => [s.start, s.end])];
    const rawMin = Math.min(...allVals);
    const rawMax = Math.max(...allVals);
    const minVal = rawMin < 0 ? rawMin * 1.18 : 0;
    const maxVal = Math.max(1, rawMax * 1.16);
    const span = Math.max(maxVal - minVal, 1);

    const yPos = (value: number) => padTop + ((maxVal - value) / span) * plotH;
    const zeroY = yPos(0);
    const slotW = plotW / steps.length;
    const barW = Math.min(44, slotW * 0.62);
    const ticks = [0, 0.25, 0.5, 0.75, 1].map(r => minVal + span * r);

    return {
      steps,
      width,
      height,
      padLeft,
      padRight,
      padTop,
      plotW,
      plotH,
      slotW,
      barW,
      yPos,
      zeroY,
      ticks,
    };
  }, [pvExplicitFcf, pvTerminalValue, enterpriseValue, cash, debt, equityValue]);

  const activeStep =
    (activeStepId ? bridge.steps.find(step => step.id === activeStepId) : null) ??
    bridge.steps[bridge.steps.length - 1]!;

  const sharesValid = shares !== null && Number.isFinite(shares) && shares > 0;
  const perShare = sharesValid ? activeStep.delta / shares : null;
  const evSharePct =
    Math.abs(enterpriseValue) > 1e-6 ? (activeStep.delta / enterpriseValue) * 100 : null;

  function fillForTone(tone: BridgeStep['tone']) {
    if (tone === 'positive') return 'var(--positive)';
    if (tone === 'negative') return 'var(--negative)';
    if (tone === 'total') return 'var(--ink)';
    return 'var(--ink-2)';
  }

  return (
    <div className="visual-card">
      <div className="visual-card-header">
        <span>EV-TO-EQUITY WATERFALL BRIDGE</span>
        <span className="unit-note">{currency} MM</span>
      </div>

      <div className="tooltip-note font-mono" role="status" style={{ marginBottom: 6 }}>
        {activeStep.label}: {compactMoney(activeStep.delta, currency)}
        {evSharePct !== null ? ` (${evSharePct.toFixed(1)}% of EV)` : ''}
        {perShare !== null ? ` · ${formatMoney(perShare, currency, 2)}/sh` : ''}
      </div>

      <div className="visual-svg-wrap">
        <svg
          viewBox={`0 0 ${bridge.width} ${bridge.height}`}
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label={`Enterprise value to equity value waterfall bridge: EV ${compactMoney(enterpriseValue, currency)}, Equity ${compactMoney(equityValue, currency)}`}
        >
          {/* Horizontal gridlines */}
          {bridge.ticks.map((tick, index) => {
            const y = bridge.yPos(tick);
            return (
              <g key={index}>
                <line
                  x1={bridge.padLeft}
                  x2={bridge.width - bridge.padRight}
                  y1={y}
                  y2={y}
                  stroke={Math.abs(tick) < 1e-6 ? 'var(--line-strong)' : 'var(--line)'}
                  strokeDasharray={Math.abs(tick) < 1e-6 ? undefined : '2 3'}
                  strokeWidth="1"
                />
                <text
                  x={bridge.padLeft - 6}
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

          {/* Step connectors */}
          {bridge.steps.slice(0, -1).map((step, index) => {
            const x1 = bridge.padLeft + index * bridge.slotW + bridge.slotW / 2 + bridge.barW / 2;
            const x2 = bridge.padLeft + (index + 1) * bridge.slotW + bridge.slotW / 2 - bridge.barW / 2;
            const y = bridge.yPos(step.end);
            return (
              <line
                key={`conn-${step.id}`}
                x1={x1}
                x2={x2}
                y1={y}
                y2={y}
                stroke="var(--line-strong)"
                strokeDasharray="2 2"
                strokeWidth="1"
              />
            );
          })}

          {/* Waterfall bars */}
          {bridge.steps.map((step, index) => {
            const cx = bridge.padLeft + index * bridge.slotW + bridge.slotW / 2;
            const yStart = bridge.yPos(step.start);
            const yEnd = bridge.yPos(step.end);
            const barTop = Math.min(yStart, yEnd);
            const barHeight = Math.max(2, Math.abs(yEnd - yStart));
            const isHovered = activeStepId === step.id;
            const labelAbove = step.isTotal ? step.end >= 0 : step.delta >= 0;
            const valueY = labelAbove ? Math.max(12, barTop - 5) : Math.min(bridge.height - 20, barTop + barHeight + 12);

            return (
              <g key={step.id}>
                {isHovered && (
                  <rect
                    x={bridge.padLeft + index * bridge.slotW + 2}
                    y={bridge.padTop}
                    width={bridge.slotW - 4}
                    height={bridge.plotH}
                    fill="var(--surface-2)"
                    fillOpacity={0.7}
                    rx={2}
                  />
                )}
                <rect
                  x={cx - bridge.barW / 2}
                  y={barTop}
                  width={bridge.barW}
                  height={barHeight}
                  rx={1}
                  fill={fillForTone(step.tone)}
                  fillOpacity={step.isTotal ? (isHovered ? 0.98 : 0.88) : isHovered ? 0.95 : 0.72}
                />
                <text
                  x={cx}
                  y={valueY}
                  textAnchor="middle"
                  className="chart-value-label"
                  fontSize={10}
                >
                  {compactMoney(step.delta, currency)}
                </text>
                <text
                  x={cx}
                  y={bridge.height - 8}
                  textAnchor="middle"
                  className={isHovered ? 'chart-value-label' : 'chart-axis-text'}
                  fontSize={10}
                >
                  {step.label}
                </text>
                <rect
                  x={bridge.padLeft + index * bridge.slotW}
                  y={bridge.padTop}
                  width={bridge.slotW}
                  height={bridge.plotH + 22}
                  fill="transparent"
                  tabIndex={0}
                  role="button"
                  aria-label={`${step.label}: ${compactMoney(step.delta, currency)}`}
                  onMouseEnter={() => setActiveStepId(step.id)}
                  onFocus={() => setActiveStepId(step.id)}
                  onMouseLeave={() => setActiveStepId(curr => (curr === step.id ? null : curr))}
                  onBlur={() => setActiveStepId(curr => (curr === step.id ? null : curr))}
                />
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
