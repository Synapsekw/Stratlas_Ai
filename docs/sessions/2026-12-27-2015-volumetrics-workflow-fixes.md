# Volumetrics workflow fixes

Branch `fix/volumetrics-workflow`, on top of `feat/volumetrics-phase-2`. Local only, not merged.

The founder asked for an evaluation of the whole Volumetrics workflow, then for the fixes, in one round with an end: no wrong volume without a warning, and nothing that blocks the user.

## What changed

- **Pile outlines reach the foot.** The floor model climbs the flank of a pile, so outlines stopped partway up the slope. The ground beneath each pile is now read from the yard around it. Pit edges, walls and trucks beside a pile do not count as yard.
- **An imported DSM keeps its heights**, at full resolution, in metres and in the project CRS, so a third and later survey date can be measured. If heights cannot be kept the import says why.
- **The customer report opens.** Figures the app worked out are saved without asking. A person's own unsaved edits get a Save and continue button, and Ctrl+S saves measurements.
- **Figures appear by themselves** after a project is built, after a date changes and after a volume is drawn.
- **Warnings** for overlapping piles (screen and customer report) and for two surveys that lean, bend or sit at different heights (screen, CSV files and reports). The height check is a port of the one Construction uses.

## Evidence

- Generated yard with known cones, in the real app: 413.9 m³ against 418.9 and 500.2 against 508.9; third survey 572.3 against 576.0 and 253.8 against 254.5. The figures were there within about a second.
- One independent review found four faults that gave wrong results. All four are fixed and have tests.
- On a copy of a real project the new outlines follow the foot of every freestanding pile.
- Unit, type, lint and format checks pass, the Python suite passes, and 17 end to end files on volumes, piles, dates and reports pass the way CI runs them. The end to end runs also showed that a pile could open partway down its panel; it now opens at the top.

## Known, left for now

- Existing projects keep the outlines they have. Build the project again to get the new ones.
- Where a pile merges into an earth wall, a person has to check the outline.
- A volume measured from a fixed level or a design is not flagged when surveys sit at different heights.
- Older saved figures get the height warning once the measurement is opened.
- DSM import stays limited to 300 MB and 12,000 x 12,000 pixels.
- A pile leaning on a bank reads low on the toe surface base.
- Ctrl+Z does not bring back a deleted pile; the Undo button does. The order of the new project steps, the crowded Project tab and the material names are unchanged.

## How to test

1. Create a Survey project with two DSM files. When the job says Done, the Volumes panel shows figures without reopening.
2. Look at the outlines on the map: they run around the foot of each pile.
3. Add a survey date, then Add data with its DSM file. The import says the heights are kept, and the Volumes panel shows the new date.
4. Draw a volume around an existing pile. It has a figure at once, and the panel warns that the two overlap.
5. Rename a pile, open Reports and the volumetric report. Press Save and continue; the preview and the exports come back.

Before landing: the pipeline pack needs a new number, because the outline code runs in it.

## Added later the same day

A pile that had been opened dropped out of the total of its date once a later survey date was added, in the inventory, the dates strip and the change to the next date, and stayed out after a reopen. Opening a pile stores its figure for the latest survey; with a later date that stored figure was checked against the later survey and read stale. It is now judged by its own date (`datedStale`), as every other date's figure is. The reported steps, a reopen included, give the right total in the real app.

To test: open a pile, go back to the inventory, add a later survey date with its DSM file, then look at the date before. The pile is still counted.

Checks on a real yard then found more, all fixed: the 3D ground beside a gap in the survey no longer drops away, and piles that touch keep their place in the total when a date without data is added.

## Three small additions (`fix/volumetrics-warnings`)

- **Older outlines are named.** A survey added after the piles were traced is measured with the outlines of the date they came from. The Volumes panel, the dates strip and the customer report now say so, with that date. Piles with an outline of their own on the date, or one outline drawn for every date, get no notice. The piles are not traced again.
- **More DSM files are read** when a survey is added later: the floating point predictor, a separate plane per band, and 32-bit heights with a second band for their coverage (0 there is a gap). The size limits and BigTIFF stay as they were.
- **Cut & fill explains itself** whenever its net differs from the inventory change, in both directions and for the whole site. The figures are unchanged.

To test: create a Survey project with one DSM, add a later date with its DSM, and look at that date in the Volumes panel, on the dates strip, in Cut & fill and in the volumetric report. The panel, the strip and the report name the date of the outlines, and Cut & fill says why its net is not the inventory change.
