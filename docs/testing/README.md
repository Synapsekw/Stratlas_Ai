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
  validate.mjs              the command below
  __fixtures__/             one valid file per shape, and one broken section
```

Nothing under `docs/testing/` names a client, a site, a tester or a person. Notes and screenshots of a run stay in the private folder outside the repository.

## Validate while you write

```
node tools/test-hub/validate.mjs docs/testing/sections/<id>.json
node tools/test-hub/validate.mjs
```

The first checks one file by its `format`. The second checks every file under `docs/testing/` and the sections against each other. Each issue is printed as `path: what is wrong [code]`, and the command exits 1 when there is one. This is shape and ids only. Order, proofs against real tests, labels against the catalogue and the state rules belong to `check.mjs`.

## A section file

Start from `tools/test-hub/__fixtures__/section-valid.json`. Every field not listed here is an error.

| Field     | Required | What                                                                                                         |
| --------- | -------- | ------------------------------------------------------------------------------------------------------------ |
| `format`  | yes      | `quadrion-test-section/1`                                                                                    |
| `id`      | yes      | A lower-case slug, the file name without `.json` (`confined-spaces`)                                         |
| `prefix`  | yes      | 2 to 6 lower-case characters; every step id starts with it and a hyphen (`cs`). One prefix per section       |
| `title`   | yes      | The name on the page                                                                                         |
| `order`   | yes      | A whole number from 1; sections show in this order, and no two share one                                     |
| `state`   | yes      | `building`, `ready` or `approved` (see States)                                                               |
| `plan`    | no       | The path of the plan the section comes from                                                                  |
| `covers`  | no       | Source paths (globs) whose change makes a passed step due for a retest; groups and steps can narrow the list |
| `data`    | no       | One capital letter per data set, with one sentence that says what it is and how to get it                    |
| `groups`  | yes      | At least one group                                                                                           |
| `retired` | yes      | The ids of removed steps; may be empty                                                                       |

A group has `id` (a slug, unique in the section), `phase`, `title`, `steps` (at least one) and optionally `covers`.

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
| `do`     | yes      | What to do                                                                                                    |
| `expect` | yes      | What should happen                                                                                            |
| `asks`   | no       | A question for the founder; it shows on the overview until he answers                                         |
| `names`  | no       | Bold texts of this step that are no catalogue text (a demo project, a file)                                   |
| `needs`  | yes      | A list, may be empty: `{ "data": "X" }`, `{ "demo": "<name>" }` or `{ "pack": "current" }` (or a version)     |
| `after`  | yes      | A list, may be empty: the ids of the steps this one depends on; they come earlier                             |
| `covers` | no       | Source paths for this step only                                                                               |
| `proof`  | yes      | What drove the step before the hand-over (see Proof)                                                          |

Removing a step: delete it and add its id to `retired`. Rewording a step keeps its id.

### Labels

In `where`, `do`, `expect` and `asks`:

- `{{key}}` prints the catalogue's current text for that key in bold, so the page cannot show a stale label. Find keys in `packages/ui/src/i18n/en/`.
- `{{pack}}` and `{{app}}` print the processing tools version and the app version of the build.
- `**Text**` is for a label with no single key. It must equal a catalogue text or be listed in the step's `names`.
- `` `code` `` is for a command, a key or a file name.

### Proof

Every step says what drove it. A `recheck` step has an `e2e`, `unit` or `run` proof; an `eye` or `data` step says why in an `eye` proof.

| `type`    | Fields         | Meaning                                                                          |
| --------- | -------------- | -------------------------------------------------------------------------------- |
| `e2e`     | `spec`, `test` | The spec file name under `apps/desktop/e2e` and the exact test title             |
| `unit`    | `file`, `test` | The test file path from the repository root and the exact test title             |
| `run`     | `on`, `what`   | A real run outside a test: the date (`YYYY-MM-DD`) and what was run              |
| `eye`     | `why`          | Why no test can decide it                                                        |
| `planned` | `task`, `what` | The task that will add the proof. Not allowed once the section leaves `building` |

### States

- `building`: the list is a draft. The check only warns, so a draft cannot break a branch.
- `ready`: handed over. The check is strict: every proof names a test that exists, every label is in the catalogue, no `planned` proof is left.
- `approved`: strict, and the ledger holds a verdict that accounts for every current step.

"In test" and "fixes needed" are written nowhere; the page derives them from the results.

## The ledger

`docs/testing/results/<id>.json`, format `quadrion-test-ledger/1`, written by `record.mjs`, never by hand except in a backfill. It has no free-text field: an unknown field is an error, which is what keeps a note out of the repository.

- `runs`: `id`, `granularity` (`step`, or `section` when only the verdict was recorded), `scope` (`mine` for the steps that need his eye or his data, `all` for every step), `build`, `app`, `pack`, `startedAt`, `recordedAt`, and `steps` as `{ "<step id>": { "s": "pass|fail|skip", "t": "<time>", "rev": "<text hash>" } }`.
- `verdicts`: `outcome` (`approved`), `on`, `via` (`page`, `chat` or `backfill`), `run` (or `null` for a verdict in chat), `build`, `app`, `pack`, and three lists of step ids: `passed`, `skipped`, `notRun`. A verdict accounts for a step when the id is in one of the three, and in one only.
- `fixes`: `step`, `openedOn`, `build`, `run`, `fixedIn` (the fixing commit, or `null`), `closedOn` and `closedBy` (the date and the run of the later pass, or `null`). One open item per step.

A run id is `<section id>-<UTC start time>`, for example `telecom-20261128T090000`. Times are UTC (`2026-11-29T10:15:00Z`), commits are 7 to 40 hex digits, versions are `0.36.0`.

A commit that fixes a failed step names it in its body: `Test-step: cs-import-one`. The fixer never closes the item; the founder's pass on a later build does.

## The store, the results file and the page model

These are for the modules of `tools/test-hub`, not for section writers.

- **Store** (the published page's `db`): `runs/<run id>` holds `{ section, build, app, pack, startedAt, scope, verdict, approvedAt }`; `runs/<run id>/steps/<step id>` holds `{ s, c, a, t, rev, assets }`. `c` is the note (required for a fail, a reason required for a skip), `a` the answer to the step's `asks`. Both are private.
- **Listing**: what a session saves from the store, `{ "format": "artifact-db-export", "collections": { "<collection>": [{ "id", "data" }] } }`.
- **Results file** (`quadrion-test-hub-results/1`): what **Save results file** writes and what a listing becomes: `savedAt`, `source` (`page` or `store`), and `runs`, each a run document with its `id` and its `steps`.
- **Page model** (`quadrion-test-page/1`): what the build embeds: `builtAt`, `private`, `facts` (commit, branch, versions, the commits not pushed, the last pushed commit), `sections` (every label printed, each step with its number `n` and its text hash `rev`, needs as `{ type, value, text }`, the ledger, the retest list) and `flaky`.

The text hash `rev` is 12 hex digits: the start of the SHA-256 of the printed `title`, `where`, `do`, `expect` and `asks` joined by line breaks. It changes when the step reads differently and not when it moves.

## Private folder

`--private <folder>`, else the environment variable `QUADRION_TEST_HUB_PRIVATE`. It lies outside the repository and holds `config.json` (what each data letter means on this PC), `runs/<run id>.json` (the notes) and `dist/` (the private build). Without it the page builds with the generic words of the section files and goes to `tools/test-hub/dist/`, which git ignores.
