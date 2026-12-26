---
type: session
date: 2026-12-26-1407
branch: codex/volumetrics-phase-1
status: integration
related: []
---

# Volumetrics Phase 1

## What changed

- Work is isolated on `codex/volumetrics-phase-1` from `33f847c1f`. The [plan](../superpowers/plans/2026-12-26-volumetrics-phase-1.md) tracks the remaining work.
- Materials Save waits for site settings and pile assignments. An assignment failure leaves the draft available for retry and explains which write succeeded. A new assigned pile is saved with its record. Other unsaved measurements remain local with Autosave off.
- The pile and timeline skip stale results when choosing current and previous figures. History keeps dated values. The cover and the generated single-date summary keep the sign of stock.
- Report text saves wait for earlier writes and retain failed edits for retry. The shared measurement check for preview and output still awaits Construction C1.

## Why

A material could appear saved and disappear after restarting. A stale row could supply the headline, and a negative stock figure could print as positive. Opening the report while edits are still pending also needs a check against the saved measurements.

## How to test

1. On a disposable copy, turn off Autosave. Assign a material with density 1.8 t/m³ to a pile and save in Materials alone. Restart the app and check the pile's material, density, volume and tonnage.
2. On a copy with only stale figures, check that History retains the marked rows, the chart shows no percentage change and the headline has no current volume. On a fresh single-pile copy, set a fixed level above the pile and compare the negative figure with the report preview and PDF.
3. After C1 integration, change the base without saving manually. Compare the preview, exported pile page and reopened project. A failed save must stop output.
4. On a copy prepared to reject report writes, edit the title and try the editor, menu, command search and package export. Restore writes, retry, then compare the PDF, HTML and package on a clean profile.

## Verification

With Autosave off, a protected project copy retained its material and density through a full app restart. The displayed tonnage matched the saved volume multiplied by the density at the displayed precision. A separate negative-stock check confirmed that the report preview and exported PDF preserved the minus sign in the cover total and generated summary.

The first stale-history run confirmed that dated values remained visible without a current headline. Visual review caught a percentage between stale bars. After the chart fix, the strengthened rerun on a protected copy confirmed that the stale bars and dated rows remained visible without a current volume, change, percentage or latest marker.

Focused report-text tests cover waiting for a pending write, retaining edits after a refusal and retrying. Verification across delivery routes awaits the shared integration.

## Open threads

Construction C1 integration, remaining protected project and clean-profile checks, combined verification and final review are pending. The [Phase 1 Test Hub section](../testing/sections/volumetrics-phase-one.json) stays in `building`. The existing Volumetrics verdict applies to the earlier section.

## Next session entry point

Start with the C1 handoff and Task 3 in the plan. Verify the saved measurement revision before rechecking preview and output, then update the pending proof entries from the combined build.
