# Fixture mutations

Observed from the audit CLI. See `cli-test.txt` for the measured values and exit codes, and `../CP1/fixture-probe.txt` for the independent Chromium probe.

| Fixture | Expected | Observed | Exit |
| --- | --- | --- | --- |
| `input-height.html` | Fail at 38 px, pass at 40 px | 2 checked, 1 pass, 1 fail at 38 px, 0 skipped | 1 |
| `input-height-40.html` | Two passes, no finding | 2 checked, 2 passes at 40 px, 0 failed, 0 skipped | 0 |
| `input-height-39.html` | Fail at 39 px, pass at 40 px | 2 checked, 1 pass, 1 fail at 39 px, 0 skipped | 1 |
| `input-height-41.html` | Fail at 41 px, pass at 40 px | 2 checked, 1 pass, 1 fail at 41 px, 0 skipped | 1 |
| `input-height-hidden.html` | Third match skipped with `display-none` | 3 checked, 1 pass, 1 fail at 38 px, 1 skipped with `display-none` | 1 |
| `input-height-compact.html` | 32 px compact input outside matcher | 2 checked, 1 pass, 1 fail at 38 px, 0 skipped. Probe saw the 32 px compact input. | 1 |

Reproduce the matrix from the project root with `node --test tests/cli.test.mjs` after building and with port 4173 available.
