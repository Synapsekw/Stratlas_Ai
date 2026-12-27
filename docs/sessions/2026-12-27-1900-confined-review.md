# Confined space review fixes

27 December 2026. This PR addresses the specific problems from the four-room desktop review. There is no installer or pipeline update.

## Changes

- Keep the decision controls and the split photograph tied to the selected record. Preserve keyboard navigation inside the full photograph.
- Suppress the fallback ground plane for local video picks. On read, discard only its recognisable derived video points in local rooms without a real ground layer. Keep physical hits and manual placements.
- Check visible layers once the requested room is active. Reject a missed placement without opening a different view.
- Count the selected import content. Initially hide the source of a cleaned scan even if it was shown manually.
- Append inspection_classification to inspection CSV files using the same rule as reports.
- Widen automatic scan close-ups while respecting saved camera views. Separate measurement labels, keep short notes with their evidence when space permits and wrap the full footer.

## Verification and stopping point

Independent desktop profiles exercised the affected workflows on a four-room project and its Inspector export. Only test copies received edits. The 24 rapid record changes showed one set of controls. Returning a finding to observation changed that record alone and undo restored it. A new video observation retained its box without an invented position. A test revision reopened in a separate Player with its included pictures, scan and linked trace. The second revision superseded the first.

Stop at reliable editing, matching evidence, correct report scope and usable output. An inspector still judges actual surface position, physical dimensions and defect severity. A sparse scan may require zooming out. There is no additional zoom control.

## How to test

1. In Issues on a copy, move between two rows with J and K. Check the code, single decision, picture and pin. Return one to observation, verify only that row changed and undo.
2. Draw a video box without placing a pin. Reopen it and export Issues CSV. Check its time, observation classification and blank coordinates.
3. Switch rooms from Issues. Measure on the visible scan and cancel. Open a photograph, use both arrow keys and Escape.
4. Compare the report count with confirmed CSV rows. Check close-ups, nearby measurement labels and the final lines of notes.
