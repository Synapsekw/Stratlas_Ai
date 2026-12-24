---
type: session
date: 2026-12-24-0740
branch: codex/audit-fixes
status: complete
related: [2026-12-23-2048-confined-space-review]
---

# Confined spaces Phase 3

## What changed

- An imported finding can store maintenance references and an optional scene camera. The camera follows the pin it was saved for. Moving the pin causes an automatic view to take over. Reference changes count as review material.
- Printed finding pages pair a flight path and labelled pin with a close-up. A missing position leaves the room visible without a pin. A reader can distinguish the saved camera, the inspection angle and a fallback cutaway.
- Reports separate photo availability, flight counts and review status. Measurement plans stay within their own frames. The issues CSV appends physical references, distances, capture details and action fields when an inspection is present.
- Room geometry is reused across findings. Finer scan detail is loaded within the camera view under a cache limit. The project report disposes each room before opening the next.

## Why

A reviewer needs to find the same area on a return visit and understand how the position was chosen. A recorded sensor distance can disagree with a scanned surface. Neither one proves which surface the inspector saw.

## How to test

1. Open an imported finding in Scene. Enter a component, landmark and station, frame the pin and choose Save view. Change the camera and choose Show view. Reset should keep the references.
2. Review a finding and attach a measurement in its space. Reopen and reimport. Confirm that the view, references, evidence, decision and measurement survive.
3. Export the project report, a register for one room and the issues CSV. Check the local plans, flight dates, readings, pins and photo counts. Check an unplaced finding and a missing picture.
4. Open a read-only package in a separate profile. Follow the saved view and linked video from the finding. Confirm that the references cannot be changed.

## Open threads

- Point density depends on the scan. Field checks used copies of an existing project and its original export. No independent survey control was available.
- Phase 4 covers report issue state and delivery selection. Current exports remain drafts and saving a PDF outside the project does not attach it.

## Next session entry point

Review the draft register and project report with the founder before starting Phase 4. Begin at the report settings and package preview.
