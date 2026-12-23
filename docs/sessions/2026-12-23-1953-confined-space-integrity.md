---
type: session
date: 2026-12-23-1953
branch: codex/audit-fixes
status: complete
related: [2026-12-23-1839-desktop-audit-fixes]
---

# Confined spaces Phase 1

## What changed

- Review actions use the visible register order. Switching spaces clears hidden selections. Merges also check issue ownership.
- An export retries an unsaved edit and stops if it cannot save. Both PDFs, issue files and the package check the saved revision when reading the findings.
- Repeat Inspector imports resolve shared points of interest within their inspection. Partial imports keep other flights' evidence and count the retained records.
- The report separates unrated findings from empty results. Default local detail pages include unrated findings. Each photo caption and crop follows the file that actually opens. The report carries location checks and local frames.
- A read-only recipient can tell when a video was omitted and is never asked to prepare a copy.

## Why

A review could affect an unseen room or export an older status. All findings in a field project were unrated, making an empty summary especially misleading.

## How to test

1. Open a disposable two-space copy. Select all rows in one room and change rooms. Check that no selection remains. Approve the second room, inspect the saved file and undo. Navigate across the last visible row.
2. Run the confined space integrity Electron spec. It makes a backup fail in a temporary project. Both PDFs, CSV and package creation must stop. The next successful export must show the pending edits.
3. Export a register per room and the project report. Check the same codes, severity, status and unplaced positions against the project and CSV. Open full and video-excluded packages with a clean offline profile.
4. Repeat a one-flight import with the matching processing runtime. Check unchanged pins, video moments, names and copy states for the other flights.

## Verification

- On an independent copy of the installed field project, compared every detail page of both room registers and the project report to the saved issues. Checked the CSV and both packages, including the unplaced findings. Played one timed finding per flight in a clean offline profile and tested the omitted-video message.
- Tested room switching, undo and a failed backup on that copy. Both PDFs, CSV and package creation stopped. Repair and retry preserved the in-memory edits.
- Reimported one actual flight from its original export after reviewing one finding on that flight and another on an unselected flight. The saved IDs, codes, statuses, notes, room assignments, cloud pins and video moments matched the pre-import set.
- All 53 selected Electron cases passed at 1100 by 720 on WARP. All 174 Flyability tests passed with the workstation PDAL executable configured.

## Open threads

- Release the updated desktop and processing code together. The installed build and main checkout are unchanged.
- Only the register is room scoped. Check all stored project reports before sharing a package. The operator still has to verify the physical wall and review every draft.
- An old duplicate ID can identify only one record for incoming cross-references. The first retains the ID and other findings retain their edits under distinct IDs. A finding already overwritten in a past build needs a source or backup to recover its lost edits.

## Next session entry point

Review the field evidence with the operator before beginning the exception queue and manual photo selection. Keep the existing import and viewer.
