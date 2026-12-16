# Phase 4.1.5 preflight report

**Verified commit:** `eb123c0e6d19338236f93f591fbd1cbdf22286c3` (Phase 4.1.4 delivery).
**Run:** `evidence/phase4.1.5/preflight/preflight.json` — 25/25 checks, exit 0.
**Script:** `scripts/verify-phase415-preflight.mjs` (spawns its own Studio on port 4473).

The 4.1.4 evidence package proved 84 beat captures over nine journeys and a 28-subject sequence
definition, but it did not independently establish that the Whole Run journey traverses every one of
the 28 subjects and reaches its actual end on its own. That gap is now closed.

## 1. Baseline reproduction

| Gate | Command | Result |
| --- | --- | --- |
| Full regression suite | `npm test` | **154/154 pass**, exit 0 (1262 s) — `gates/full-suite.txt` |
| HF01 render integrity | `node scripts/render-integrity.mjs` | exit 0 — `gates/hf01-render-integrity.txt` |
| HF02 runtime matrix | `node scripts/verify-hf02-runtime.mjs` | 15/15, exit 0 — `gates/hf02-runtime.txt` |
| HF02 artifact validation | `python scripts/hf02-evidence.py` | exit 0 — `gates/hf02-artifact-validation.txt` |
| 4.1.4 runtime matrix | `node scripts/verify-phase414-runtime.mjs` | 40/40 at four window sizes, exit 0 — `gates/phase414-runtime.txt` |
| 4.1.4 artifact validation | `python scripts/phase414-evidence.py` | 146/146 checks, 27/27 disclosure, exit 0 — `gates/phase414-artifact-validation.txt` |

The preflight runs regenerated the previous milestones' evidence JSON with new timestamps; those
files were restored from git so the historical packages stay as delivered.

## 2. Full-run sequence completion (the gap)

The workshop audit was run in the Studio (3 viewports, 408 checks: 362 pass, 28 fail, 3 unsupported,
15 ambiguous; 28 findings; 7 verified causes; 1 439 events, manifest verified with 32 artifacts).

The Whole Run journey was then started through the UI and left alone at the UI's fastest speed (4×):

| Check | Measured |
| --- | --- |
| Completes on its own | yes, **104.6 s**, ends `RECORDED`, journey bar hidden, overlay restored |
| Subjects visited | **28 of 28**, indices 0…27 strictly in order |
| Recorded order | identical to the order derived independently from `report.json` + `events.jsonl` |
| Final subject | `desktop | #email | border-top-left-radius` — the actual last recorded subject |
| Beats per subject | all **7** (`observe → acquire → measure → compare → diagnose → verify → continue`) for every subject |
| Progress positions | **196** distinct positions, `Subject 1 / 28 · beat 1 / 7` … `Subject 28 / 28 · beat 7 / 7`; no gaps |
| History | **28** unique entries, one per finding |
| Final summary | the last `continue` beat on subject 27 lists 28 history entries and states the inspection was recorded |

## 3. Skips and the sequence boundaries

* A subject skipped mid-beat is **not** recorded in history; the next subject opens at its first beat
  (`Subject 2 / 28 · beat 1 / 7`), at subject index 1.
* Finishing that next subject records exactly it; the skipped finding id is absent from history.
* On the last subject the skip control is disabled, `skipSubject()` returns `false`, and calling it
  ends the sequence (`state.sequence === null`).

## 4. Findings-only guided review vs exhaustive inspection

| Layer | What it carries |
| --- | --- |
| Guided Whole Run journey | the **28 recorded findings** only; the journey bar states "362 passing checks summarised, not narrated" |
| Rail findings list | exactly **28** finding rows |
| Client model | **408** checks, **362** passing — all present |
| Report on disk | 408 checks, 28 findings — identical to the client |
| Event log | **1 439** events, identical to `GET /api/runs/:id/events` and the client |
| Passing check via ordinary inspector | selecting `#hero-note` shows its property table; `font-size 15px / 15px` is `data-status="pass"` |
| Chronological replay (`Replay`) | walks the full recording to event **1438** of 1439 and returns to `RECORDED` |

## 5. Radius geometry against the actual CSS corner reference

Measured from the pixels of the real full-page snapshot (`viewports/mobile/page.png`, 375×1956) —
not from a DOM read — using a two-colour coverage fit over the top-left corner square, with the
canvas and fill colours read from the picture itself:

| Element | CSS radius | Border | Expected fill radius | Pixel estimate | Δ |
| --- | --- | --- | --- | --- | --- |
| `#card-basic` (card, 1 px border) | 10 px (declared `--radius-card`) | 1 px | 9 px | **9.5 px** | +0.5 |
| `#basic-cta` (secondary button, no border) | 8 px (`.btn`) | 0 px | 8 px | **7.5 px** | −0.5 |

The Inspection Lens on the same card draws the measured (10 px) and expected (12 px) arcs at
**83.33 px / 100 px** = 0.8333, matching the recorded 10 : 12 ratio (0.8333); the measured arc's
recorded value is 10 px, within 1 px of the pixel-measured outer radius (10.5 px).

## 6. Established facts carried into implementation

```json
{
  "commit": "eb123c0e6d19338236f93f591fbd1cbdf22286c3",
  "run": { "checks": 408, "pass": 362, "fail": 28, "unsupported": 3, "ambiguous": 15,
            "findings": 28, "causes": 7, "verifiedCauses": 7, "events": 1439 },
  "sequence": { "subjects": 28, "beatsPerSubject": 7, "beats": 196,
                "last": "desktop|#email|border-top-left-radius", "durationMs": 104580 },
  "radius": { "cardFillPx": 9.5, "cardCssPx": 10, "buttonFillPx": 7.5, "buttonCssPx": 8,
              "lensArcRatio": 0.8333 }
}
```
