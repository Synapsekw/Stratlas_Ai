# Find anything from a typed description

Approved 27 Dec 2026 (founder: "ok lets do it"), on the design put to him that day: one detector for the model on this PC, Anthropic and OpenAI; a try-out on a few photos; a closer look; a yes or no check; a comparison with a frontier model. The closer look was to be kept only if it measured better. It did not.

## What was measured first

Eight photos of a construction site, three requests (cars and trucks; tower cranes; earth movers), 19 labelled objects, boxes matched at IoU 0.3, tiny or unclear objects left out. The model on this PC:

| How it looks                                   | Found    | False |
| ---------------------------------------------- | -------- | ----- |
| Whole photo at 1344 px (as before)             | 16 of 19 | 42    |
| The same, invented rows of boxes dropped       | 16 of 19 | 13    |
| Whole photo at 2560 px, invented rows dropped  | 18 of 19 | 5     |
| Whole photo and four close-up sections, merged | 18 of 19 | 45    |
| 2560 px, then a yes or no question per find    | 15 of 19 | 1     |

The two frontier models found all 19, with 0 and 7 false. The set is small and the row filter was made after looking at it, so a second set of unseen photos checks it (session note).

## Decisions

1. A find on this PC sends its photo at up to 2560 px (`askSendMaxPx`). Comparing dates and questions keep 1344 px: two large photos would fill the model's context.
2. Five or more boxes in a row with the same step and size are invented and dropped (`dropRepeats` in `guardItems`), for every model.
3. No close-up sections: about nine times the false finds of the 2560 px photo for no more objects found.
4. The yes or no question is a choice in the panel, **off** by default: it drops most false finds and some real ones.
5. The try-out takes three photos spread over the scope. After it, "Run on the other N" sends only the rest, or its untouched suggestions are taken back in one undoable step.
6. The comparison sends up to 10 of the run's photos to a cloud model, asks first like every cloud run, and adds nothing until the person says so.
7. A photo whose answer cannot be read no longer ends the run: it is left for Try again. Three in a row with nothing read ends it.

No contract change: every request is an ordinary `ai:ask`.

## Execution DAG

| Task                                                                | Needs  | Files                                                      | Tests                              |
| ------------------------------------------------------------------- | ------ | ---------------------------------------------------------- | ---------------------------------- |
| T1 size, row filter, crop, question, comparison (pure)              | none   | `packages/ai/src/{ask,askCheck}.ts`                        | `ask.test.ts`, `askCheck.test.ts`  |
| T2 take back a run's untouched drafts                               | none   | `packages/annotate/src/detections/review.ts`               | `review.test.ts`                   |
| T3 crops of an opened photo                                         | T1     | `detections/prepare.ts`                                    | through the e2e                    |
| T4 runs: second look, unreadable photos, answers kept, try-out rest | T1, T3 | `askAi/{runs,secondLook,sample}.ts`                        | `runs.test.ts`, `sample.test.ts`   |
| T5 comparison store                                                 | T4     | `askAi/compare.ts`                                         | `runs.test.ts`                     |
| T6 panel                                                            | T2, T5 | `askAi/{AskPanel,CompareModels}.tsx`, `custom.ts`, strings | `AskPanel.test.tsx`                |
| T7 whole route                                                      | T6     | `e2e/custom-analytics.spec.ts`                             | two new specs, run the way CI does |

T1 and T2 run side by side; the critical path is T1, T3, T4, T5, T6, T7.
