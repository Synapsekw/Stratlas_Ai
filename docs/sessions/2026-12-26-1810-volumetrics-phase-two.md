---
type: session
date: 2026-12-26-1810
branch: feat/volumetrics-phase-2
status: ready for review
related: [ADR 0013]
---

# Volumetrics Phase 2

## What changed

- The branch sits on the approved `codex/volumetrics-phase-1`. The [plan](../plans/2026-12-26-volumetrics-phase2.md) holds the decisions.
- **Heights** stored as scaled numbers, in feet or in centimetres are read in metres wherever a volume uses them. An unknown unit is refused.
- **Coverage**: a pile a survey does not see is never read as removed or new. Above 20 % missing there is no figure and no change.
- **Custom bases** follow the shift, turn and scale of their survey date, the same in both engines.
- **Dates**: when an elevation model or point cloud goes to another date, the app records its surface there without preparing the heights again. A surface named with the wrong date is refused.
- **Accuracy**: an unknown checkpoint error is left out, never written as zero.
- **Older piles** still move to the current calculation on their own. The Volumes tab lists the old and new figure per date, and the pile, the reports and the CSV say it waits for review until a person accepts it. The old base is named "Smooth toe surface".

## Why

The audit found figures that looked right and were not: a height unit ignored, a survey gap read as a removed pile, a base left behind by an aligned date, and a change of method under the same name.

## How to test

Steps `vp2-review`, `vp2-report` and `vp2-date` of the [test section](../testing/sections/volumetrics-phase-two.json).

## Verification

- Lint, format, types and the test hub check pass. The app suite: 20,713 passed, 1 failed, 14 skipped.
- The Python suite without the `test_photo_*` files: 3,066 passed, 7 failed, 58 skipped. The photo files were not run; the photo code imports none of the changed modules.
- The 8 failures start, stop or time other programs. Seven fail on the Phase 1 code too. The eighth, `test_run_sfm_stops_when_cancelled`, failed here twice and passed in its one run on Phase 1; no walk code changed. Listing processes took over a minute on this PC at the time, which is the likely cause but is not proven.
- The surface, change and volume tests ran again with PDAL, which the full run lacked: 185 passed, none skipped.
- 71 of 71 affected end to end cases passed at 1100 x 720, scale 1, on the software renderer, 8 of them on real-project copies.
- All seven saved figures of two real projects come out the same, fingerprints included. Python agrees within 0.00000001 m³.
- On a copy of a real import, 19 piles moved with both dates listed. Accept, Undo, Save and reopening work.
- On a real copy, a corrected date was recorded with all 126 height files unchanged.
- An independent review found seven defects and, in a second look, three smaller ones. All are repaired, or their limit is written in ADR 0013.
- The original files were hashed before and after: 3,342 files, no difference.

## Open threads

- Run the 8 failing tests again after a restart of the PC, or on CI, before the branch lands.
- The Python changes need a new pipeline pack. Its number comes from the merge coordinator.
- A custom base that was moved onto an aligned date before this change kept its old position and cannot be told apart. It reads stale; check its position before recomputing.
- For a pile an earlier version moved, only the latest old figure was kept. Where its date is not known, it stands without a comparison.
- After the app moved a pile, an edit of its outline leaves it waiting, and the list then compares the old figure with the new outline.
- The figures are shown to be consistent, not accurate on the ground. That needs independent outlines, volumes and checkpoints.
- Phases 3 and 4 need their own plan and approval.

## Next session entry point

Review the branch, then hand Phase 1 and Phase 2 to the merge coordinator in that order.

## Update, 27 Dec 2026: before and after run

The four steps were driven in the Phase 1 and Phase 2 builds and compared by picture. The report's first page ran into its footer while piles waited for review; the table now marks those bases and explains the mark once under it. `vp2-date` names the menu entry the app shows. After the change, `volumetric-build` and `pile-panel` pass (15 tests). One `pile-panel` case had failed once before it and then passed six times in a row.
