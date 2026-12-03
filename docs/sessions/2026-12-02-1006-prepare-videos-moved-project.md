---
type: session
date: 2026-12-02-1006
branch: fix/prepare-videos-moved-project
status: complete
related:
  [
    ../testing/sections/confined-spaces.json,
    ../guide/48-confined-space-inspections.md,
    2026-11-30-2150-confined-space-finalize.md,
  ]
---

# Prepare the videos in a moved project

## What changed

- This PR fixes Prepare the videos in a confined-space project whose folder was moved, copied or restored: it found the export only through job records kept by the project's old folder, and said "import the export again".
- The import now records the export's folder and its inspection ids in the space's plan, `imports/flyability/<spaceId>/videos.json` (`export`), inside the project; a copy job notes the folder it was given, and every write of the plan keeps the record (`video.py`, `pipeline.py`).
- Main reads that record (`apps/desktop/src/main/inspectorVideoSource.ts`), falls back to the folder the old job records name for older imports, and asks for the export folder when neither holds the export; another export is refused in plain words, a closed picker starts nothing. `builder:prepareVideos` takes `src` as optional and answers `cancelled` (contract row of 2 Dec 2026).
- Tests: pytest (record, job update, older plan), vitest (`inspectorVideoSource.test.ts`, `FindingVideoRow.test.tsx`), two e2e cases in `flyability-videos.spec.ts` (a moved project; an export moved, another export refused). Docs: data conventions section 40, guide chapter 48, KNOWN-LIMITS.

## Why

Found in the proof run of the real export: a person who moves, copies or restores a project hits it.

## How to test

Test hub section `confined-spaces`, new step `cs-edge-videos-moved-project` (phase `edge`).

## Open threads

- Copies that waited or ran when the app closed resume after a restart only while the project stays in its folder; after a move the person clicks Prepare the videos (recorded in KNOWN-LIMITS).
- The Python change bumps the pipeline pack to 0.38.0 (not built); it must be rebuilt and installed after landing.

## Next session entry point

Hand `fix/prepare-videos-moved-project` to the merge coordinator; it rides on local `main` `42a6fbd98`.
