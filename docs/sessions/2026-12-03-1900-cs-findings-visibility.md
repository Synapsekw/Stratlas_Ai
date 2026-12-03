---
type: session
date: 2026-12-03-1900
branch: fix/cs-findings-visibility
status: complete
related: [../testing/sections/confined-spaces.json, 2026-11-30-2150-confined-space-finalize.md]
---

# Eyes on the imported issues and drafts

## What changed

- This PR puts an eye on the **Annotations** heading of the sidebar tree and on its **Issues** and **Drafts** rows, bound to the issue pins' display switch. The **Drafts** eye hides the draft findings alone (an import brings its findings as drafts), the **Issues** eye the findings that are no drafts; the heading eye hides or shows both and reads mixed while one row is off. A selected finding still shows.
- The rows share the one eye button of a layer row, so no second native tooltip was added (the css guard counts them).
- The test hub step `cs-view-annotations-eye` in the `confined-spaces` section is driven by a new case of `confined-space-finalize.spec.ts` and by unit tests; `check.mjs --ready confined-spaces` passes. The section stays `ready`.
- Also on this PR: the real-export steps of the section state rules instead of the numbers of one export, and the own-data group gains five checks (their run on the founder's data is still due).

## Why

On an imported confined-space project the findings' pins could not be turned off from the sidebar, so a cloud full of draft pins could not be looked at on its own.

## How to test

1. Open an Inspector-imported confined-space project (or the Demo chamber) and put a room on screen in **3D**, with no finding selected.
2. In **Datasets**, group **Annotations**, click the eye on the **Drafts** row: the draft pins leave the view, the other findings stay, and the heading eye shows mixed. Click it again: they come back.
3. Do the same with the eye on the **Issues** row: only the findings that are no drafts go and come back.
4. Click the eye on the **Annotations** heading: every finding pin, its code and its outline leave the view and both rows read hidden. Click it again: all come back.
5. Close and reopen the project: the last choice is kept on this computer.

## Open threads

- None from this fix.
