# Test hub: how to write a section

For sessions. The founder reads the page, never these files. The design is `docs/plans/2026-11-29-test-hub-design.md`; the contract in code is `tools/test-hub/schema.mjs`, and when this text and that file differ, the file is right.

## Layout

```
docs/testing/
  README.md                 this file
  sections/<id>.json        the steps of one section, in working order
  results/<id>.json         the public ledger of that section: runs, verdicts, fix items
  known-flaky.json          end to end tests that fail now and then

tools/test-hub/
  schema.mjs                the contract: fixed lists, validators, label tokens, store keys
  files.mjs                 paths, reading and writing, the private folder
  catalogue.mjs             the app's English labels
  validate.mjs              shape and ids of the files (below)
  check.mjs, proofs.mjs     the check: order, proofs, labels, states (below)
  build.mjs, facts.mjs,     the build: the page model, the build facts, what is due for a
  retest.mjs                retest, and the page file
  page.html, logic.mjs      the page and its rules; the build inlines the rules into the page
  record.mjs, ledger.mjs    the way back: results into the ledger, notes into the private folder
  page.check.mjs            drives the built page in a browser (below)
  __fixtures__/             one valid file per shape, and one broken section
```

Nothing under `docs/testing/` names a client, a site, a tester or a person. Notes and screenshots of a run stay in the private folder outside the repository.

## Validate while you write

```
node tools/test-hub/validate.mjs docs/testing/sections/<id>.json
node tools/test-hub/validate.mjs
```

The first checks one file by its `format`. The second checks every file under `docs/testing/` and the sections against each other. Each issue is printed as `path: what is wrong [code]`, and the command exits 1 when there is one. This is shape and ids only. Order, proofs against real tests, labels against the catalogue and the state rules belong to `check.mjs`.

## The commands

```
node tools/test-hub/check.mjs                      every section; exit 1 on an error
node tools/test-hub/check.mjs --ready <id>         the hand-over gate for a section still "building"
node tools/test-hub/build.mjs --public             the generic page, to tools/test-hub/dist (git-ignored)
node tools/test-hub/build.mjs --private <folder>   the private page, to <folder>/dist
node tools/test-hub/build.mjs --check              exit 1 when the built page is out of date
node tools/test-hub/page.check.mjs                 drive the built page in a headless browser
pnpm test-hub:page                                 the generic build, then that browser run
node tools/test-hub/record.mjs <export.json> --private <folder>
node tools/test-hub/record.mjs --approve <id> --build <sha> [--not-run <ids>]
```

`pnpm test-hub:check` and `pnpm test-hub:build` are the first and the third of these as scripts; what follows the script name is passed on (`pnpm test-hub:check --ready <id>`).

`build.mjs` also takes `--out <folder>` and `--name <file>` (the page is `test-hub.html` unless named). `sections.test.mjs` runs the check over the real files in `pnpm check`.

`page.check.mjs` starts a browser, so it is no part of `pnpm check` and no Vitest file: run it by hand after a build, as one heavy run. It drives the built page (`--page <file>`, default the generic build) at 1100 x 720: sections and groups that fold, a step opened in place, an answer by click and by key that stays on its step without moving the page, **Next step**, a fail that blocks its chain, a skip, a reload, the approval and its refusal on a draft, the results file out and in, `record.mjs` on a scratch copy of the ledgers, History, a step written as lists and one with `was`, light and dark, 640, 400 and 360 wide without sideways scroll, and the store through a stand-in for the Artifact runtime. It drives the largest section in test as a fresh draft, so it runs on whatever state the real sections are in. After each answer it compares the page with what `logic.mjs` says. Screenshots go to `--shots <folder>` (default `page-check` beside the page).

Record before you rebuild: a pass that sits only in the store, given on another build than the page's, shows as due until `record.mjs` brought it into the ledger and the page was built again, because only the build can compare the code between the two commits.

## A section file

Start from `tools/test-hub/__fixtures__/section-valid.json`. Every field not listed here is an error.

