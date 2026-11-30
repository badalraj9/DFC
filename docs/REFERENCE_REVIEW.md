# DCF Reference Review

Reviewed locally cloned source on 2026-11-18. This is an analysis record only; no reference code was copied or executed, and the app has not been changed from this review.

## Repositories inspected

1. [AdityabhatiaQuant/DCF-automatic-valuation-Tool](https://github.com/AdityabhatiaQuant/DCF-automatic-valuation-Tool)
   - `DCF.py`: short Streamlit app with risk-free-rate scraping, CAPM/WACC inputs, manual or growth-based revenue, EBITDA-to-EBIT conversion, tax, D&A add-back, CapEx, and working-capital cash flow. The checked-in file stops after presenting forecast FCF; it does not contain terminal value, discounting, EV/equity bridge, per-share valuation, or sensitivity despite the broader README description.
   - `TEST1.py`: separate larger Streamlit implementation with industry defaults, annual revenue/margin inputs, DCF, Gordon Growth, WACC/growth sensitivity, Monte Carlo, and several additional visual/summary sections. It is a monolithic exploratory implementation; it should not be treated as a clean production model.
2. [Jomoro19/dcf-valuation-app](https://github.com/Jomoro19/dcf-valuation-app)
   - `app.py`: a fuller DCF implementation with Yahoo Finance data extraction/normalization, five-year forecast, Gordon Growth or exit-multiple terminal value, EV-to-equity bridge, sensitivity grid, warnings/fallbacks, and a valuation bridge.

## What is mathematically sound and useful as a reference

- Both full calculation paths use the standard FCFF structure: `NOPAT + D&A - CapEx - ΔNWC`.
- EBITDA-to-EBIT conversion in `TEST1.py` is `EBITDA - D&A`; the detailed path in the second app uses the same relation. Applying tax to EBIT to get NOPAT is correct when the model's tax assumption is applied consistently.
- Year-end discounting of year-t cash flows by `(1 + WACC)^t` is consistent. Discounting terminal value by the final explicit-period discount factor is also correct.
- Gordon Growth terminal value is `FCF_n × (1 + g) / (WACC - g)`, located at the end of the final forecast year. Exit-multiple TV uses final-year EBITDA times the selected multiple.
- The bridge is correctly expressed as `Equity Value = EV - Net Debt`, where net debt is debt less cash, then divide by diluted shares. Millions divided by millions yields dollars per share when both enterprise/equity value and shares use matching million units.
- A sensitivity analysis should recompute the forecast cash-flow PVs and the terminal value at each WACC/g pair. The second app does this and marks `g >= WACC` cells unavailable.
- The first repo's `TEST1.py` makes growth and operating margin year-specific, which is a useful modeling capability. The second app cleanly separates data cleaning, forecast building, terminal calculation, DCF calculation, and sensitivity into named functions, which is a useful structural pattern.

## Corrections and caveats identified in the references

### First repository

- `DCF.py` does not complete a DCF despite the repository description: it calculates WACC and forecast FCF, then ends. Do not use its title/README as evidence of a completed valuation engine.
- `TEST1.py` calculates the base terminal value directly as `(FCF_5 × (1+g)) / (WACC-g)` without guarding `WACC <= g` before division. It can divide by zero or return an invalid negative terminal value.
- `TEST1.py` estimates annual NWC cash use as `revenue × revenue_growth × NWC ratio` for years after year one. If the ratio means NWC as a share of revenue, the actual change is the change in NWC balance across periods (often approximated from the revenue change), not current revenue times growth. The current convention needs a clearer definition and calculation.
- Its simulation clips WACC/g distributions, drops invalid WACC/g draws, and filters results beyond three standard deviations. The resulting percentile distribution is therefore a truncated/selected distribution, not a calibrated confidence interval. The code labels percentiles as bear/base/bull, but they are not scenario probabilities or confidence guarantees.
- In its 3D surface it floors per-share values at zero, unlike the core DCF path which can be negative; this hides negative-equity outcomes in that visualization.
- CAPM/WACC equations themselves are standard: `Cost of Equity = Rf + beta × ERP` and `WACC = E/V × CoE + D/V × CoD × (1-tax)`. The repo relies on manually chosen capital weights and scraped bond yields/fallbacks, so those are assumptions/data risks rather than an independently sourced market-capital-structure calculation.

### Second repository

- `app.py` has strong guard coverage for invalid Gordon Growth combinations in the terminal function and sensitivity cells, plus a narrow-spread warning. However, after returning a zero terminal value for invalid `g >= WACC`, the main app still computes and displays a DCF result. Prefer showing the valuation as unavailable until assumptions are valid rather than making zero-TV look like an ordinary result.
- Missing debt and cash are imputed to zero with warnings. Missing shares are replaced with one, which prevents division-by-zero but produces a meaningless per-share number; the sandbox should fail closed or leave per-share value unavailable when diluted shares are absent.
- Its detailed forecast sets `ΔNWC = revenue × nwc_pct` as an explicit annual cash-use intensity. That is an acceptable simplified input convention if labeled that way, but it is not derived from beginning and ending working-capital balances. The wording should distinguish “change in NWC as % of revenue” from projecting an NWC balance and taking its change.
- It extracts/displays an effective historical tax rate, while the active forecast tax rate is still a separate fixed-default user slider. The UI must make clear which tax rate drives the valuation; displayed historical tax should not imply it was automatically applied.
- The simplified `FCF = Revenue × FCF margin` path is a useful fallback only when labeled clearly, since it does not expose or separately model reinvestment drivers.

## Implications for this sandbox (future correction backlog)

1. Keep the current DCF engine's Gordon formula, period discounting, and EV-to-equity/share bridge; these match the standard formulas and reference implementations.
2. Add a ΔNWC assumption/input and include `- ΔNWC` in UFCF. State whether users input a direct annual cash-use percentage or a working-capital balance ratio used to derive the change. The current app omits NWC entirely.
3. Make invalid WACC/terminal-growth assumptions explicitly unavailable in the base case as well as sensitivity cells, and add a narrow-spread / high terminal-value concentration diagnostic.
4. Keep zero/negative/missing share counts from producing a plausible-looking per-share number. Missing market-data fields should be explicit and provenance-labeled rather than silently replaced with generic values.
5. Treat demo presets as clearly illustrative. Any later live-data path should normalize currencies and units, expose source/as-of date, and flag fallback or missing fields.
6. Consider an optional exit-multiple terminal method and/or CAPM-derived WACC only as later scoped features; the existing request's Gordon Growth base case remains sufficient.
7. If scenario distributions are ever added, expose assumptions/distribution choices and report percentiles as model scenarios, not statistical confidence intervals unless calibrated evidence supports that claim.

## Scope decision

The initial review was analysis-only. The user subsequently authorized a client-side refactor that applied the relevant math corrections. No repository code or design was copied.

## Follow-through in the client-side refactor

The user later authorized implementation of the corrections. The Vite SPA now:

- Models ΔNWC from incremental revenue and includes it as a UFCF cash use.
- Supports Gordon Growth and exit EV/EBITDA terminal methods, with CAPM WACC support.
- Suppresses a Gordon Growth valuation when WACC <= terminal growth and does not invent a share count.
- Displays terminal value concentration and an exit-multiple implied-growth diagnostic.
- Adds four routes, localStorage scenario persistence, and formula-backed Excel sheets.

See `docs/PROJECT_CONTEXT.md` and `docs/MODEL_NOTES.md` for the implemented conventions. This is a new implementation; reference source remains separate.
