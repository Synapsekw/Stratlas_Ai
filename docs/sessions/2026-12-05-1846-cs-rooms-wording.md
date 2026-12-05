---
type: session
date: 2026-12-05-1846
branch: docs/cs-rooms-wording
status: complete
related: [../testing/sections/confined-spaces.json, ../../tools/demo/chamber-demo.mjs]
---

# Confined spaces: where North room and South room come from

## What changed

- This PR says plainly where **North room** and **South room** come from. The confined-spaces section has no field for an intro, so the first view step ("Your real project opens with its spaces") and the first view step that names the rooms ("Videos are prepared after import, per room") open with one action: the two rooms are the spaces made when the generated test folder's `north-room` and `south-room` are imported into the first project. Whoever skipped that is pointed to "Make the first confined space project", "The picker reads one export", "The import runs and counts what arrived" and "A second export becomes a second space".
- Ten view, work and report steps that need no import of their own now offer the **Demo chamber** on Projects as the place to do them: "Turn imported findings off and on", "Measure inside a space", "Each space keeps its own findings", "A half-drawn line keeps the space", "Photos with GPS stay outside the room", "Photos without GPS go into the room", "Rename a space", "The register, grouped by space", "A space without issues is greyed" and "Measurements export in the space's metres". The demo stays an option. No step needs it, so no step waits for it.
- The Demo chamber generator was read first. It writes the same two exports as the generated test folder (same seeds, names and point count) and imports them with the real import into a project named "Demo chamber". Its spaces are North room and South room, with the merged cloud, flight lines, findings with three pictures and the marked finding, and in North room the flight videos with their copies already made. Steps that import an export (again), need a fresh import while the video copies are made, or need the second project get no Demo chamber option. "The report's 3D views come from the cloud" and "Map formats are greyed, with the reason" carry on the step before them in the same place, so they get no option either.
- Every reworded step keeps its check, so its earlier text hash went into `was`.

## Checked

- `node tools/test-hub/check.mjs --ready confined-spaces` and `node tools/test-hub/check.mjs`: 0 errors.
- The generic page built before and after: every step of every section has the same status, and the current answers are the same (volumetrics 16, telecom 10, confined spaces 6, vertical asset inspection 0).

## How to test

1. Open the test hub page once the coordinator has republished it.
2. In Confined spaces, open "Your real project opens with its spaces". Its first action says where North room and South room come from and which steps make them.
3. Open "Measure inside a space". Its first action offers the Demo chamber on Projects instead of the first project.
4. Your earlier answers on these steps still stand.

## Next session entry point

The coordinator lands this branch and republishes the test hub page to the same link.
