# GEMM I/O Explorer publication

Public route: `/interactive/gemm-io-explorer/`.

This standalone page is copied unchanged through Astro's `public/` directory. It
contains its trace rows and archived regime sweep, and needs no localhost server,
Python backend, external scripts, or runtime CSV fetches. It links back to the
research article and to the existing cache simulator.

The custom model is conditional: grids map to `(i,k,j)`, ownership is excess
incidence, work is balanced, and the phase expression requires the draft's
footprint and edge-local assumptions. Sum-minus-max is a formula comparison,
not a proof of a strict I/O lower bound. The tile traffic curve omits capacity
feasibility. Trace certificates are tied to the archived execution.

## Sources

Original research workspace: `TCS-matrix-exploration`, `tools/io_explorer.html`.
Embedded trace data: `work/parallel_schedule_results.csv` (12 rows),
`work/multilevel_gemm_trace_sweep.csv` (9 rows), and
`work/io_regime_sweep.csv` (36 archived formula cases).

## Verification

```sh
node tools/check-gemm-io-explorer.cjs
PUBLIC_SITE_URL=https://www.haibinlaiblog.top PUBLIC_BASE_PATH=/ npm run build
```

The script executes the inline JavaScript with a small DOM fixture, checks all
21 trace rows, normalizes dependent selectors, exercises all 3 large presets,
blocks invalid configurations, verifies the export schema, and compares the tile
closed form with explicit ragged-tile loops. This is a logic test, not browser
layout verification.