| Field     | Required | What                                                                                                         |
| --------- | -------- | ------------------------------------------------------------------------------------------------------------ |
| `format`  | yes      | `quadrion-test-section/1`                                                                                    |
| `id`      | yes      | A lower-case slug, the file name without `.json` (`confined-spaces`)                                         |
| `prefix`  | yes      | 2 to 6 lower-case characters; every step id starts with it and a hyphen (`cs`). One prefix per section       |
| `title`   | yes      | The name on the page                                                                                         |
| `order`   | yes      | A whole number from 1; sections show in this order, and no two share one                                     |
| `state`   | yes      | `building`, `ready`, `approved` or `archived` (see States)                                                   |
| `plan`    | no       | The path of the plan the section comes from                                                                  |
| `note`    | archived | The path of the document that records the testing (`docs/...md`); an archived section has one, no other may  |
| `demos`   | no       | Per demo project a step needs, the commit that introduced it (see Demo projects)                             |
| `covers`  | no       | Source paths (globs) whose change makes a passed step due for a retest; groups and steps can narrow the list |
| `data`    | no       | One capital letter per data set, with one sentence that says what it is and how to get it                    |
| `groups`  | yes      | At least one group (an archived section may have none)                                                       |
| `retired` | yes      | The ids of removed steps; may be empty                                                                       |

A group has `id` (a slug, unique in the section), `phase`, `title`, `steps` (at least one) and optionally `covers`.

`covers` is not added up: a step uses its own list, else its group's, else the section's. Give each step or group the source paths that implement what it checks (its components, stores, packages and pipeline code), not a whole folder that other features share: a broad list makes every step due whenever anything near it changes. The page names the changed path that made a step due. Every path must match a file of the checkout (`covers-unmatched`, a warning while building, an error from `ready`), since a misspelt or moved path never makes a step due.

### Phases

A group's phase never comes before the phase of the group above it. The order is fixed:

`setup`, `import`, `confirm`, `view`, `work`, `tools`, `report`, `edge`, `own-data`

Every section starts with a `setup` group whose steps compare the build of the page with the app and check the processing tools version. `own-data` is last on purpose: generated data proves the route first, so a failure on real data is about the data.

### A step

| Field    | Required | What                                                                                                          |
| -------- | -------- | ------------------------------------------------------------------------------------------------------------- |
| `id`     | yes      | `<prefix>-<words>`, lower-case with hyphens. It never changes and is never used again                         |
| `title`  | yes      | One line                                                                                                      |
| `kind`   | yes      | `eye` (a person has to judge it), `data` (it needs his own data) or `recheck` (agents proved it; he confirms) |
| `where`  | yes      | Where in the app                                                                                              |
| `do`     | yes      | What to do: one text, or a list of short texts that the page numbers                                          |
| `expect` | yes      | What should happen: one text, or a list of short texts that the page shows as bullets                         |
| `asks`   | no       | A question for the founder; it shows on the overview until he answers                                         |
| `names`  | no       | Bold texts of this step that are no catalogue text (a demo project, a file)                                   |
| `needs`  | yes      | A list, may be empty: `{ "data": "X" }`, `{ "demo": "<name>" }` or `{ "pack": "current" }` (or a version)     |
| `after`  | yes      | A list, may be empty: the ids of the steps this one depends on; they come earlier                             |
| `covers` | no       | Source paths for this step only                                                                               |
| `proof`  | yes      | What drove the step before the hand-over (see Proof)                                                          |
| `was`    | no       | Earlier text hashes (`rev`) of this step whose meaning is the same (see Rewording a step)                     |

Removing a step: delete it and add its id to `retired`. Rewording a step keeps its id.

### Lists in do and expect

A step with more than one action or check writes `do` and `expect` as lists of short texts: `"do": ["Drop your export folder on {{nav.projects}}.", "Click {{fly.picker.import}}."]`. The page numbers the items of `do` and shows those of `expect` as bullets. Each item takes `{{key}}`, `**bold**` and `` `code` `` as a text does. A list needs at least one item, and no item is empty. `where` and `asks` stay one text.

### Rewording a step

