---
type: session
date: 2026-12-26-1407
branch: codex/volumetrics-phase-1
status: integration
related: []
---

# Volumetrics Phase 1

## What changed

- The isolated branch `codex/volumetrics-phase-1` was rebased onto `6427e775e`. The current code checkpoint is `646a67f0c`. The [plan](../superpowers/plans/2026-12-26-volumetrics-phase-1.md) tracks the remaining work.
- Materials Save waits for site settings and pile assignments. An assignment failure leaves the draft available for retry and explains which write succeeded. A new assigned pile is saved with its record. Other unsaved measurements remain local with Autosave off.
- The pile and timeline skip stale results when choosing current and previous figures. History keeps dated values. The cover and the generated single-date summary keep the sign of stock.
- Report and package exports wait for pending report text, including edits retained after the editor closes. A failed write keeps the draft for retry. A delayed conflict prompts for reload only when its original project is open.

## Why

A material could appear saved and disappear after restarting. A stale row could supply the headline, and a negative stock figure could print as positive. Opening the report while edits are still pending also needs a check against the saved measurements.

## How to test

1. On a disposable copy, turn off Autosave. Assign a material with density 1.8 t/m³ to a pile and save in Materials alone. Restart the app and check the pile's material, density, volume and tonnage.
2. On a copy with only stale figures, check that History retains the marked rows, the chart shows no percentage change and the headline has no current volume. On a fresh single-pile copy, set a fixed level above the pile and compare the negative figure with the report preview and PDF.
3. After C1 integration, change the base without saving manually. Compare the preview, exported pile page and reopened project. A failed save must stop output.
4. On a copy prepared to reject report writes, edit the title. Try PDF and HTML from the editor and app menu, PDF from command search and a project package. Each attempt must stop before writing an output. Restore writes, retry, then compare the PDF, HTML and package on a clean profile.

## Verification

In the protected runs before the rebase, a project copy with Autosave off retained its material and density through a full app restart. The displayed tonnage matched the saved volume multiplied by the density at the displayed precision. A separate negative-stock check confirmed that the report preview and exported PDF preserved the minus sign in the cover total and generated summary.

The first stale-history run confirmed that dated values remained visible without a current headline. Visual review caught a percentage between stale bars. After the chart fix, the strengthened rerun on a protected copy confirmed that the stale bars and dated rows remained visible without a current volume, change, percentage or latest marker.

The isolated desktop build passed. Focused tests covered PDF, HTML and package refusal, waiting for report text before preparing pictures, and keeping a delayed conflict with the project that owns its draft. The two suites affected by the earlier cancellation failure and missing Python environment passed all 26 tests on rerun. The full branch check is still in progress.

## Open threads

Construction C1 integration is pending. The expanded six-route refusal test has yet to run. Verify the changed base, retry and clean-profile package on the combined build, finish branch checks and review, then recheck the original file hashes. The [Phase 1 Test Hub section](../testing/sections/volumetrics-phase-one.json) stays in `building`. The existing Volumetrics verdict applies to the earlier section.

## Next session entry point

Start with the C1 handoff and Task 3 in the plan. Verify the saved measurement revision before rechecking preview and output, then update the pending proof entries from the combined build.
