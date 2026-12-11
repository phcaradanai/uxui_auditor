# Input height fixture

Start the static fixture with `node fixtures/server.mjs` and open
[http://127.0.0.1:4173/input-height.html](http://127.0.0.1:4173/input-height.html).
The server listens on loopback and uses port 4173. Stop it with Ctrl+C.

## Expected results

The probe measures every input in DOM order. The audit matches
`input.text-input` and checks the regular 40 CSS px rule with zero tolerance.

| Fixture | First regular | Second regular | Additional input | Audit outcome |
| --- | --- | --- | --- | --- |
| `input-height.html` | 38.00 px | 40.00 px | | 1 fail, 1 pass |
| `input-height-40.html` | 40.00 px | 40.00 px | | 0 fail, 2 pass |
| `input-height-39.html` | 39.00 px | 40.00 px | | 1 fail at 39.00 px, 1 pass |
| `input-height-41.html` | 41.00 px | 40.00 px | | 1 fail at 41.00 px, 1 pass |
| `input-height-hidden.html` | 38.00 px | 40.00 px | `#regular-hidden` is 0.00 px with `display: none` | 1 fail, 1 pass, 1 skipped |
| `input-height-compact.html` | 38.00 px | 40.00 px | `#compact-input` is 32.00 px | 1 fail, 1 pass |

The first input uses `#regular-first`. The second has no ID and uses
`[data-testid="regular-second"]`. Each selector must find exactly one matching
element and return the same element that was measured. All heights use CSS
`box-sizing: border-box` and fixed height declarations. The fixture uses local
styles and system fonts.

## Independent probe

Install the pinned dependencies and Chromium as documented in the root README.
With port 4173 free, run `node fixtures/probe.mjs` to check all six fixtures,
or `node fixtures/probe.mjs input-height.html` to check the main fixture.
The probe starts and shuts down its own server. It prints the actual border-box
height to two decimal places and checks the expected matcher, display and selector
results. It uses Chromium headless at 1280×800 @1x.
