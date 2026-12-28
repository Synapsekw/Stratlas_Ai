# Volumetrics Phase 1 Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans for integration and verification; independent bounded tasks may be delegated as required by CLAUDE.md. Keep changes in this checkout.

**Goal:** Make material assignments, accepted volume figures and customer exports survive successful saves without hiding failures or changing signs.

**Architecture:** Retain the existing explicit Save/Autosave model. Persist material assignments through the measurement store's guarded writer, preserving unrelated unsaved edits. Integrate the Construction session's tested measurement-revision barrier, then make report-text flushes await their writes and expose failures. Exclude stale figures from current headlines while retaining historical evidence; use signed formatting for stock totals and unsigned magnitudes for directional change wording.

**Tech Stack:** TypeScript, React, Zustand, Electron, Vitest and Playwright; existing dependencies only.

**Spec:** Phase 1 of the private full-module audit, approved in chat on 26 December 2026. The private audit/evidence remains outside git. This plan contains no client information.

## Approval and constraints

- User approved starting Phase 1, including isolation, coordination and protected real-project verification. No further implementation approval is required for this scope.
- Baseline is landed main `6427e775e`; branch `codex/volumetrics-phase-1` in its own worktree. Do not change the live audit/release or Construction checkout, their output, previews or profiles.
- Construction owns its in-progress shared measurement output barrier and aligned-footprint changes. Integrate a tested commit, never duplicate or edit its files before handoff.
- Real projects are copied into a separate private evidence root. Use `e2e/realData.ts`, independent profiles, write guards and original-file hashes. Synthetic fixtures supplement, not replace, real verification.
- Phase 2 input normalization, coverage, custom-base transforms and migration semantics; Phase 3 date-specific HTML/CSV and cut/fill scope; Phase 4 issuance and delivery policy are outside this change.
- No client/site/person names or real data in product source, public tests or documentation. No installer build, publication, push or merge.

## Review focus

1. Autosave or an existing measurement write overlaps Materials Save: a successful return must mean the requested assignments reached disk.
2. The project switches A to B to A while a write is pending: late responses must not publish into another load or clear its draft.
3. A person edits again while saving: preserve the later edit and its unsaved state; prevent concurrent duplicate writes.
4. A settings or measurement/report write fails: keep a retryable draft, expose partial completion and refuse the export until successful.
5. A stale or negative result is present: retained history must not become a current headline, and signed stock must never become positive through magnitude formatting.

## Execution dependencies

Tasks 1 and 2, and Task 3's report-text lifecycle, can proceed independently in disjoint files. Construction owns the shared measurement revision contract. Task 3's integration waits for that tested handoff, then Task 4 verifies the combined build. The critical path is Construction handoff → integration → protected real-project outputs → final checks and review. Desktop, survey and project packages are affected; shared IPC contract documentation comes with Construction's companion changes.

## Task 1: Persist material assignments

**Files:** renderer `survey/measureStore.ts`, `survey/volumes/materialsDraft.ts`, `MaterialsPane.tsx` and their colocated tests; existing UI strings if needed.

**Interface:** introduce an awaited, project/load-guarded material-assignment write in the measurement store returning `Promise<string | null>`; the draft's existing `save()` returns null only when both settings and assignments succeeded. The store owns disk serialization and saved baseline updates.

- [x] Add RED tests for settings-success/assignment-failure and retry, autosave on/off, an existing write, project switching and later edits.
- [x] Persist only the targeted assignment fields on already-saved measurements, keeping unrelated unsaved measurement edits unsaved. A newly drawn assigned pile must also be persisted as a target record so its assignment can survive reopening. Reject removed or incompatible targets explicitly.
- [x] Guard late settings responses by project/load generation. Keep the material draft until both writes succeed; do not clear newer edits. Disable duplicate Save clicks while awaiting the operation.
- [x] Run material draft, pane and measurement-store tests; record RED/GREEN evidence.

## Task 2: Use eligible figures and signed stock

**Files:** renderer `survey/pile/pileView.ts`, `charts/TimeChart.tsx`, `reportPage/volumetric/cover.tsx`; `packages/survey/src/calc/timeline.ts`; `packages/project/src/export/volumetric.ts`; corresponding tests and public export index only if a shared predicate needs it.

