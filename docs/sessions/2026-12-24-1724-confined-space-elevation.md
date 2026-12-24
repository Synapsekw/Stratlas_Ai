---
type: session
date: 2026-12-24-1724
branch: codex/audit-fixes
status: complete
related: [2026-12-24-0740-confined-space-locations]
---

# Elevation in confined-space reports

## What changed

- The project report and issue register prefer the room's merged Inspector scan regardless of layer visibility. If it is missing or unreadable, the renderer uses the available registered flight clouds together. Overview and detail share the selected data and the existing point budget.
- The room and close-ups use the scene's elevation colours. The scale stays fixed across the room and uses the room's local vertical datum. Laser return strength shades the surface while retaining the height colour.
- The overview shows the pin's local Z and a scale. Automatic close-ups say that they centre the pin. Saved views keep their own framing.

## Why

Points separated in depth can project onto the same spot in an oblique image. A check of the two original exports against the local 3D records found each placed target within one image pixel of the room projection. This tests drawing consistency. It cannot establish whether the recorded point is on the intended surface.

## How to test

1. Open a room with a merged scan and several flights. Show only one flight in Datasets and export both PDFs from Reports.
2. Compare the room and close-up for two findings at different heights. Look for the merged geometry, cooler colours below and warmer colours above. Check the height against the printed local Z.
3. Compare a saved view with an automatic view. Only the automatic one should say it centres the pin. An unplaced finding should show no target, height reading or close-up.
4. Repeat with an inspection that has only flight scans. Check that the available aligned flights contribute to the view even when one is hidden.

## Open threads

Very close points and points along the line of sight can still overlap in print. Use the coordinates and source pictures to distinguish them. A sparse scan can leave gaps.

## Next session entry point

Review the reports before proceeding with delivery settings.
