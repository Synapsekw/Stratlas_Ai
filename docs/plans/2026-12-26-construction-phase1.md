# Construction Phase 1: reliable saved decisions and exports

Approved on 26 December 2026 after a read-only end-to-end Construction and Telecom audit. This implementation is Construction Phase 1 only; later Construction phases and Telecom changes require separate approval.

## Goal and constraints

Make measurement exports agree with the revision the operator requested, use aligned geometry consistently in the pile footprint, retain reviews only for the same evidence, and store model-change issue positions in the correct date frame. Preserve explicit Save/Autosave preferences, read-only packages, missing-volume exclusions and unrelated change producers.

Work in an isolated branch from the audited baseline. Do not edit another session's checkout or build output, original project/source files, or the open user preview. Use guarded real-data copies and a separate profile. Keep private data, screenshots and operational paths outside the repository. No release, installer, merge or push is part of this phase.

## Execution DAG and ownership

Isolation and baseline checks precede three independent tasks:

1. Save/revision barriers own measurement state, export/report/package entry points and their IPC/job fields.
2. Coordinate fixes own the pile header/panel and the change-to-issue action.
3. Review identity owns change matching, provenance, prior evidence, pending change writes and in-flight AI checks.

Tasks 1 and 3 agree a pending-save API without sharing file edits. Integrated checks and an independent review follow all three tasks. A separate build and guarded real-data retests precede handoff. The critical path is save/review integration, build and output verification.

## Task 1: measurement and review output consistency

- Write failing tests for an unsaved measurement edit, a failed write, a write in flight, project switches and edits during a native destination dialog.
- Persist and verify the requested measurement revision before measurement-bearing outputs. Failed or changed state must prevent output and retain edits.
- Carry an optional exact-byte measurement revision to the actual report/job/package read. Pin verified bytes in streamed packages. Optional renderer-chosen destinations keep the native dialog inside revision validation; legacy callers retain their existing path.
- Include survey export, project reports and package handoff. Shared report paths used by Construction receive the same protection without adding new industry features.
- Wait for pending change-review writes before exporting them. An uncommitted note draft still requires Save note.
- Run existing save, export, report, package and Python survey-export regressions plus the new tests.

## Task 2: coordinate consistency

- Write failing tests showing scaled polygon footprint disagreement and double alignment of a new model-change issue.
- Pass the existing aligned measurement points into the pile header, keeping native stored points untouched.
- Convert component-origin sightings into their source layer's date frame exactly once before issue save. Preserve raw vector/detection geometry behavior.
- Preserve the existing ineligibility of removed components for Make issue and enforce it at the action boundary.
- Run pile, action and annotation date-frame tests with identity, translation, rotation and scale.

## Task 3: review evidence identity

- Write failing tests for reused ordinal IDs, reordered/ring-reversed geometry, material evidence changes, ambiguous matches and late AI responses.
- Match regions by unique canonical spatial identity and context, separately from deciding whether their evidence is unchanged.
- Reopen when prior provenance is unknown or material evidence changes. Keep one prior evidence/review snapshot instead of silently attaching an old decision to new evidence.
- Save versioned provenance using existing input metadata. Do not change segmentation or cloud/frame algorithms.
- Keep TypeScript and Python merge behavior consistent and expose pending-save verification to Task 1.
- Bind failed review retries to the exact file revision originally loaded, even after background listing or reload. A verification read must not acknowledge another author's replacement as the editor's baseline.
- Bind journal review replay to its originating evidence so synchronization cannot reactivate an old decision on changed evidence.
- Explain reopened evidence in the review UI and document strict-schema/older-reader limitations.

## Validation and handoff

- Run `pnpm check`, affected Python tests and an isolated desktop build. Run every changed e2e spec with all demos built at 1100 x 720, scale 1 and WARP.
- On a fresh protected real Construction project, edit a label/coordinate with Autosave off, export without manually saving, reopen and compare saved geometry, CSV/DXF, report and package. A failure must retain the edit and refuse output.
- Verify the real scaled polygon has the same area in the pile header, measurement view and report. This proves internal consistency, not independently surveyed truth.
- Save/reopen a real-region review and note. Distinguish actual reprocessing from controlled rerun probes using copied real region evidence.
- Open a delivered package in an empty recipient profile and verify saved data. Check original hashes and write-guard logs.
- Leave an isolated review preview and simple test-hub steps. Do not advance to Phase 2 until this phase is reviewed.

The audited Construction project has no registered two-date model pair. Model-component field proof remains pending unless suitable real source data is found; synthetic regression tests do not replace it. Independent surveyed checkpoints/volumes also remain outside this phase's internal-consistency evidence.
