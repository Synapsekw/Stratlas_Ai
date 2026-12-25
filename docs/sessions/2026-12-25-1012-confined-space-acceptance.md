---
type: session
date: 2026-12-25-1012
branch: codex/audit-fixes
status: complete
related: [2026-12-24-1809-confined-space-delivery]
---

# Confined space field acceptance

## What changed

The picker and processing tools recognise flights stamped near the end of recording when both duration measures corroborate the elapsed time since record creation. Sorting still uses the raw stamp. The corrected clock reaches the flight summary, path, video, finding and picture. Reimport can refresh the capture time on an edited finding for the same flight and snapshot list. A retained video follows its pose clock even if Flight videos is unticked. Each visible still uses the aspect ratio of its own header. The thermal original keeps its separate treatment.

## Why

The export contained both 4:3 and 16:9 pictures. The imported camera metadata described all of them as widescreen. The absolute times were several minutes late even though the relative video links were correct. Source recording metadata, snapshot records and camera timestamps independently identified the end stamp.

## How to test

1. Use a fresh import and an isolated copy of an existing project. Compare the picker, flight summary, video and both PDFs with the camera originals. Compare each type of picture against the scene. Check a split recording across its join.
2. Move a pin, record a decision, attach a measurement and reimport one flight and then all flights. Repeat with Flight videos unticked. Check the saved edit, picture order, room, video time and marker.
3. Try a failed save, an empty register, unrated drafts and an approved selection. Revise the finding and check the previous issue is stale. Give only the latest single-space package and PDF to an independent reviewer on a clean profile.

## Verification

The two isolated copies each contained 192 findings across two spaces. Source reconciliation accounted for 26 points of interest without snapshots and one extra picture folder with no record. All 576 imported photos matched the source. Eight findings could not be placed. Six video joins preserved the frame sequence. The corrected times for the edited copy matched the phase clock on all 192 findings and came within two seconds of all 118 available camera timestamps. A single-flight and a reverse-order import kept the saved decisions, room, pin, picture order and measurement. A blocked save stopped both PDFs, the package and CSV until retry.

The corrected processing tools passed all 176 Flyability tests. The picker and import fixtures passed 51 project tests. The corrected reimport with videos turned off kept all 24 copies aligned and matched the finding and image clocks on the fresh project as well. Both CSV exports matched all 192 identifiers, statuses, times and local positions or explicit absences. Changing the one-room selection made the first issue stale. The second revision matched its preview and saved attachments. Both read-only packages opened on clean profiles without an outbound request. The restricted package rejected a wrong passphrase. These are software checks. Field acceptance is pending.

## Open threads

The processing tools and app must ship together. The installed application and live project have not been upgraded. Reimport a working copy before relying on corrected times. Findings without a hit and those whose sensor and cloud distances diverge require an inspector's judgement. All names, approvals and severity changes used in field tests are confined to disposable copies.

## Next session entry point

Use the Test hub on the matching build. Obtain the inspector's surface checks, an unaided offline review and the founder's verdict before accepting this section.
