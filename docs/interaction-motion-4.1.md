# Interaction and motion specification (Phase 4.1)

Design intent: a precision instrument. Motion exists to preserve spatial orientation, never
to decorate. Every animation has a job, a duration and an escape.

## Motion tokens

| Token | Value | Used for |
| --- | --- | --- |
| `--dur-fast` | 140 ms | hover, focus, disclosure chevrons, tick highlight |
| `--dur-base` | 240 ms | drawers, panels, layout reflow, device re-framing |
| `--dur-cam` | 520 ms | camera travel between viewpoints |
| `--ease-out` | `cubic-bezier(0.16, 1, 0.3, 1)` | everything that settles |
| `--ease-inout` | `cubic-bezier(0.65, 0, 0.35, 1)` | indeterminate progress sweep |

Easing is exponential ease-out: motion starts immediately and decelerates into place.
There is exactly **one authored moment** — the camera glide — and it is the same moment every
time, because the instrument should feel identical on every inspection.

## Interaction rules

### Camera

| Input | Behaviour |
| --- | --- |
| `Fit` / `F` | Frame the whole captured page. |
| `Focus` / `E` | Frame the selected element at 1.3× the fit scale. |
| `+` / `−` / wheel-with-modifier | Zoom around the pointer, clamped to 0.5–6× the fit scale. |
| Drag on the stage | Pan; the page is clamped inside the window so evidence cannot be lost. |
| `0` / `Reset` | Return every viewport to fit. |
| Click on the page | Select the smallest element under the pointer and focus it. |

- A new camera target **interrupts** the current one from wherever it is; the camera never
  queues, never snaps back.
- Zoom bounds are relative to the fitted page, so the same gesture feels the same on a
  375 px phone capture and a 1280 px desktop capture.
- The camera changes drawing only. No measurement on screen is derived from the transform.

### Disclosure

| Element | Behaviour |
| --- | --- |
| Diagnosis panel | Floats over the stage; opening it never resizes the stage or moves the camera. Starts closed; opens when a finding is selected. Toggle: `[`. |
| Rail | Two tabs: **Run** (fixtures, viewports, recordings) and **Inspect** (components, findings, chapters). Toggle: `Rail` button. |
| Evidence panel | One deliberate action (`Evidence`). Hidden by default. |
| Competing declarations / affected findings | Native disclosure; collapsed until asked for. |

### Director

| Input | Behaviour |
| --- | --- |
| Play / pause (`Space`) | Steps through recorded events at an adaptive pace. |
| `◀` / `▶` | Previous / next recorded event. |
| `«` / `»` | Previous / next chapter. |
| Step chips | Click a step of the current finding to jump to it. |
| Speed | 0.5×, 1×, 2×, 4×. |
| Scrubber ticks | Click to seek; `←`/`→` when focused. |
| Replay | Restart from event 0 in REPLAY mode, returning to RECORDED at the end. |

Playback is presentation: pausing, seeking and replaying never fetch the target site and never
re-measure. Execution progress (viewports) is reported in the top bar; playback position
(events) is reported in the director, so live work and replay can never be confused.

## Accessibility

- Every control is a real `<button>`, `<select>` or labelled input; no clickable divs.
- The scrubber is a `role="slider"` with `aria-valuemin/max/now` and arrow-key seeking.
- Focus-visible rings use the signal colour at 2 px with a 2 px offset, on every surface.
- `prefers-reduced-motion: reduce` collapses every transition to 0.001 ms, and the camera
  resolves instantly instead of animating (verified by test).
- Semantic colours are never the only signal: status is always also a word (`fail`, `pass`,
  `ambiguous`) and a shape (dashed for uncertainty).
- Contrast: body text ≥ 4.5:1 on every surface; the muted tone is reserved for metadata.
- The inspected page is an image with an accessible name; overlays are decorative and marked
  `aria-hidden` by virtue of being non-interactive divs, while their meaning is duplicated in
  the diagnosis panel text.

## What was deliberately rejected

- **Cinematic fly-throughs, zooms on scroll, parallax.** They slow inspection and imply
  progress that did not happen.
- **Animated counters or fake progress.** Every number is a recorded value.
- **Glass and gradients as decoration.** The only blur is the two floating surfaces
  (diagnosis panel, stage caption) where it separates evidence from chrome.
- **Motion on data updates.** New evidence appears; it does not slide in.
