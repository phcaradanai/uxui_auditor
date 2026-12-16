# Phase 4.1.5 benchmark — canonical vs supplemental evidence

Measured 2026-12-16T09:21:45.209Z on Node v26.12.1, win32 10.0.26300, 16× AMD Ryzen 9 5900HX with Radeon Graphics        .

All timings are wall-clock on this machine; Studio was driven headlessly at 1600×1000, DPR 1. No GPU compositor timings are claimed.

## Audit (two measured runs each, after a warm-up)

| | canonical | supplemental | delta |
|---|---:|---:|---:|
| wall time (mean) | 4206.5 ms | 6031 ms | +1824.5 ms (1.43×) |
| peak RSS (mean) | 109.9 MB | 112.3 MB | +2.4 MB |
| run directory | 1.79 MB | 2.36 MB | +0.57 MB |

Supplemental additions:

- 2× page captures: 463935 bytes (18.8% of the run)
- counterfactual before/after pairs: 91447 bytes (3.7%)
- sidecar: 30119 bytes (1.2%)

Time breakdown inside the supplemental run: 2× capture 731 ms across mobile 177 ms, tablet 277 ms, desktop 277 ms; visual experiments 1714 ms; event span 5588 ms.

## Studio

- decode median (mobile page): canonical 7.5 ms, 2× 26.2 ms
- click-to-report load: canonical 895 ms, supplemental 808 ms
- one 7-beat subject journey (settle time): canonical 881.4 ms, supplemental 917.9 ms
- camera target computation (median): canonical 0.000 ms, supplemental 0.000 ms
- heap delta after 3 repeated journeys: canonical 1396223 bytes, supplemental 2483658 bytes
- Studio server RSS peak: 74.1 MB

## Defaults

the supplemental run adds 1.8 s and 0.57 MB per workshop run while adding 2x page evidence and 7 visual experiments; Studio therefore requests it by default and keeps STUDIO_EVIDENCE=canonical as the opt-out, while the CLI/config stays opt-in so libraries and CI inherit no extra cost or files.

Raw data: `evidence/phase4.1.5/benchmark.json`.