The page knows a step by its text hash (`rev`, see the page model below). An answer given to another wording is due again ("Wording changed"), since he answered something else. When the words change and the meaning does not (a list instead of one long sentence, a clearer verb), list the hashes of the earlier wording in `was`, so his answers keep standing: `"was": ["9cb3e3ee4c13"]`. Get the hash a step has now, before you change it, with

```
node tools/test-hub/build.mjs --revs <section id>
```

which prints `<step id> <rev> <title>` for every step of the section and writes nothing. Use `was` only when the meaning is unchanged. A step that checks something else now, a changed `expect`, a new condition or a different place gets no `was`: his answer was to the old check, and it must be due again. The check warns (`was-current`) on a `was` entry that is the step's hash now. A list of the same items as a text of lines hashes the same, so turning a text into a list of its lines needs no `was`; splitting or rewording the items does.

Adding a step to an approved section: give it its proof, and set the section's `state` back to `ready` in the same commit. No verdict accounts for the new step, so the check refuses `approved` (`verdict-steps`) until the founder has answered it: on the page the section still shows its approval, the new step is open in the run, and once it has an answer **Approve section** is offered again. Recording that approval writes a verdict that accounts for every step and sets `approved` again. Never add the id to an old verdict by hand.

### Demo projects

A step that needs a demo project names it in `needs` (`{ "demo": "Demo tower" }`), and the section says once, in `demos`, which commit introduced that demo: `"demos": { "Demo tower": "a2a59e64a" }`. The page prints the build beside the demo. On a build that does not hold that commit the step waits ("Waits for a later build") and takes no answer, so a demo that is not there yet is never recorded as a failure of the step. Every demo a step needs has an entry in `demos`; a need without one is an error in every state. The check asks git whether each commit named there is in the history of the build (that git has the commit somewhere is not enough: a commit of another branch, or one that was rebased away, makes its steps wait on every build). A commit the build does not hold is an error from `ready` and a warning on a draft; so name the commit as it is on `main`, and after a rebase name the new one. Where git cannot say (a shallow clone, as on CI) the commits are skipped with one warning.

A ledger file under `results/` without a section file of the same name is an error: rename or remove both together.

### Labels

In `where`, `do`, `expect` and `asks`:

- `{{key}}` prints the catalogue's current text for that key in bold, so the page cannot show a stale label. Find keys in `packages/ui/src/i18n/en/`. A key that is not in the catalogue yet (it is on a feature branch) is tolerated in a `building` section only: the check warns and the page prints the key itself in bold as `[key]`. In every other state the check fails and the build stops.
- `{{pack}}` and `{{app}}` print the processing tools version and the app version of the build.
- `**Text**` is for a label with no single key. It must equal a catalogue text or be listed in the step's `names`.
- `` `code` `` is for a command, a key or a file name.

### Proof

Every step says what drove it, and every step is driven: each has an `e2e`, `unit` or `run` proof. An `eye` or `data` step also says in an `eye` proof why a person has to judge it; that sentence alone is no proof, since it does not show that the route works. A `run` proof names the build it ran on. At the gate and in a section that is handed over the two rules are errors; in a section that was approved before them they are warnings, to be cleared when the step is next touched.

| `type`    | Fields                | Meaning                                                                                    |
| --------- | --------------------- | ------------------------------------------------------------------------------------------ |
| `e2e`     | `spec`, `test`        | The spec file name under `apps/desktop/e2e` and the exact test title                       |
| `unit`    | `file`, `test`        | The test file path from the repository root and the exact test title                       |
| `run`     | `on`, `what`, `build` | A real run outside a test: the date (`YYYY-MM-DD`), what was run, and the commit it ran on |
| `eye`     | `why`                 | Why no test can decide it                                                                  |
| `planned` | `task`, `what`        | The task that will add the proof. Not allowed once the section leaves `building`           |

### States

