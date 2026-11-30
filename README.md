# VALU.SH

### DCF Valuation Studio

A fast, browser-based workspace for building and comparing discounted cash flow valuations. Adjust assumptions, inspect the forecast, test scenarios, and export a formula-backed workbook from one responsive interface.

**React | TypeScript | Vite | Recharts | XLSX**

---

## At a glance

| Workspace | What it does |
| --- | --- |
| **Overview** | Open a company preset or start a blank model. |
| **Sandbox** | Edit assumptions and inspect the DCF, sensitivity grid, and valuation ranges. |
| **Compare** | Review Bear, Base, and Bull cases side by side. |
| **Methodology** | Read the model formulas, conventions, and guardrails. |

Models are available immediately; no account is required. Company assumptions and scenario edits persist in the browser. Preset inputs are illustrative, and imported market data should be checked before relying on a valuation.

## Run locally

**Requirements:** Node.js 22 or newer and npm.

```bash
git clone https://github.com/badalraj9/DFC.git
cd DFC
npm ci
npm run dev
```

Vite prints the local address when the development server starts. To check the production build and run the engine tests:

```bash
npm run build
npm test
```

## The valuation engine

The deterministic model lives in [`src/lib/dcf-engine.ts`](src/lib/dcf-engine.ts). Its core cash-flow conventions are:

```text
Change in NWC = (Revenue_t - Revenue_(t-1)) * NWC%
UFCF           = NOPAT + D&A - CapEx - Change in NWC
```

The engine includes a five-year explicit forecast followed by a five-year growth and margin fade, mid-year discounting, a Value Driver or Exit EV/EBITDA terminal value, Hamada-adjusted CAPM/WACC, reverse DCF, and seeded correlated Monte Carlo analysis. A 50-basis-point WACC-to-terminal-growth guard prevents invalid terminal values. Missing or non-positive diluted shares suppress per-share results instead of fabricating a share count.

See [Model notes](docs/MODEL_NOTES.md) for calculation details and [Build plan](docs/BUILD_PLAN.md) for implementation scope.

## Market data and hosting

The app can request live fundamentals through `/api/fundamentals`. During local development, Vite exposes the handler; on Vercel, it runs as a serverless function. When live data is unavailable, the app falls back to its local presets.

GitHub Pages serves static files only, so it cannot run this market-data handler. The valuation studio and local presets still work there, but live fundamentals require a separately hosted API. The GitHub Actions workflow builds the app with the repository base path and deploys it to Pages; enable **Settings > Pages > Build and deployment > GitHub Actions** in the repository to publish.

## Exports and shortcuts

- **Excel:** Multi-sheet workbook with assumptions, projections, EV bridge, sensitivity, and Monte Carlo analysis. Formula-backed cells recalculate when opened in spreadsheet software; iterative or simulation outputs are exported as labeled snapshots.
- **CSV:** Download a flat export from the Export control.
- **JSON:** Import or export a portable model snapshot from the Studio.
- **Print / PDF:** Use the browser print dialog to save the valuation view as PDF.

| Shortcut | Action |
| --- | --- |
| `1` / `2` / `3` | Select Bear / Base / Bull |
| `R` | Reset the active scenario |
| `E` / `Command+E` | Export Excel |
| `Shift+E` | Export CSV |
| `Alt+T` | Toggle theme |
| `/` | Focus the company selector |

## Project map

```text
src/
  components/   Shared navigation, controls, and charts
  context/      Persisted valuation workspace state
  lib/          DCF engine, presets, data loading, and exports
  pages/        Overview, Sandbox, Compare, and Methodology
api/            Vercel fundamentals function
docs/           Model notes, build plan, and reference review
.github/        GitHub Pages deployment workflow
```

## License

No license has been added to this repository yet.
