# Volumetrics Phase 2: clear inputs and methods

Approved on 26 December 2026, with the older-pile choice settled as option A. Built on `feat/volumetrics-phase-2`, cut from the approved Volumetrics Phase 1 branch. No merge, push, installer or change to an original project is part of this phase. Phases 3 and 4 need their own approval.

## Goal

Every volume states what it was measured from and how. Four ways a wrong figure can look correct are closed, and a pile whose calculation method changed is shown for review.

## Decisions

- **Heights (task 1).** One reader (`aio_pipelines/elevation.py`) turns a raster band into metres: `(stored * scale + offset) * unit`. A band without a unit is in metres, as before. An unknown unit, a zero scale or a non-finite scale or offset is refused with a reason. Masks and alpha are honoured, not only a no-data value. The encoding joins a prepared surface's fingerprint only when it is not the identity, so existing surfaces stay valid.
- **Coverage (task 2).** Per pile zone, the share of cells missing on each date and on both together. The limits are the engine's own (`PARTIAL_SHARE` 0.02, `REFUSE_SHARE` 0.20). Up to 2 % missing is normal. Above that the pile is marked partial, and a date without the pile is never read as "removed" or "new" (status `partly-covered`). Above 20 % the status is `not-covered` and there is no change figure. The change of a partial pile is over the common cells and says so.
- **Custom base (task 3).** Its vertices take the ring's prepared line-up once, in both engines, before heights are read under them. Stored vertices stay unshifted. A site-wide ring has no line-up, so its base does not move. The fingerprint changes only for a custom base on a lined-up ring.
- **Dates (task 4).** Changed name or date details rewrite `tiles.json` without preparing the heights again. A surface named with a date it does not belong to is refused; a surface with no date accepts the given one, as before.
- **Accuracy (task 5).** Without a checkpoint error there is no survey error: the field is left out and the CSV cell is empty. A given zero stays zero.
- **Older piles (task 6, option A).** They still move to the standard base automatically. Each moved pile is listed with the old and new figure, difference, date, method and grid size, and stays marked for review until a person accepts it. Reports say so until then. The old method has its own name.

## Execution DAG

| Task                                      | Files                                                                                                                           | Needs |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----- |
| 1 Heights                                 | `elevation.py`, `survey/prepare.py`, `volumetric/grid.py`, `volumetric/build.py`, `change/surface.py` and the other DSM readers | none  |
| 3 Custom base, and the resolver half of 4 | `packages/survey/src/engine/*`, `python/.../survey/compare.py`, renderer callers and the report reader, shared fixtures         | none  |
| 2 Coverage                                | `volumetric/process.py`, `package.py`, `build.py`, `packages/schema/src/volumes.ts` and its readers                             | 1     |
| 4 Dates (prepare half)                    | `survey/prepare.py`                                                                                                             | 1     |
| 5 Accuracy                                | `process.py`, `package.py`, `build.py`                                                                                          | 2     |
| 6 Older piles                             | `kitAccept.ts`, `compareStore.ts`, `measureStore.ts`, schema, volumes page, reports, wording                                    | 3     |

Batches: {1, 3} in parallel, then {2, 4, 5} beside {6}, then the shared checks. Critical path: 3, 6, end to end, review.

## Tests, failing first

1. Equal terrain as metres, scaled integers with an offset, feet and US survey feet gives one volume through `survey.prepare` (direct, resampled, reprojected, turned) and through `volumetric.build` (block mean and bilinear). Internal masks stay gaps. Unknown units are refused. An unencoded file keeps its fingerprint.
2. A masked later survey never gives "removed"; a pile that is gone does. The limits are tested on both sides. No change figure above 20 %, in `volumes.json` and the CSV.
3. Shift, turn and scale with a custom base: the volume follows the move exactly, the same in both engines (shared fixtures). Offset vertices read the height under the moved vertex. Site-wide unchanged. Old lined-up results read stale; others keep their fingerprint. Report, series and editor use the same frame.
4. A new date or name is saved without new tiles; results on the old date read stale; a conflicting date is refused in both engines.
5. No checkpoint error gives no survey error; zero stays zero.
6. Migration keeps both figures, the review mark survives save and reopen, accepting is an ordinary saved edit with undo, read-only projects change nothing, and reports carry the mark.

End to end: the specs that cover changed screens (`volumes-*`, `pile-panel`, `volumetric-build`, `survey-*`), run as CI runs them, and the Phase 1 real-project specs on protected copies. The original real figures are replayed before and after. Originals are hashed before and after.

## Contract

`packages/schema` changes get rows in `docs/architecture/contract-changes.md`. The Python changes need a new pipeline pack; its number comes from the merge coordinator at hand-over.

## Limits

This proves consistent calculation, not accuracy on the ground. That needs independent outlines, volumes and checkpoints.
