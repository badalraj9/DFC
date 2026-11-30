# VALU.SH - DCF Valuation Studio

A client-side React and TypeScript valuation tool with an editorial terminal interface, local scenario persistence, deterministic DCF calculations, and formula-backed XLSX export.

## Run locally

Requires Node.js >= 22.0.0 (`yahoo-finance2`).

```bash
npm install
npm run dev
```

Run `npm test` for the engine and data-normalization suite, and `npm run build` for the static production build. Vercel serves `dist/`; `vercel.json` rewrites unmatched SPA route requests to `index.html`.

## Routes

- `/` - Overview screener and company presets.
- `/sandbox` - Valuation Studio, scenario controls, DCF schedule, sensitivity grid, and football field.
- `/compare` - Bear, Base, and Bull comparison.
- `/methodology` - DCF, CAPM, terminal value, and equity bridge conventions.

The application uses React Context and localStorage. There is no login or database. Live fundamentals are fetched from Yahoo Finance through a small server-side endpoint (`api/fundamentals.ts`): the Vite dev server exposes it at `/api/fundamentals` during development, and Vercel runs the same module as a serverless function in production. If that endpoint is unavailable, the UI falls back to clearly labeled preset assumptions. Preset inputs are illustrative. Financial amounts use millions of each company's local currency, shares use millions, and per-share values use local currency. When Yahoo reports financials in a different currency than the quote (for example, `INFY.NS` quotes in INR but reports in USD), the endpoint converts monetary fields through the Yahoo FX quote before deriving any valuation inputs.

## Model

Calculations are isolated in `src/lib/dcf-engine.ts`:

```text
Change in NWC = (Revenue_t - Revenue_(t-1)) * NWC%
UFCF = NOPAT + D&A - CapEx - Change in NWC
```

The engine supports a 10-year two-stage fade, Value Driver or exit EV/EBITDA terminal value, mid-year discounting, Hamada/CAPM WACC, reverse DCF, deterministic correlated Monte Carlo, strict rate/share guards, and an EV-to-equity bridge. See [docs/MODEL_NOTES.md](docs/MODEL_NOTES.md) and [docs/PROJECT_CONTEXT.md](docs/PROJECT_CONTEXT.md).

## Controls and exports

- `1` / `2` / `3` switch Bear / Base / Bull.
- `R` resets the active scenario.
- `E` or `Command+E` exports XLSX; `Shift+E` exports CSV.
- `Alt+T` toggles dark and light themes.
- `/` focuses the company selector.
- Shift-click the Export control to download CSV.
- `EXPORT JSON` / `IMPORT JSON` in the Studio control rail move the active company and its assumptions as a portable snapshot for offline or private models. Imported fields are clamped to the UI ranges and missing fields are defaulted.

Successful fundamentals responses are cached at the CDN with `s-maxage=3600, stale-while-revalidate=86400` to reduce Yahoo traffic. Chart history is non-critical: a failed or timed-out beta fetch degrades to the clamped Yahoo summary beta, then 1.0.

The XLSX workbook includes Assumptions, 10-year Projections, EV Bridge, Sensitivity, Monte Carlo, and hidden formula-backed Sensitivity Detail sheets. Formula cells use cross-sheet references and recalculate on open. TV/EV is a live formula; market-implied CAGR, CAGR spread, and Monte Carlo probability are labeled snapshots because they require an iterative solve or simulation.

## References

`docs/REFERENCE_REVIEW.md` records the two user-provided DCF projects and the model corrections drawn from review. Their code remains reference material and was not copied.
