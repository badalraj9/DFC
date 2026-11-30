type FormulaSection = {
  id: string;
  index: string;
  title: string;
  badge?: string;
  formula: string;
  note: string;
};

const FORMULAS: FormulaSection[] = [
  {
    id: 'sec-01',
    index: '01',
    title: '01 / TWO-STAGE REVENUE',
    formula:
      'Revenueₜ = Revenueₜ₋₁ × (1 + gₜ)\nYears 1–5: gₜ = Stage-1 Revenue CAGR\nYears 6–10: gₜ = g₁₋₅ + (g_terminal − g₁₋₅) × (t − 5) / 5',
    note: 'The explicit Stage-1 period holds the Stage-1 Revenue CAGR constant across Years 1–5. Stage-2 (Years 6–10) fades growth in five equal linear increments: Year 6 completes one-fifth of the convergence and Year 10 reaches exact terminal growth.'
  },
  {
    id: 'sec-02',
    index: '02',
    title: '02 / MARGIN FADE & NOPAT',
    formula:
      'Years 1–5: EBIT Marginₜ = Target EBIT Margin\nYears 6–10: EBIT Marginₜ = Margin₅ + (Long-Run Margin − Margin₅) × (t − 5) / 5\nEBITₜ = Revenueₜ × EBIT Marginₜ\nNOPATₜ = EBITₜ × (1 − Tax Rate)',
    note: 'Target EBIT Margin applies across Years 1–5, then fades linearly over Years 6–10 toward Long-Run EBIT Margin. Notice that Long-Run EBIT Margin serves both as the Year 10 fade endpoint and the Year 11 terminal NOPAT margin.'
  },
  {
    id: 'sec-03',
    index: '03',
    title: '03 / UNLEVERED FREE CASH FLOW',
    formula:
      'D&Aₜ = Revenueₜ × D&A% · CapExₜ = Revenueₜ × CapEx%\nΔNWCₜ = (Revenueₜ − Revenueₜ₋₁) × NWC%\nUFCFₜ = NOPATₜ + D&Aₜ − CapExₜ − ΔNWCₜ\nEBITDAₜ = EBITₜ + D&Aₜ',
    note: 'A positive NWC percentage acts as a cash outflow whenever revenue expands and a cash release if revenue contracts. Depreciation, CapEx, and operating margins scale with revenue, while working capital intensity scales with incremental revenue.'
  },
  {
    id: 'sec-04',
    index: '04',
    title: '04 / MID-YEAR PRESENT VALUE',
    formula:
      'Discount Factorₜ = 1 ÷ (1 + WACC)^(t − 0.5), t = 1…10\nPV(UFCFₜ) = UFCFₜ × Discount Factorₜ\nPV(TV₁₀) = TV₁₀ ÷ (1 + WACC)¹⁰\nEnterprise Value = Σ PV(UFCF₁…₁₀) + PV(TV₁₀)',
    note: 'Explicit annual cash flows use the mid-year discounting convention (exponent t − 0.5) to reflect continuous intra-year cash generation. Terminal value is valued at the end of Year 10 and discounted ten full periods.'
  },
  {
    id: 'sec-05',
    index: '05',
    title: '05 / VALUE DRIVER TERMINAL & RONIC GUARD',
    badge: 'RONIC > g GUARD',
    formula:
      'Revenue₁₁ = Revenue₁₀ × (1 + g)\nNOPAT₁₁ = Revenue₁₁ × Long-Run EBIT Margin × (1 − Tax Rate)\nTV₁₀ = NOPAT₁₁ × (1 − g / RONIC) ÷ (WACC − g)\nDefault: RONIC = WACC · Optional override when enabled (RONIC > 0)',
    note: 'The Value Driver formula ties terminal reinvestment (g / RONIC) directly to return on new invested capital. Two strict stability guards apply in Value Driver mode: WACC must exceed terminal growth by more than 50 bps (WACC > g + 0.50%), and any active RONIC must strictly exceed terminal growth (RONIC > g). If an enabled RONIC override is ≤ terminal g, reinvestment reaches or exceeds 100% of NOPAT and the valuation returns N/A with an explicit blocker diagnostic.'
  },
  {
    id: 'sec-06',
    index: '06',
    title: '06 / EXIT MULTIPLE & DUAL SENSITIVITY GRIDS',
    badge: 'DUAL 5×5 GRIDS',
    formula:
      'TV₁₀ = EBITDA₁₀ × Exit EV / EBITDA\nImplied Perpetuity g = ((TV₁₀ × WACC − UFCF₁₀) ÷ (TV₁₀ + UFCF₁₀)) × 100\nValue Driver Grid: WACC × Terminal Growth g (5 × 5)\nExit Multiple Grid: WACC × Exit EV / EBITDA (5 × 5)',
    note: 'In Exit Multiple mode, terminal value equals Year 10 EBITDA multiplied by the exit EV/EBITDA multiple, RONIC override controls are disabled (no effect), and the engine reports the implied perpetuity growth rate for sanity checking (warning above 5%). Studio and exported XLSX workbooks compute full 5×5 sensitivity matrices for BOTH methods: WACC × g under Value Driver and WACC × Exit EV/EBITDA under Exit Multiple, honoring all rate and RONIC guards cell-by-cell.'
  },
  {
    id: 'sec-07',
    index: '07',
    title: '07 / HAMADA + CAPM COST OF CAPITAL',
    formula:
      'D/E = (D/V) ÷ (1 − D/V), D/V ∈ [0, 0.999]\nβL = βU × [1 + (1 − Tax Rate) × D/E]\nCost of Equity = Risk-Free Rate + βL × Equity Risk Premium\nWACC = (E/V) × Cost of Equity + (D/V) × Cost of Debt × (1 − Tax Rate)',
    note: 'Rate inputs are entered as percentage points in the interface and converted to decimals at calculation boundaries. Curated presets reconcile WACC to CAPM at 2 decimal places; analysts can sync WACC from CAPM inputs or test independent WACC overrides in Studio.'
  },
  {
    id: 'sec-08',
    index: '08',
    title: '08 / REVERSE DCF SOLVER',
    formula:
      'Solve for Stage-1 g₁₋₅ ∈ [−90%, +150%] such that:\nImplied Share Price(g₁₋₅) = Current Market Price\nCAGR Spread = Implied Market CAGR − Active Case Stage-1 CAGR',
    note: 'A safeguarded hybrid bisection and Newton-Raphson solver uses centered finite-difference derivatives (h = 1e-4), up to 24 iterations, and 1e-5 price/CAGR convergence tolerance. It requires positive Current Market Price, positive Diluted Shares, and a sign-changing root bracket over [−90%, +150%]; otherwise Reverse DCF outputs return N/A.'
  },
  {
    id: 'sec-09',
    index: '09',
    title: '09 / CORRELATED MONTE CARLO & TAIL WINSORIZATION',
    badge: 'P01–P99 WINSORIZED',
    formula:
      '10,000 seeded trials · FNV-1a input hash → mulberry32 → Box-Muller normals → Cholesky factor\nρ(growth, margin) = +0.35 · ρ(growth, WACC) = −0.25 · ρ(margin, WACC) = −0.20\nShocks: Stage-1 g ∈ [−80%, 120%] · Y1–5 EBIT Margin ∈ [0%, 85%] · WACC ≥ g + 0.5001%',
    note: 'Each trial shocks Stage-1 revenueGrowth, Year 1–5 ebitMargin (keeping longRunEbitMargin fixed as the Stage-2 fade anchor), and WACC (clamped to [2%, 40%] and floored at terminalGrowth + 50.01 bps). Percentiles (P10, P25, P50, P75, P90), mean, and P(Undervalued) use all valid trials (requiring ≥ 95% valid runs). The 24-bin histogram spans [P01, P99] and Winsorizes extreme outliers below P01 or above P99 into the outermost tail bins so outliers do not compress the core distribution.'
  },
  {
    id: 'sec-10',
    index: '10',
    title: '10 / EQUITY BRIDGE, SHARE GUARD & LIVE PROVENANCE',
    badge: 'RATE + SHARE GUARDS',
    formula:
      'Equity Value = Enterprise Value + Cash − Debt\nImplied Share Price = Equity Value ÷ Diluted Shares (when Diluted Shares > 0)\nUpside % = (Implied Share Price ÷ Current Market Price − 1) × 100',
    note: 'Enterprise Value and Equity Value always remain inspectable whenever terminal capital rate guards pass (WACC > g + 50 bps and, under Value Driver, RONIC > g). When Diluted Shares are missing or nonpositive (shares ≤ 0), impliedPrice, upside, Reverse DCF, and Monte Carlo price distributions are intentionally suppressed to N/A rather than producing invalid per-share values. TV / EV > 85% triggers a concentration warning badge. Live fundamentals resolve via /api/fundamentals (Yahoo Finance quotes, statements, and 2Y weekly beta; GBp/GBX normalized to GBP) with preset fallbacks when offline.'
  }
];

