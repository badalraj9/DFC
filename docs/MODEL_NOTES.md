# Quantitative Model Notes

The deterministic client-side engine is `src/lib/dcf-engine.ts`. It exports `DCFInputs`, `DCFResult`, and `MonteCarloResult`, plus JSON schema validation and serialization helpers.

## Units and conventions

- Monetary values are millions of the selected local currency; diluted shares are millions; share prices use local currency per share.
- UI rate inputs are percentage points (for example, 8.50 means 8.50%). The engine converts rates to decimals when applying discounting and terminal formulas.
- Terminal guard: WACC must exceed terminal growth by more than 0.005 in decimal terms, or 50 basis points.
- UFCF uses year-end operations with a mid-year present-value convention for years 1-10. Terminal value at Year 10 is discounted ten full periods.

## Ten-year two-stage forecast

- Years 1-5 use one Stage-1 Revenue CAGR and the target EBIT margin.
- Years 6-10 linearly fade revenue growth to terminal growth and EBIT margin to the long-run EBIT margin. Each fades in five equal steps; Year 10 reaches the terminal assumptions.
- EBIT = Revenue x EBIT Margin; NOPAT = EBIT x (1 - Tax Rate).
- D&A and CapEx equal Revenue times their respective percentages.
- Change in NWC = (Revenue_t - Revenue_(t-1)) x NWC%. Positive NWC% is a cash use.
- UFCF = NOPAT + D&A - CapEx - Change in NWC.
- PV(UFCF_t) = UFCF_t / (1 + WACC)^(t - 0.5), for t=1..10.

## Terminal value and bridge

- Value Driver TV_10 = NOPAT_11 x (1 - g/RONIC) / (WACC - g).
- RONIC defaults to WACC. The optional override is accepted only when RONIC exceeds terminal growth.
- Exit Multiple TV_10 = EBITDA_10 x exit EV/EBITDA multiple.
- EV = sum(PV explicit UFCF_1..10) + PV(TV_10).
- Equity Value = EV + cash - debt. Implied Share Price = Equity Value / diluted shares when shares are finite and positive.
- Missing or zero shares preserve EV/equity but suppress per-share outputs, reverse DCF, and Monte Carlo.
- Present value of TV above 85% of EV triggers a visible risk diagnostic.

## WACC, reverse DCF, and simulation

- Hamada beta = unlevered beta x [1 + (1 - tax rate) x D/E], with D/E derived from debt-to-capital.
- For live fundamentals, levered beta is realized from two years of weekly adjusted closes: Cov(Rstock, Rindex) / Var(Rindex) over at least 52 UTC-week-aligned returns, clamped to [0.2, 3.0]. Benchmarks: `^NSEI` for `.NS`/`.BO`, `^FTSE` for `.L`, `^GSPTSE` for `.TO`, `^GSPC` otherwise. Yahoo's summary beta is a clamped fallback, then 1.0. The response exposes `betaSource` (`calculated-2y-weekly`, `yahoo-summary`, `fallback`) and `benchmarkTicker`.
- Cost of Equity = Risk-Free Rate + Levered Beta x ERP.
- WACC = E/V x Cost of Equity + D/V x Cost of Debt x (1 - Tax Rate).
- Reverse DCF uses a safeguarded Newton-Raphson solve of Stage-1 CAGR, capped at 24 iterations with a 1e-5 price/CAGR tolerance. If the bounded domain has no valid root, output is N/A.
- Monte Carlo runs 10,000 deterministic trials using Box-Muller normal draws and Cholesky-correlated Stage-1 growth, EBIT margin, and WACC. Volatility inputs are visible in Studio; correlations are +0.35 (growth/margin), -0.25 (growth/WACC), and -0.20 (margin/WACC).
- Simulated WACC is floored at terminal growth plus 50 bps to retain valid trials. Outputs include P10/P25/median/P75/P90, mean, probability undervalued, and a 24-bin histogram.

## Workbook

The XLSX includes Assumptions, ten-year Projections, EV Bridge, Sensitivity, and Monte Carlo sheets. A hidden Sensitivity Detail sheet contains formula-backed forecasts for every WACC/g matrix cell, including the changing growth fade. Workbook formulas recalculate on open. CSV export is available from the top bar with Shift-click.
