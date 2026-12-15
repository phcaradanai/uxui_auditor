# Inspection presentation architecture (Phase 4.1)

## Three layers, one rule

```
evidence (immutable)          presentation (replaceable)        interaction (user)
events.jsonl + report.json    camera, director, disclosure     click, keys, transport
        │                              │                              │
        └────────── read only ─────────┴────────── read/write ───────┘
```

**The rule:** presentation may decide *where* the evidence is shown and *when* it is
revealed. It may never create, alter or infer evidence. Every number, colour, rule id,
selector, file:line and counterfactual result on screen is copied from an event or from the
report of the same run.

## Modules

| Module | Responsibility | Evidence access |
| --- | --- | --- |
| `studio/public/lib/camera.js` | page ↔ window projection, fit/focus/zoom/pan, interruptible animation, reduced motion | none (pure geometry) |
| `studio/public/lib/inspection.js` | derives inspection steps and chapters from the event list; pure functions | read-only over events |
| `studio/public/app.js` | model projection (events → viewports/elements/checks), rendering, playback | read-only |

### Camera

- One camera per viewport, with its own window (device) size and page (capture) size.
- `project()` / `projectRect()` are the **only** mapping used to place annotations, so an
  overlay cannot drift from the evidence it describes.
- The camera scales *presentation* only: measured CSS values are never derived from the
  transform. There is no code path that turns a screen distance into a reported measurement.
- Motion is a 520 ms exponential ease-out from the current position; a new target interrupts
  the old one; `prefers-reduced-motion` resolves instantly.
- Zoom is clamped to 0.25–4× and the page is clamped inside the window, so the user cannot
  lose the evidence off-screen.

### Director

`buildSteps(events)` produces an ordered list of steps per run:

```
observe (viewport) → focus (element) → measure (property) → compare (expected) →
diagnose (declaration) → verify (counterfactual) → …
```

Steps are anchored to event indices, so seeking a step is deterministic: jump to the anchor,
then apply the step's presentation intent. The director holds **no** evidence of its own; a
step is a claim about camera and disclosure, not a claim about the product.

### Disclosure

| Step | Stage | Diagnosis panel |
| --- | --- | --- |
| observe | fit viewport | empty state |
| focus | camera focuses the element | header + property table |
| measure | property overlay drawn | measured value emphasised |
| compare | expected geometry ghost | cross-viewport table + verdict |
| diagnose | unchanged | cause block: explanation, file:line, badges, competing rules |
| verify | unchanged | counterfactual proof + affected findings |

## Overlay system

Every overlay is a DOM element positioned in **window** coordinates from
`camera.projectRect(rect)`:

- `anno-box` — element bounds (context; status-tinted).
- `anno-expected` — dashed green ghost of the expected geometry, explicitly labelled
  `expected N px`, drawn separately from the measured element.
- `anno-bracket` — dimension bracket for `width` / `height`.
- `anno-region` — padding and margin bands.
- `anno-arc` — border-radius corner.
- `anno-edge` — border-width edge.
- `anno-guide` — typography baseline guides.
- `anno-swatch` — colour pair (measured, plus expected when they differ).
- `anno-label` — one label per property, constant size regardless of zoom.

Labels stay in window space so they remain legible at any camera zoom; geometry scales with
the page.

## Layout contract

```
┌───────────────────────────────────────────────────────────────┐
│ topbar: identity · execution state · view · actions           │
├──────────┬────────────────────────────────────────────────────┤
│ rail     │ stage-head: viewport id · counts · chips · camera   │
│ (tabs)   │ ┌────────────────────────────────────────────────┐ │
│          │ │ stage: captured page + overlays                 │ │
│          │ │                            ┌─────────────────┐ │ │
│          │ │                            │ diagnosis (float)│ │ │
├──────────┴──────────────────────────────┴─────────────────┴─┘ │
│ director: inspection steps · transport · scrubber · position   │
└───────────────────────────────────────────────────────────────┘
```

The diagnosis panel is `position: absolute` inside the workspace: opening it never shrinks
the stage, so the camera does not move when the user reads a cause.