- `building`: the list is a draft. The check only warns, so a draft cannot break a branch.
- `ready`: handed over. The check is strict: every step is driven by a test or a dated run on a named build, every proof names a test that exists and is not switched off, every label is in the catalogue, no `planned` proof is left.
- `approved`: strict, and the ledger holds a verdict that accounts for every current step.
- `archived`: testing that predates the hub, kept as history. See Earlier testing.

"In test" and "fixes needed" are written nowhere; the page derives them from the results.

A section that comes next and has no list yet is a stub: `building`, with its `setup` group only (the build and the processing tools step every section starts with). The overview then shows it as "Not ready", and its session writes the rest.

### Earlier testing

An `archived` section is a record, not a list to keep. The check looks at its shape and ids and nothing else (no order, proof or label rules), nothing in it is ever due for a retest, `record.mjs` refuses a run or a verdict for it, and the page shows it only under History, "Earlier testing", read-only: never among the sections in test, in "What changed" or in "Waiting for you".

- `note` points to the document its steps came from. Where the result is recorded in a later note, the build of the ledger is the commit of that note. A verdict that came with conditions has them in the notes; the ledger has no room for a sentence, on purpose.
- Steps are the note's own "How to test" list, in its order, in plain words (no `{{key}}`: the labels of that time may be gone). A step gets a result only where a note gives one for that step; the rest show as "no result of its own". Where one sentence is the only source ("tested and approved"), the verdict stands for the section and lists no step as passed: a pass per step would be invented.
- With a recorded verdict the section has a ledger: one run of granularity `section` on the day of the verdict and a `backfill` verdict, both with `"reconstructed": true`. Its `build` is the commit that records the result, with the versions of that commit, since the notes of that time name no tested commit; its time of day is not known and is written as midnight. The page says "Reconstructed from notes" and "Recorded at commit", and prints the day without a time.
- A problem the founder reported while testing, where no list of steps was kept, is an archived section without groups and without a ledger. Its title says only what the note attributes to him, and the page dates it by its note.
- Record only what a note states. A list of steps without a recorded outcome is not earlier testing. What is reconstructed all the same, and marked so: the build (the commit that records the result, not the one he tested) and the time of day. The two rounds of volumetrics on 20 Nov 2026 hold only the steps the notes name (two that failed, four that passed after the fixes); the notes also give counts for the first round, which are not in the ledger, because they cannot be mapped to step ids and the contract has no place for a count.

## The ledger

`docs/testing/results/<id>.json`, format `quadrion-test-ledger/1`, written by `record.mjs`, never by hand except in a backfill. It has no free-text field: an unknown field is an error, which is what keeps a note out of the repository.

- `runs`: `id`, `granularity` (`step`, or `section` when only the verdict was recorded), `scope` (`mine` for the steps that need his eye or his data, `all` for every step), `build`, `app`, `pack`, `startedAt`, `recordedAt`, optionally `reconstructed` (`true` for a run written from session notes), and `steps` as `{ "<step id>": { "s": "pass|fail|skip", "t": "<time>", "rev": "<text hash>" } }`.
- `verdicts`: `outcome` (`approved`), `on`, `via` (`page`, `chat` or `backfill`), `run` (or `null` for a verdict in chat), `reconstructed` (`true` on a `backfill` verdict and on its run, and on no other), `build`, `app`, `pack`, and three lists of step ids: `passed`, `skipped`, `notRun`. A verdict accounts for a step when the id is in one of the three, and in one only.
- `fixes`: `step`, `openedOn`, `build`, `run`, `fixedIn` (the fixing commit, or `null`), `closedOn` and `closedBy` (the date and the run of the later pass, or `null`). One open item per step.

A run belongs to one build: the page starts a new run when it was built from another commit. The answer that counts for a step is the latest one across the ledger and the runs; a verdict counts from the start of its run, or of its day when it names none. A new verdict keeps what an earlier one passed or skipped, for every step without a later answer of its own: a verdict recorded per section holds no answers, and its steps must not turn into "never run" when he approves again. When the founder approves, the page copies the answers of earlier runs that still stand into the approving run, each with its own time (a skip known only from the ledger gets the reason "Skipped in run <id>"), so that run accounts for every step he answered. Under scope `mine` the recheck steps he did not answer are not in the run; `record.mjs` lists them as passed, on their proof.

