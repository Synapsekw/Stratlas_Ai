---
type: session
date: 2026-12-23-1839
branch: codex/audit-fixes
status: complete
related: []
---

# Desktop audit fixes

## What changed

- Restricted read-only deliveries to supported files and referenced assets. Estimates follow the selected mode. Working archives warn about private contents.
- Coordinated desktop and processing saves with [a shared writer lock](../architecture/adr/0015-shared-manifest-writer.md). Reserved each resumed job before launch and read saved logs from the end.
- Added Team notices for missing files and history-only changes. A later sync or import retries waiting reviews.
- Deferred project sizing, bounded folder scans and accelerated picking on large static meshes. Removed an unused RF worker.
- Clarified evidence labels, compact video controls, report scope and undated layers. Corrected the version used by the desktop test launcher. Replaced source parsing with direct job-start tests.
- Added `pnpm check:volume-release <series.csv> <reference.csv>`. The volume-over-time export must use cubic metres. The reference needs `pile,date,volume_m3`, including a TOTAL row per date. Partial investigations keep their existing thresholds.

## Why

Protect existing edits and customer deliveries before continuing the inspection work. Keep the established workspace and test it at laptop size.

## How to test

1. On a disposable project, export with **Read-only player** on. Reopen the package and check the chosen layers and evidence. Verify that unrelated files and saved chats stay out. Turn the option off to see the working archive warning.
2. With the matching processing pack, change a project name while a job adds a layer. Reopen and check both. Double-click Resume on a stopped job and check that only one run starts.
3. Sync a review before its file arrives. Check the Team warning, restore the file and sync again. The pending review should apply unless superseded locally.
4. Open the demo chamber at 1100 × 720. Use the test hub checks `cs-view-video-at`, `cs-report-scope` and `cs-report-register`. Check the 39-second jump and compare all spaces with one space.

## Verification

- Reopened all six generated demo packages, ran the installed processing pack self-test and exercised multi-process saves. Verified failed writes, repeated imports, excluded drawing pages and private files in synthetic projects.
- The median library metadata request on the same 20,050-file synthetic folder fell from 156 ms to 1.25 ms. The bounded size scan ran separately in 276 ms and reported a partial count.
- On a synthetic million-triangle cylinder, median picking fell from 24.6 ms to 0.10 ms after about 37 ms of preparation over ten idle callbacks. All 27 rays returned the same triangle, distance and coordinates. These timings do not predict field performance.

## Open threads

Re-export old deliveries after reviewing their contents. Incoming layer and capture changes still appear in history only. Repeat the performance and inspection checks on representative field data before release.

## Next session entry point

Build the app and processing pack together for the combined test. Resume the confined spaces acceptance checks afterwards.
