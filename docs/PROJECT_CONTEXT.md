# Project Context

## Product

VALU.SH is a DCF Valuation Studio built for transparent, responsive scenario analysis. The SPA runs entirely in the browser with no login wall or database. Live fundamentals are fetched through one small server-side function; its demo presets are illustrative and are used as a fallback when live data is unavailable.

## Architecture

- Vite, React, TypeScript, React Router, Tailwind CSS 4, SheetJS, and custom CSS/SVG visualizations.
- Routes: `/` Overview screener, `/sandbox` Studio, `/compare` cases/distribution, `/methodology` quantitative specification.
- Shared state and Bear/Base/Bull scenarios are held in React Context and persisted in localStorage. Legacy v2 inputs migrate into the current DCF schema.
- Vercel SPA rewrites map unmatched routes to `index.html`; static files and the API are resolved before the rewrite.
- `api/fundamentals.ts` fetches Yahoo quotes/financials, normalizes currency and units, and is served by a Vite dev middleware locally and as a Vercel serverless function in production. Successful responses set `Cache-Control: s-maxage=3600, stale-while-revalidate=86400`; beta chart calls are time-bounded and non-critical, so outages degrade to a clamped summary beta or 1.0.
- Pure model code is in `src/lib/dcf-engine.ts`; presets and model state are in `src/lib/presets.ts` and `src/context/ValuationContext.tsx`.

## Quant conventions

- `DCFInputs` uses one Stage-1 revenue CAGR for years 1-5. Years 6-10 fade growth to terminal g and EBIT margin to long-run margin.
- The engine returns ten annual UFCF projections, mid-year present values, a Year 10 terminal value, and the EV/equity bridge.
- Value Driver terminal value: `NOPAT_11 * (1 - g/RONIC) / (WACC - g)`. RONIC defaults to WACC; Exit EV/EBITDA is the alternative.
- Rates in the UI are percentage points. The invalid terminal guard is `WACC <= g + 0.005` in decimal rates (50 bps).
- WACC uses Hamada levered beta, CAPM cost of equity, and the after-tax debt cost.
- Live levered beta is calculated from 2 years of weekly adjusted returns against a regional benchmark (`^NSEI` for `.NS`/`.BO`, `^FTSE` for `.L`, `^GSPTSE` for `.TO`, `^GSPC` otherwise) and clamped to [0.2, 3.0]. Yahoo's clamped summary beta and then 1.0 are fallbacks; `betaSource` and `benchmarkTicker` are returned and shown in the CAPM breakdown.
- Reverse DCF solves the market-implied Stage-1 CAGR. Monte Carlo uses 10,000 seeded, correlated trials and produces percentile statistics plus 24 histogram bins.
- Missing/non-positive shares preserve enterprise and equity values but suppress per-share, reverse DCF, and Monte Carlo outputs.
- The WACC/g sensitivity grid is always computed with Value Driver terminal value and is hidden when Exit Multiple is active.
- Live fundamentals are converted from `financialCurrency` to the quote currency before monetary inputs are derived. `debtWeight = debt / (debt + marketCap)` uses one currency for both terms, so the un-levering in the API and the Hamada re-levering in the engine share a single D/E definition.
- See [MODEL_NOTES.md](MODEL_NOTES.md) for the full formulas and conventions.

## Visual system

- VALU.SH uses a dark matte terminal palette with a warm-paper theme toggle, serif wordmark, technical monospace readouts, and a shared 1px hairline grid.
- No rounded dashboard cards, drop shadows, gradient washes, or transition delays. Custom tick sliders and inline readouts respond synchronously.
- Studio offers 5-year and 10-year fade schedule views, sensitivity, football field, and Monte Carlo density strip. Compare shows case metrics and the active case distribution.

## Export and persistence

- XLSX sheets: Assumptions, Projections, EV Bridge, Sensitivity, Monte Carlo, and hidden formula-backed Sensitivity Detail. TV/EV is a live formula; market-implied CAGR, CAGR spread, and Monte Carlo probability are labeled snapshots.
- CSV is available by Shift-clicking Export. `Command+E` / `E` exports XLSX.
- `isDCFInputs`, `parseDCFInputs`, and `serializeDCFInputs` support typed model JSON validation and serialization.
- `serializeSnapshot` / `parseSnapshot` in `company-loader.ts` provide a portable offline JSON format (company identity + active assumptions) with range clamping and safe defaults; the Studio exposes it as `EXPORT JSON` / `IMPORT JSON`.

## History

- The two user-provided reference projects were reviewed and documented in [REFERENCE_REVIEW.md](REFERENCE_REVIEW.md). Their source was not copied.
- The project was converted from the initial Next.js concept to a static Vite SPA, then redesigned as VALU.SH.
- 2026-11-18: Implemented the ten-year fade engine, Value Driver/Exit terminal methods, mid-year discounting, Hamada-CAPM WACC, reverse DCF, deterministic correlated Monte Carlo, Studio/Compare histograms, and the updated formula-backed workbook.
- 2026-11-25: Audit follow-up. Cross-currency normalization and matching D/E for live beta, honest base-year labels, Value Driver sensitivity disclosure, Node >= 22 pin, and documentation reconciliation.
- Verification: `npm test` (engine, XLSX, and fundamentals suites) and `npm run build` both pass. On Node 20 `yahoo-finance2` prints a runtime warning; Node >= 22 is pinned in `package.json`.
