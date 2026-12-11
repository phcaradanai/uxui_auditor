# Changelog

All notable changes to this project are documented here. The project uses
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) structure and semantic
versioning for the tool.

## [Unreleased]

## [0.2.0] — 2026-12-11

### Added

- Living Inspection Studio (`npm run studio`): a local-first visual inspection
  workspace that drives the real audit engine, streams its events, and renders
  the audited page, element, measurement and evidence in one connected surface.
- Versioned, typed event contract (`schemaVersion: "1"`) emitted from inside real
  engine operations, with separate `*.started` / completion pairs, gap-free
  sequence numbers and stable event identities.
- Run-scoped artifact manifest with SHA-256 hashes and a `lastSeq` / `eventCount`
  record, so missing, invalid or inconsistent artifacts are detectable.
- `--record`, `--run-id` and `--capture-page` CLI flags. Default CLI behaviour is
  unchanged when none of them are passed.
- Recorded-session replay: a completed run can be replayed offline from
  `events.jsonl` with equivalent values and evidence.
- Guided playback with explicit `REPLAY` labelling, speed control, scrubbing and
  step navigation. Execution speed is never delayed to match presentation.
- Golden regression test locking the finding identity, evidence hash, normalised
  report and measurement values under the reference environment.
- CI workflow (build + test on Node 24 and 26, golden regression on the reference
  toolchain) and `CHANGELOG.md`, `PRODUCT_BIBLE.md`, `docs/studio.md`.

### Changed

- `engines.node` now expresses a supported LTS range (`>=24.0.0 <27.0.0`) instead
  of a single patch version. Pixel-level determinism stays pinned to Playwright
  1.56.1 / Chromium 141.0.7390.37 and is asserted by tests rather than by an
  exact Node patch assertion.
- `src/browser.ts` exposes element matching and per-element measurement as
  separate operations so the audit loop can emit real events in execution order.
  Measurement values are unchanged.

### Compatibility

- Report schema v1, exit codes 0/1/2, finding identity and evidence hashes are
  unchanged. The golden test proves this on the reference fixture.

## [0.1.0] — 2026-12-11

### Added

- Evidence-based project assessment (`PROJECT_REALITY_AUDIT.md`) and Phase 0
  foundation assessment (`FOUNDATION_ASSESSMENT.md`).

### Notes

- Existing Milestone 1 audit engine (single page, single viewport, single
  component, single property) preserved unchanged.
