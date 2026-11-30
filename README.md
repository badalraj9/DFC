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

## Deploy to Cloudflare Pages

The app requests current fundamentals from `/api/fundamentals`. Vite serves this endpoint in local development; Cloudflare Pages serves it through the Pages Function in `functions/api/fundamentals.ts`. The Function reuses the Yahoo Finance normalization, FX conversion, and beta calculation in `api/fundamentals.ts`. If the request fails, the app falls back to its local presets.

To publish with live market data:

1. In Cloudflare, create a **Pages** project and connect this GitHub repository. Use **`master`** as the production branch.
2. Set the build command to **`npm run build`** and the build output directory to **`dist`**.
3. Keep the root `functions/` directory in the repository. Pages discovers it and builds `/api/fundamentals`; `wrangler.jsonc` configures the Pages project name, output directory, and runtime compatibility date.
4. Save and deploy. Open the deployed site and select a company to check the live-data badge. No Yahoo API key is required.

Use the project name `valu-sh-dcf-studio` to match `wrangler.jsonc`, or change the `name` there to the Pages project slug you create. Deploy through Git integration or Wrangler; a static drag-and-drop upload cannot include the Function.

GitHub Pages remains a static-only option. It can serve the valuation studio and presets, but cannot run `/api/fundamentals`, so live market data requires the Cloudflare Pages Function (or another separately hosted API).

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
api/            Shared fundamentals and Yahoo Finance normalization
functions/      Cloudflare Pages API route
docs/           Model notes, build plan, and reference review
wrangler.jsonc  Cloudflare Pages project and runtime settings
```

## License

No license has been added to this repository yet.