A fix item is closed only by a pass on another build that can hold the fix; `record.mjs` asks git. A pass on the very build the step failed on never closes it, and neither does one on an older build. It closes when the passing build holds the failing one and at least a commit more. When the failing commit is in no line of the passing build (the step failed on the build of a feature branch, and the branch was rebased before it landed), it closes too, unless the item names its fix (`fixedIn`) and the passing build does not hold that commit. Until then the pass is kept as an answer, the item stays open, and the step stays in Retest ("failed").

A run id is `<section id>-<UTC start time>`, for example `telecom-20261128T090000`. Times are UTC (`2026-11-29T10:15:00Z`), commits are 7 to 40 hex digits, versions are `0.36.0`.

A verdict waits for the fix items. The page offers no approval while one is open, and `record.mjs --approve` refuses the same way: a step that failed and has passed only on the build it failed on stands in the way until it passes on a later build, or is named in `--not-run`.

A commit that fixes a failed step names it in its body: `Test-step: cs-import-one`. The fixer never closes the item; the founder's pass on a later build does.

## The store, the results file and the page model

These are for the modules of `tools/test-hub`, not for section writers.

- **Store** (the published page's `db`): `runs/<run id>` holds `{ section, build, app, pack, startedAt, scope, verdict, approvedAt }`; `runs/<run id>/steps/<step id>` holds `{ s, c, a, t, rev, assets }`. `c` is the note (required for a fail, a reason required for a skip), `a` the answer to the step's `asks`. Both are private. An approval in the store is final: before it writes, the page reads the run documents, never writes an open run over an approved one, and puts an answer given after that approval into a new run (a window left open, a second device). It reads the store again when its window comes back to the front. A stored document that does not hold the contract is left out, counted in a notice, and never costs the copy this browser holds.
- **Listing**: what a session saves from the store, `{ "format": "artifact-db-export", "collections": { "<collection>": [{ "id", "data" }] } }`.
- **Results file** (`quadrion-test-hub-results/1`): what **Save results file** writes and what a listing becomes: `savedAt`, `source` (`page` or `store`), and `runs`, each a run document with its `id` and its `steps`.
- **Page model** (`quadrion-test-page/1`): what the build embeds: `builtAt`, `private`, `facts` (commit, branch, versions, the commits not on the pushed `main`, the last pushed commit; `buildStanding` in `logic.mjs` turns them into what the overview says the build is: a branch by its name, "On local main, not pushed" only for `main` ahead of the pushed `main`, "On origin main" when they are the same commit), `sections` (every label printed, each step with its number `n` and its text hash `rev`, needs as `{ type, value, text }` and for a demo with a known build `since` and `missing`, the ledger, the retest list, the `note` of an archived one) and `flaky`.
- **The page file**: one self-contained document. The build writes the model, the two modules `schema.mjs` and `logic.mjs` and the app's fonts (as data) into `page.html` at its three marks, and makes every inlined text safe inside a script element. The page loads nothing from another computer and uses three capabilities of the Artifact runtime, each optional: `db` (the answers), `assets` (screenshots) and `downloads` (the results file).

The text hash `rev` is 12 hex digits: the start of the SHA-256 of the printed `title`, `where`, `do`, `expect` and `asks` joined by line breaks, a list of `do` or `expect` with its items on their own lines. It changes when the step reads differently and not when it moves. An answer to a hash the step lists in `was` counts as an answer to the current wording on the page, in the retest list and in the ledger's view of what is due. `record.mjs` copies each answer's hash as it was given and compares none.

## Private folder

`--private <folder>`, else the environment variable `QUADRION_TEST_HUB_PRIVATE`. It lies outside the repository and holds `config.json` (what each data letter means on this PC, as `{ "data": { "<section id>": { "<letter>": "<text>" } } }`), `runs/<run id>.json` (the notes) and `dist/` (the private build). Without it the page builds with the generic words of the section files and goes to `tools/test-hub/dist/`, which git ignores.
