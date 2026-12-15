# Decision log — Phase 4.1

Decisions taken without explicit product-owner guidance, with the reasoning and the
alternative that was rejected. Each is reversible.

| # | Decision | Reasoning | Rejected alternative |
| --- | --- | --- | --- |
| X-01 | The diagnosis panel **floats over** the stage instead of taking layout width. | Opening a cause must not move the camera or resize the evidence; the stage stays the subject. | A fixed third column (kept the scene stable but cost 23 % of stage width). |
| X-02 | The panel starts **closed** and opens when a finding is selected. | The first seconds should show the page, not a wall of text. | Always open (more discoverable, but the stage lost its dominance). |
| X-03 | Rail is two tabs: **Run** and **Inspect** (components + findings + chapters inside Inspect). | Three of the seven old panels are used together during diagnosis; the rest are setup. | Four tabs (cleaner, but components/findings must be visible together to diagnose). |
| X-04 | Camera zoom is **relative to the fitted page** (0.5–6×), not absolute. | The same gesture must feel the same on a 375 px phone capture and a 1280 px desktop capture. | Absolute zoom (made phone captures unusable and desktop captures trivial). |
| X-05 | The captured page is framed **whole**, never cropped to a phone-shaped mock. | Cropping hides evidence; the audit is about the real rendered page. | A phone frame with scroll (prettier, dishonest about the full-page capture). |
| X-06 | Expected geometry is drawn as a **dashed ghost** with its own label. | "Expected" and "measured" must never be confused; a reader must see both. | One box with a delta badge (ambiguous, and it hid the expected extent). |
| X-07 | A counterfactual proof **names the representative element** and says when it stood for N findings. | A single re-measurement is strong evidence about the declaration and weak evidence about every sibling. | Presenting one confirmation as if every finding were re-tested (fabrication). |
| X-08 | Playback shows **steps** (focus/measure/compare/diagnose/verify) over the raw events. | 1 439 events is not an inspection; six steps is. | Timeline-only (dense, no sense of progress). |
| X-09 | Execution progress (viewports) and playback position (events) live in **different places**. | Live work and replay must never be mistaken for each other. | One progress bar (cheap, but ambiguous about what is actually happening). |
| X-10 | The scrubber keeps one tick per event (sampled above 900). | Density communicates the real size of the recording; the rail is keyboard-operable. | A slider only (hides the shape of the run: findings, causes, evidence). |
| X-11 | Reduced motion resolves camera moves **instantly** rather than shortening them. | Any interpolation produces the motion the preference is asking to avoid. | A 100 ms fade (still motion). |
| X-12 | Overlays keep **constant-size labels** in window space while geometry scales. | Measurements must stay readable at every zoom. | Scaling labels with the page (unreadable when zoomed out, oversized when zoomed in). |
| X-13 | The six experience promises are enforced by **automated browser tests**, not review. | Visual quality cannot be asserted automatically, but anchoring, determinism and evidence fidelity can. | Manual review only (unverifiable, regression-prone). |
| X-14 | The old DOM contracts (`.finding-row`, `.vp-table`, `38.00 px`) were **preserved**. | Phase 1–4 compatibility is a hard constraint; a redesign must not break recordings or their verification. | A clean rewrite with new selectors (would have invalidated the existing suite). |
