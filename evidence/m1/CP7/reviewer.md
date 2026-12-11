# Reviewer handoff

Run the commands in the root README independently with Node 24.22.3 and the pinned Playwright browser. Record the operating system, finding ID, pass/fail/skipped counts, report schema result and pixel comparison for the three runs. Open the offline report and confirm the red outline encloses the first input.

The reference run on Windows observed `f_167ef3ea78d9` for `#regular-first` at 38 CSS px. Coverage was 2 checked, 1 passed, 1 failed and 0 skipped. The second input used `[data-testid=regular-second]` and passed at 40 CSS px. The clip was 368 × 86 pixels with the highlight at (24, 24), 320 × 38 pixels. The run 2 and run 3 comparisons returned 0 changed pixels and 0 changed JSON bytes after removing the three permitted fields. See `../CP6/repeat.txt`.

The workspace was empty at kickoff. See [the local Git revision and clean-clone commands](sol-revision.md) for independent verification. See the [independent Reviewer sign-off](independent-review.md).

Project defaults used for M1 are zero CSS px tolerance and a cropped screenshot with 24 CSS px padding where the page bounds permit. The report schema omits severity.

## Commands behind the evidence

| Checkpoint | Command from the project root |
| --- | --- |
| CP0 | `npm ci`, `npx playwright install chromium`, `npm run build`, `npm test`, `npx playwright --version`, `npm run versions` |
| CP1 | `node fixtures/probe.mjs` and `node dist/cli.js --validate-config --config evidence/m1/CP1/invalid-viewport.json`. Repeat using the URL and expected-value configs beside it. |
| CP2 | `node --test tests/measurement.test.mjs` and `node --test tests/cli.test.mjs`, run separately with port 4173 free. |
| CP3 | `node --test tests/selector.test.mjs`. The CLI test also forces ambiguity after selector selection. |
| CP4 | `node --test tests/evidence.test.mjs`. Set `M1_EVIDENCE_DIR` to retain the PNG. |
| CP5 | `node scripts/with-fixture.mjs dist/cli.js`, `node --test tests/report.test.mjs`, and `node scripts/verify-report.mjs out evidence/m1/CP5/report-page.png`. In a temporary copy of the output, change `findings[0].actual.value` to 37 in JSON and re-run the verifier to reproduce the consistency failure. |
| CP6 | `node scripts/with-fixture.mjs scripts/repeat.mjs --runs 3 --out evidence/m1/CP6` |
| CP7 | `npm ci`, `npm run build`, `npm test` and the Reviewer steps above. |