export function MethodologyPage() {
  return (
    <div className="page-grid terminal-view methodology-page">
      <aside className="page-rail">
        <div className="eyebrow">
          <span>VALU.SH / ENGINE SPEC</span>
          <span className="eyebrow-index">QUANT REV 03</span>
        </div>

        <h1 className="display-title">Understand the model.</h1>

        <p className="body-copy">
          Ten-year two-stage DCF with competitive fade, Value Driver &amp; Exit Multiple terminal
          engines, mid-year discounting, Reverse DCF, dual 5×5 sensitivity matrices, and correlated
          Monte Carlo simulation.
        </p>

        <section className="panel" aria-label="Section index">
          <div className="panel-header">
            <h2 className="panel-title">Explore the methodology</h2>
            <span className="panel-index">01—10</span>
          </div>
          <div className="panel-body">
            <nav className="formula-toc" aria-label="Methodology sections">
              {FORMULAS.map((item) => (
                <a key={item.id} className="formula-toc-link" href={`#${item.id}`}>
                  {item.title}
                </a>
              ))}
            </nav>
          </div>
        </section>

        <section className="panel" aria-label="Engine guards summary">
          <div className="panel-header">
            <h2 className="panel-title">Model guardrails</h2>
            <span className="badge badge-warning">STRICT</span>
          </div>
          <div className="panel-body">
            <div className="ledger">
              <div className="ledger-row">
                <span>Rate Buffer</span>
                <strong className="negative-ink">WACC &gt; g + 50 bps</strong>
              </div>
              <div className="ledger-row">
                <span>RONIC Guard</span>
                <strong>RONIC &gt; terminal g</strong>
              </div>
              <div className="ledger-row">
                <span>Share Guard</span>
                <strong>Shares &gt; 0 for price</strong>
              </div>
              <div className="ledger-row">
                <span>Simulation</span>
                <strong>10,000 seeded trials</strong>
              </div>
              <div className="ledger-row">
                <span>Histogram</span>
                <strong>[P01, P99] Winsorized</strong>
              </div>
            </div>
          </div>
        </section>

        <div className="tooltip-note">
          Units: Monetary figures in local reporting currency millions; diluted shares in millions;
          share prices in local currency units per share.
        </div>
      </aside>

      <div className="page-content">
        <header className="page-header">
          <div>
            <div className="eyebrow">
              <span>MATHEMATICAL SPECIFICATION</span>
              <span>DCF / CAPM / NUMERICAL METHODS</span>
            </div>
            <h2 className="large-title">Model conventions &amp; engine guards</h2>
          </div>
          <span className="badge badge-positive">SYNCHRONIZED WITH ENGINE SOURCE</span>
        </header>

        <div className="theory-list">
          {FORMULAS.map((item) => (
            <section id={item.id} className="theory-item" key={item.id}>
              <div className="eyebrow">
                <span>{item.title}</span>
                {item.badge && <span className="badge badge-warning">{item.badge}</span>}
              </div>
              <pre className="theory-formula">{item.formula}</pre>
              <p className="theory-note">{item.note}</p>
            </section>
          ))}
        </div>

        <section className="panel">
          <div className="panel-header">
            <h3 className="panel-title">Transparent by design</h3>
            <span className="badge">DETERMINISTIC LOCAL EXECUTION</span>
          </div>
          <div className="panel-body">
            <p className="theory-note">
              <code>DCFInputs</code>, <code>DCFResult</code>, <code>SensitivityCell</code>,{' '}
              <code>ExitSensitivityCell</code>, and <code>MonteCarloResult</code> are explicit
              TypeScript interfaces. All valuation math runs client-side with zero hidden side
              effects; the Monte Carlo PRNG seed is deterministically hashed from the active{' '}
              <code>DCFInputs</code> object.
            </p>
          </div>
          <div className="panel-footer">
            <span>
              PRESETS HYDRATE LIVE FUNDAMENTALS ON DEMAND VIA YAHOO FINANCE · NOT INVESTMENT ADVICE
            </span>
            <span>VALU.SH QUANT SPEC REV 03</span>
          </div>
        </section>
      </div>
    </div>
  );
}

