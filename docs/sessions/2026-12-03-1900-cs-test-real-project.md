---
type: session
date: 2026-12-03-1900
branch: docs/cs-test-real-project
status: complete
related: [../testing/sections/confined-spaces.json, 2026-11-30-2150-confined-space-finalize.md]
---

# Confined-space test steps use the imported real project, not the Demo chamber

## What changed

- This PR rewrites the 23 steps of the test hub section `confined-spaces` that needed the Demo chamber. 17 now run on the project made from the real export (data R), worded for any Inspector export ("a space", "the merged cloud of a space", "one of its flight videos"); the demo's room names are gone from them.
- Five steps that a `cs-real-*` step already checks on R (video at a finding's moment, the Issues and Drafts eyes, the Globe pin, the register and its 3D views) run on the first project made from the generated data X instead, so no two steps test the same thing on R.
- The location line step reads an unmarked finding on R and the marked one on X: the real export has no marked finding.
- `cs-real-import` moved from the last group to the end of the import group, and `cs-view-demo` (now "The project of your real export opens with its spaces") from setup to the start of the view group, so every step that uses the real project comes after its import. The `demos` entry is removed: no step needs a demo project any more.
- Every step keeps its id, kind and proofs. `check.mjs --ready confined-spaces` passes.

## Why

The founder tests in the app as it is on his computer, where no Demo chamber exists (it only comes with an installed build or `QUADRION_DEMO` in development), so the Demo chamber steps could not be answered.

## How to test

1. Build the test hub page and open the section Confined spaces.
2. No step names the Demo chamber or waits for a demo build; the steps on R come after "Your real export imports", and each can be done on the project imported from the real export or on the first project of X.

## Open threads

- The reworded steps have a new text hash, so the page shows them as not yet answered.

## Next session entry point

The coordinator lands this branch after `fix/cs-findings-visibility`, which it sits on, and republishes the test hub page.