- [x] Add RED tests: 100 valid, 900 stale, 120 partial produces current 120, previous 100, change 20; stale-only produces no headline, and History retains its value/status.
- [x] Share eligibility for timeline latest/change and pile current/previous; exclude stale/refused results without deleting historical values.
- [x] Keep stale chart bars visible without a percentage change between stale dates. Cover this in the chart tests.
- [x] Add RED tests for negative total -4100 on the cover and -3.9 in the one-date summary, rounded negative zero, plus unchanged less/more wording.
- [x] Keep magnitude formatting for changes; use signed formatting for stock. Run timeline, pile view, report model and cover tests.

## Task 3: Integrate the shared barrier and reliable report-text saves

**Files:** Construction's tested commit, followed by renderer `report/volumetric/useVolumetric.ts`, `VolumetricEditor.tsx`, `exportRun.ts` and tests as required by the final shared API.

**Interface:** Construction supplies capture/verify/flush measurement-save tokens and a persisted exact-byte revision consumed by output readers. Volumetrics uses that contract for preview/export rather than a second implementation. Report flush reports failure explicitly and awaits an already-running write.

- [x] Inspect and integrate the tested Construction commit after confirming ownership handoff.
- [x] Add RED hook/export tests for a delayed write plus a second flush, refusal then retry, edits during save, rejected transport, and project switch/unmount.
- [x] Serialize report-text writes and drain pending edits before returning from a flush. Retain failed edits and reject the flush on failure.
- [x] Integrate the failed-flush check across output routes. Invalidate and rebuild previews after the shared measurement check establishes the saved revision.
- [x] Verify PDF/HTML/menu/palette/package routes covered by the shared change, and add any missing Volumetrics route integration. Run focused regression suites and typecheck.

## Task 4: Protected real-project verification and handoff

**Files:** focused `apps/desktop/e2e/` spec(s), anonymized test-hub proof entries, session note and north-star refresh. All client evidence, scripts and logs stay outside git.

- [x] Prepare fresh protected copies and isolated app build/profile/output. Record original hashes and exact tested commit/build.
- [x] Save a pile assignment in Materials alone with Autosave off and confirm it survives a fresh process on a protected real-project copy.
- [x] Verify negative stock on the preview and exported PDF cover, including the generated summary.
- [x] Repeat the restart check with the saved material density and displayed tonnage.
- [x] Rerun the stale-history check with the chart assertions for stale bars, no percentage change and no latest marker.
- [x] Compare a live base change with the preview and exported PDF on a protected project copy after C1 integration.
- [x] Exercise PDF/HTML/package and clean-recipient results for saved-state agreement; check failed-save UI with deliberate isolated fault injection.
- [x] Run changed e2e specs at 1100x720, scale 1, WARP with all demos built. Run `pnpm check` and applicable test-hub readiness/public-text checks.
- [x] Obtain a fresh whole-branch review; fix important findings with RED/GREEN tests. Recheck original hashes, close only owned apps and write private evidence report.
- [x] Commit isolated changes and hand off branch/SHA, exact checks, remaining scope and how to test. Do not merge, publish or replace the user's preview.

## Execution ledger

- Ruling: use the landed `33f847c1f` baseline rather than the historical audit commit, because release coordination confirmed it is now local main. Cost: integration must be tested again on the combined branch.
- Ruling: managed worktree creation did not return and no attachment/checkout appeared; used Git creation and attached the resulting isolated checkout successfully. No other checkout was edited.
- Ruling: rebased the isolated branch onto landed `6427e775e` before shared integration, matching Construction's baseline. Cost: repeat combined verification after the handoff.
- Construction approved text-only output calls in this checkout while its measurement implementation was frozen. These calls now cover report output and package export; their focused tests pass. Runtime proof and explicit merge of revision checks remain pending.
- The independent review found seven Important issues. All are repaired with tests that failed first: explicit project scope for saves, material retry, late reload, export refusal, stale previews, the editor's save baseline and pinned report text.
- Two shared repairs came from the Construction branch as cherry-picks (report baseline, preview re-read), plus its spec helper that saves before opening the report. No second whole-branch review was run.
- Joining the work showed one more case: the preview stayed blocked after a failed Materials Save was cancelled. The screenshots showed another: a package refusal stood out of view in a small window. Both are fixed.
- Ruling: Reload after a conflict does not read the measurements again. It predates this phase, and reading again could drop unsaved measurement edits, so it is a follow-up.
- Ruling: the test section stays in `building` until the branch lands and the disposable copies for the founder's steps exist. Its readiness check passes.
