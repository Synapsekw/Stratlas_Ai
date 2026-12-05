---
type: session
date: 2026-12-05-1853
branch: docs/cs-demo-dev-setup
status: complete
related:
  [
    ../testing/sections/confined-spaces.json,
    ../../tools/demo/chamber-demo.mjs,
    ../../apps/desktop/src/main/demo.ts,
  ]
---

# Confined spaces: the Demo chamber in a dev run, and where two steps get their data

## What changed

- A dev run (`pnpm dev`) lists demo projects only when `QUADRION_DEMO` names their folder (`demoRoot` in `apps/desktop/src/main/demo.ts`), so the steps that offer the **Demo chamber** could not be followed from a plain `pnpm dev`. This PR adds three actions to the setup step "The page and app are the same build": if the Demo chamber is not built yet, run `pnpm demo:chamber` in the checkout (it writes `apps/desktop/demo/demo-chamber` and lists it in that folder's `demo.json`); start the app from PowerShell in the checkout with `$env:QUADRION_DEMO="$PWD\apps\desktop\demo"; pnpm dev`; Projects then lists the Demo chamber. The installed app lists its demos without this. The step's check is unchanged.
- Every step that offers the Demo chamber (the ten work, view and report steps, and the note in "Your real project opens with its spaces") now points back to that setup step by its title.
- "Each space keeps its own findings" says where North room and South room come from: the spaces the import steps make from the generated test folder, or the two rooms the Demo chamber holds as it is (`tools/demo/chamber-demo.mjs` names them so, and each holds its own findings, so the check holds there). Its `needs` still names the generated test folder, so "You need" shows the path.
- "Photos with GPS stay outside the room" says which photos: any drone photos with a GPS position, for example a few from another project. In the checkout the demo build (`pnpm demo:build`) leaves such photos in `apps\desktop\demo\demo-photo-processing\photos`; two of them were checked for a GPS block. The end to end test makes its own two small photos with a GPS position; no data letter covers photos, so none was added. The step counts any dataset with map coordinates, wherever it lies, so photos from elsewhere do.
- Twelve steps were reworded, none changes what it checks: each keeps its answers through `was`.

## Checked

- `node tools/test-hub/check.mjs --ready confined-spaces` and `node tools/test-hub/check.mjs`: 0 errors (the 18 warnings are in other sections and were there before).
- `node tools/agent/check-public-text.mjs` on both files: no client or site names.
- The generic page built before and after: Confined spaces 82 steps, 23 due for a retest, both times; its latest recorded answers that still count are the same (19 passes, 2 skips).

## How to test

1. Open the test hub page once the coordinator has republished it.
2. In Confined spaces, open "The page and app are the same build". Its last three actions give the command that shows the demo projects in a dev run.
3. In the main checkout, in PowerShell, run that command. On Projects, the Demo chamber is listed.
4. Open "Each space keeps its own findings": it says where North room and South room come from.
5. Open "Photos with GPS stay outside the room": it says which photos to import and where the checkout holds some.
6. Your earlier answers on these steps still stand.

## Next session entry point

The coordinator lands this branch and republishes the test hub page to the same link.
