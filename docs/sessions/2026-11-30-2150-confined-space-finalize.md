---
type: session
date: 2026-11-30-2150
branch: feat/confined-space-finalize
status: complete
related:
  [
    ../plans/2026-11-28-confined-space-finalize.md,
    ../testing/sections/confined-spaces.json,
    ../guide/48-confined-space-inspections.md,
    2026-11-29-1852-test-hub.md,
  ]
---

# Confined spaces finalized, and proved on the real export

## What changed

- This PR finalizes the confined-space section under the freeze, as the plan's tasks T0 to T14 (each "as built" in the plan): one test for a local frame; one space on screen everywhere; rename and delete of a space; one picker for any number of dropped folders; What arrived per space; the thermal picture; the flight videos as smaller copies made in the background, with Open in video; the location line with both distances; the issue register by space with a 3D view cut from the point cloud; measurement exports in local metres; the Demo chamber with `confined-space-finalize.spec.ts`; the guide chapter; the review fixes of the close-out. Pipeline pack 0.37.0.
- The test hub section `confined-spaces` is `ready`: 75 steps, each driven by an e2e or unit test or a dated run, and `check.mjs --ready confined-spaces` passes.
- T11, the proof run on the real export (plan, "T11 proof run"): both real-data e2e cases passed; 2 inspections arrived as 2 spaces in 8 minutes; every count in What arrived matched a separate count of the export's records; each of the 184 findings with a point lies within 0.26 m of its cloud; two flights' videos were copied in 150 s and three findings opened them at the frame of their picture; the register drew 184 views from the real cloud; the export's files were left as they were.
- Four defects found on the real export, fixed test first: a flight's line read its duration as a clock time; a flight's two videos grouped under "Flight #"; a finding's flight named "Flight #1 path"; the ground's surface hid every room below the take-off.
- Also: `pnpm demo:chamber --room <folder>` passes the generator's options (the hub's data V uses it); the test hub's git-driven tests get 30 s under load.

## Why

The founder chose confined spaces as the section after volumetrics and telecom (18 Nov 2026) and pointed at a real export on 29 Nov 2026: it was not clear how to import it so that findings, videos and pictures are all in the project.

## How to test

First install pipeline pack 0.37.0, in the development app and in the installed one: **Settings** > **Processing tools** > **Choose file**, and pick the 0.37.0 archive in `apps/desktop/dist` of the main checkout once the coordinator has built it. The version must read 0.37.0.

Then open the test hub page (the coordinator sends the link) and run the section **Confined spaces**, in its order: setup, import, inside a space, hand-over, and the six steps on your real export last. Its data letters say what each step needs (the Demo chamber, `pnpm demo:chamber --export <folder>`, your export).

## Open threads

- The full video set of the real export (24 videos, 51 GB of originals): copying it takes about 15 minutes of the graphics card on this PC and waits for a time the founder picks.
- The register's 3D views show the whole shaft from outside with the point marked; the wall in a finding's picture cannot be recognised in them. Whether that reads as a hand-over is the founder's call.
- A snapshot folder without a record is counted nowhere; the project report carries no pictures, by design.
