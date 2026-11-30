# Build Plan: VALU.SH Quant Upgrade

## Objective

Keep the static React/TypeScript SPA and upgrade the DCF engine and Studio to a deterministic, client-side ten-year institutional model.

## Delivery checklist

- [x] Define JSON-ready `DCFInputs`, `DCFResult`, and `MonteCarloResult` interfaces and migrate persisted v2 state.
- [x] Implement five-year explicit forecasts plus five-year linear growth and margin fade.
- [x] Add Year 10 Value Driver and Exit Multiple terminal value methods with a 50 bps WACC/g guard.
- [x] Discount explicit cash flows mid-year and terminal value at Year 10.
- [x] Implement Hamada beta, CAPM cost of equity, and WACC.
- [x] Implement a bounded Newton-Raphson reverse DCF solver (max 24 iterations, 1e-5 tolerance).
- [x] Implement deterministic 10,000-trial correlated Monte Carlo with Box-Muller draws, Cholesky correlation, quantiles, probability, and 24-bin histogram.
- [x] Add market-implied CAGR and P(Undervalued) KPIs, 5Y/10Y schedule toggle, and density strips in Studio and Compare.
- [x] Upgrade formula-backed XLSX projections, value-driver sensitivity formula details, and Monte Carlo export.
- [x] Update methodology, model notes, and project context.
- [x] Install dependencies; `npm run build` produces the static production bundle in `dist/`.
- [x] Add engine guardrail tests and a cross-currency fundamentals normalization test; `npm test` passes.
- [x] Normalize cross-currency financials through Yahoo FX before deriving inputs; use one D/E definition for API un-levering and engine re-levering.
- [x] Label the base period from the data's fiscal date (live) or per-preset year (presets); mark the WACC/g grid as Value Driver TV and hide it under Exit Multiple.
- [x] Pin Node >= 22, remove the leftover empty `app/api/ticker/` folder, and reconcile the README/project docs with the live API and passing build.

## Key conventions

- Rates enter as percentage points; engine converts to decimal rates.
- The 0.005 terminal guard means 50 basis points.
- RONIC defaults to WACC; an override must exceed terminal growth.
- Monte Carlo standard deviations are explicit inputs (5.0 pp growth, 2.0 pp EBIT margin, 0.75 pp WACC by default). Correlations are +0.35 growth/margin, -0.25 growth/WACC, and -0.20 margin/WACC.
- Invalid trials are kept inside the model guard by flooring sampled WACC at terminal growth plus 50 bps.
- Missing shares preserve EV/equity but suppress per-share, reverse DCF, and Monte Carlo outputs.

## Verification

- `npm test` runs the DCF engine guardrails, the cross-currency normalization suite, and workbook structure checks.
- `npm run build` runs `tsc --noEmit` across `src` and `api`, then produces the production bundle in `dist/`.
- On Node 20 `yahoo-finance2` emits a runtime version warning; Node >= 22 is pinned in `package.json` and required for production.
