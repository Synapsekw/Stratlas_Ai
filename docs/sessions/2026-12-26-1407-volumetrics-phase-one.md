---
type: session
date: 2026-12-26-1407
branch: codex/volumetrics-phase-1
status: ready for review
related: []
---

# Volumetrics Phase 1

## What changed

- The branch `codex/volumetrics-phase-1` sits on `6427e775e` and holds the shared save and report work from Construction Phase 1. The [plan](../superpowers/plans/2026-12-26-volumetrics-phase-1.md) records each step and decision.
- Materials Save waits for site settings and pile assignments. An assignment failure leaves the draft available for retry and explains which write succeeded. A new assigned pile is saved with its record. Other unsaved measurements remain local with Autosave off.
- The pile and timeline skip stale results when choosing current and previous figures. History keeps dated values. The cover and the generated single-date summary keep the sign of stock.
- Report and package exports wait for pending report text, including edits retained after the editor closes. A failed write keeps the draft for retry. A delayed conflict prompts for reload only when its original project is open.
- Exports use the exact report text on disk. Text that changes or fails to save while the save dialog is open stops the file, and a package either carries the checked text or is refused.
- The volumetric preview reads its data again after a base change, a Materials Save, a cancelled Materials draft or a reload, and stays blocked while measurements are unsaved.
- Export package scrolls to its result, so a refusal is visible in a small window.

## Why

A material could appear saved and disappear after restarting. A stale row could supply the headline, and a negative stock figure could print as positive. Opening the report while edits are still pending also needs a check against the saved measurements.

## How to test

1. On a disposable copy, turn off Autosave. Assign a material with density 1.8 t/m³ to a pile and save in Materials alone. Restart the app and check the pile's material, density, volume and tonnage.
2. On a copy with only stale figures, check that History retains the marked rows, the chart shows no percentage change and the headline has no current volume. On a fresh single-pile copy, set a fixed level above the pile and compare the negative figure with the report preview and PDF.
3. Change the base without saving manually and open the report. It asks for a save before showing figures. Export the PDF from command search and compare the preview, exported pile page and reopened project. A failed save must stop output.
4. On a copy prepared to reject report writes, edit the title. Try PDF and HTML from the editor and app menu, PDF from command search and a project package. Each attempt must stop before writing an output. Restore writes, retry, then compare the PDF, HTML and package on a clean profile.

## Verification

The unit suite ran on the combined work: 20,659 passed, 14 skipped and one failed on a duplicate order number in the new test section. The number is corrected and that suite passes. Lint, format, types and the build pass.

On protected copies of two real projects, at 1100 x 720 and scale 1 on the software renderer, all five checks passed, with no outbound requests:

- Material, density and tonnage survive a full restart with Autosave off.
- A base change reaches the preview, the PDF and the reopened project with the same volume.
- Negative stock keeps its sign on the preview and PDF cover.
- Stale figures stay in History without a current headline or percentage.
- Blocked report text stops all six export routes without leaving a file. After recovery the PDF, HTML and package carry the text, and the package opens on a clean profile.

The affected demo specs passed: reports, piles, volumes, dialogs and exports, survey files included. The original project files were hashed before and after: 3,342 files, no difference.

## Open threads

- `package.spec.ts` failed three of its four runs on the real customer package, always at the video seek. The test pauses the video element while the project clock plays, and the player then starts it again and returns to the clock. This branch changes no video code. The test was not run on the base commit, so its earlier state is inferred from the code.
- Reload after a conflict does not read the measurements again. This predates the phase.
- Unsaved drafts are lost if the app is terminated. Field accuracy, input checks and custom bases belong to Phase 2.
- The [test section](../testing/sections/volumetrics-phase-one.json) passes its readiness check and stays in `building` until the branch lands and the founder's disposable copies are prepared.

## Next session entry point

Review the branch, then hand it to the merge coordinator. The Phase 2 build plan follows and needs the founder's approval before work starts.
