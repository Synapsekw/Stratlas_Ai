# Test hub: design

Date: 29 Nov 2026. Status: decided on 29 Nov 2026 (section 11); built: tasks H0 to H9 (the plan, sections 8 and 9), and the findings of the independent review are fixed (the plan, section 10; D31 to D41). The page is published as a private Artifact; its link is in the private folder, never in this repository. The implementation plan is `2026-11-29-test-hub.md`. A static mock-up of the page exists outside the repository (the session that wrote this hands its path to the founder).

## Intent

The founder asked (29 Nov 2026) for one interactive test page through which he can go through every function in proper order, kept as a semi-permanent document: every section and every later batch that needs his testing goes through it, with a dashboard on top.

Success means four past slips cannot happen again:

1. Steps out of working order.
2. Steps handed to him that nobody had driven first.
3. Results recorded loosely (the session note of 28 Nov lists three telecom steps as "not recorded as run").
4. The wrong processing tools version installed during a test.

## 1. What exists today, and why it went stale

| Piece                          | What it is                                                                                                                                                                                                                                                                                                       | State on 29 Nov 2026                                                                                                                                                                                                                                                    |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/TESTING.md`              | One prose document, 1336 lines, 22 stages by milestone, checkbox lines.                                                                                                                                                                                                                                          | Still edited with every release, but it is a backlog of everything ever built. Its install line names installer 0.32.0 while the tools are at 0.36.0. The two finalized sections have only a short copy here; their real lists are in the plans.                        |
| `tools/review-board`           | A local server (`pnpm review`) that shows `TESTING.md` and the 1.0 checklist with marks, comments and pasted screenshots; answers in git-ignored `.review-board/`.                                                                                                                                               | Works, unused. The only answers in the main checkout are from 7 Oct 2026 and no summary was ever submitted. Superseded three days later by the test board.                                                                                                              |
| `tools/test-board`             | Builds `TESTING.md` into one self-contained page: a guided run (Works, Does not work, Skip, comment, keys 1 to 3), an overview with one column per tester, a results file. Published as a private claude.ai Artifact with the `db` store; a file copy for testers. Private names come from a folder outside git. | The code is sound and tested. The private build was last made on 12 Oct 2026. On 25 Oct the tester side moved to the website portal (`--json` content export, `export-artifact.mjs` to carry the Artifact's answers over), so the Artifact board has had no role since. |
| Section test lists             | Section 5 of each finalize plan: numbered steps with a "Checked by" line (the e2e spec and test, a real run, "By eye"). Volumetrics has 36 steps, telecom 23, confined spaces 23 (on its branch).                                                                                                                | This is what the founder actually tests from. It works because the steps are ordered and carry proof. It is prose in a plan, so nothing checks that a cited test still exists, the result comes back in chat, and the verdict is one sentence in a session note.        |
| "How to test" in session notes | A short numbered walkthrough per branch.                                                                                                                                                                                                                                                                         | Good as a summary. Several notes per section pile up until a finalize plan replaces them with one list.                                                                                                                                                                 |
| Known occasional e2e failures  | A table in section 6 of the handover file.                                                                                                                                                                                                                                                                       | The handover file is git-ignored and lives only in the main checkout; the newest row was added on 28 Nov. Sessions in a worktree cannot read it from their tree.                                                                                                        |

Why the two boards went stale, in order of weight:

1. **The source was the wrong shape.** Both boards parse prose and give each line an id that is a hash of its text. A reworded line is a new line, so every fix round orphaned answers. There is no room for order rules, dependencies, proof or what a step needs.
2. **The build was a manual step nobody owned.** The page had to be rebuilt with the private folder and republished by hand. After 12 Oct nobody did, while `TESTING.md` changed with every release.
3. **Testing moved to sections.** Since the feature freeze of 18 Nov the founder tests one section at a time from a plan's list. Neither board knows what a section is, which build it applies to or whether it is approved.
4. **Nothing came back to the repository.** Answers stayed in a store or a browser. The record of a test is whatever a session wrote in its note.

What worked and is kept: the guided run with three answers and keys, a required comment on a fail, the run track that shows every step in its result colour, the private folder merged in with `--private`, a self-contained page that also opens from disk, and the Artifact's store surviving a republish.

## 2. The design in short

- **Steps are data in the repository**, one JSON file per section under `docs/testing/sections/`. A feature branch changes its steps in the same branch as the code.
- **A check, part of `pnpm check`**, fails when a step has no proof, cites a test that no longer exists, quotes a label the app no longer has, or breaks the order rules.
- **One page**, built from those files: an overview first, then a guided run per section, a retest view and a history. Published as a private claude.ai Artifact; the same file opens from disk as a fallback.
- **Results live in the Artifact's store**, where any Claude session reads them directly. A small script turns them into a public ledger in the repository (step ids, results, build), private notes outside it, and fix items.
- **A section is approved by a recorded verdict** on a named build, and the steps that were never run are listed with it instead of being forgotten.

## 3. The data

### Where and in what format

```
docs/testing/
  README.md                     how to write a section (for sessions)
  sections/<id>.json            the steps, in working order
  results/<id>.json             the public ledger: runs, verdicts, fix items (no free text)
  known-flaky.json              occasional e2e failures, moved out of the handover file
```

JSON, not YAML or Markdown. The repository has no YAML parser as a direct dependency and adding one changes the lockfile every branch shares. Markdown is what failed: a parser of prose guesses. JSON needs no parser, `prettier` already formats it, and sessions (who write these files) handle its quoting without trouble. The founder never reads the files; he reads the page.

### A section file

Shortened, real content from the confined-space list (the label keys are in the catalogue today):

```json
{
  "format": "quadrion-test-section/1",
  "id": "confined-spaces",
  "prefix": "cs",
  "title": "Confined spaces",
  "order": 3,
  "state": "building",
  "plan": "docs/plans/2026-11-28-confined-space-finalize.md",
  "covers": ["apps/desktop/src/renderer/flyability/**", "apps/desktop/src/renderer/spaces/**"],
  "data": {
    "X": "A generated export folder of two rooms, written by `pnpm demo:chamber --export <folder>`.",
    "R": "Your own export. Pick its top folder."
  },
  "groups": [
    {
      "id": "setup",
      "phase": "setup",
      "title": "Before anything else",
      "steps": [
        {
          "id": "cs-setup-pack",
          "title": "The processing tools are the current ones",
          "kind": "eye",
          "where": "**Settings** > {{settings.page.tools}}",
          "do": "Open the page. If the version is lower than {{pack}}, click {{tools.choose}} and pick the pack archive of this build. Do this in the development app and in the installed one.",
          "expect": "The version reads {{pack}} in both.",
          "needs": [{ "pack": "current" }],
          "after": [],
          "proof": [
            {
              "type": "unit",
              "file": "apps/desktop/src/main/jobsStart.test.ts",
              "test": "refuses flyability.import on a pack below 0.31.0"
            },
            { "type": "eye", "why": "Only the founder sees his own two apps." }
          ]
        }
      ]
    },
    {
      "id": "import",
      "phase": "import",
      "title": "Import",
      "steps": [
        {
          "id": "cs-import-one",
          "title": "Import one export",
          "kind": "recheck",
          "where": "Layers header, right-click",
          "do": "Choose {{fly.addData}}, pick one room of X, then {{fly.picker.import}}.",
          "expect": "The picker says {{fly.picker.scanning}} first, then lists per space what will arrive. No space crumb, because there is one space.",
          "needs": [{ "data": "X" }, { "pack": "current" }],
          "after": ["cs-setup-pack"],
          "proof": [
            {
              "type": "e2e",
              "spec": "flyability-import.spec.ts",
              "test": "imports a synthetic export as a space with clouds, paths and findings"
            },
            { "type": "planned", "task": "T5", "what": "the reading state and the picker's list" }
          ]
        },
        {
          "id": "cs-import-again",
          "title": "Import again",
          "kind": "recheck",
          "where": "Layers header, right-click",
          "do": "Import the same room again.",
          "expect": "The picker marks it {{fly.picker.imported}}. Nothing is doubled, and a finding moved by hand stays moved.",
          "needs": [{ "data": "X" }],
          "after": ["cs-import-one"],
          "proof": [
            {
              "type": "e2e",
              "spec": "flyability-import.spec.ts",
              "test": "moving a finding point survives a re-import"
            }
          ]
        }
      ]
    },
    {
      "id": "own-data",
      "phase": "own-data",
      "title": "On real data (once)",
      "steps": [
        {
          "id": "cs-real-import",
          "title": "Your own export imports, and everything is there",
          "kind": "data",
          "where": "**Projects** screen",
          "do": "Drop the top folder of R on the screen, tick every inspection, then {{fly.picker.import}}.",
          "expect": "The numbers in the summary match what the vendor's own tool shows for the same inspection.",
          "asks": "Which number differs, if one does?",
          "needs": [{ "data": "R" }, { "pack": "current" }],
          "after": ["cs-setup-pack"],
          "proof": [
            {
              "type": "run",
              "on": "2026-11-29",
              "what": "The import job on R outside the app; counts in section 8 of the plan."
            },
            { "type": "eye", "why": "The comparison with the vendor's tool." }
          ]
        }
      ]
    }
  ],
  "retired": []
}
```

Field rules:

- **`id`** of a step never changes and is never reused. A removed step's id moves to `retired`. Ids are short slugs that start with the section's `prefix` (`cs` gives `cs-import-one`); they are what a fix item, a commit and the ledger name.
- **`kind`** says why the founder is asked: `eye` (a person has to judge it), `data` (it needs his own data) or `recheck` (agents proved it; he confirms).
- **`where`, `do`, `expect`** are the step. A label is written as `{{key}}` and the build prints the catalogue's current text for it, so the page cannot show a stale label and a removed key fails the check. `{{pack}}` and `{{app}}` print the versions of the build. Bold text (`**Settings**`) is for labels with no single key; it must equal a catalogue text, or be listed in the step's `names` (a demo project, a file).
- **`needs`** lists a demo project, a data letter from `data`, or a pack. `"pack": "current"` is the version of this build, printed in the step.
- **`after`** lists the steps this one depends on.
- **`asks`** is a question for the founder; it shows on the overview until answered.
- **`proof`** says what drove the step before the hand-over: `e2e` (spec and test title), `unit` (file and test title), `run` (a real run: date and what), `eye` (why no test can), or `planned` (the task that will add it).
- **`covers`** (section, group or step) lists the source paths whose change makes a passed step due for a retest.

### Order is a rule, not a habit

Groups carry a `phase`, and phases have a fixed order: `setup`, `import`, `confirm`, `view`, `work`, `tools`, `report`, `edge`, `own-data`. The check fails when:

- a group's phase comes before the phase of the group above it;
- a section does not start with a `setup` group whose steps check the build and the processing tools version;
- a step's `after` names a step that comes later, a retired step or a step of a section that is not `approved`;
- a step needs a data letter or demo that no earlier step or the section's `data` introduces.

`own-data` is last on purpose: the generated data proves the route first, so a failure on his data is about the data.

On the page a failed step greys every step that depends on it, with the reason ("Waits for step 4, which failed"). A skipped step does not block.

## 4. The check

`tools/test-hub/check.mjs`, with `tools/test-hub/sections.test.mjs` running it over the real files. The `tools` Vitest project already picks up `**/*.test.mjs`, so it is part of `pnpm check` without touching `package.json`.

| Rule                                                                                                  | `building` | `ready`, `approved` |
| ----------------------------------------------------------------------------------------------------- | ---------- | ------------------- |
| Shape, unique ids, no reused retired id, order rules                                                  | error      | error               |
| An `e2e` or `unit` proof names a file that exists and a test title found in it                        | warning    | error               |
| A `{{key}}` is in the catalogue; bold text equals a catalogue text or is in `names`                   | warning    | error               |
| Every step has a proof; a `recheck` step has an `e2e`, `unit` or `run` proof; no `planned` proof left | warning    | error               |
| An `eye` or `data` step says why in an `eye` proof                                                    | warning    | error               |
| A section marked `approved` has a verdict in its ledger that accounts for every current step          | n/a        | error               |

The catalogue is read by importing each file of `packages/ui/src/i18n/en/` (plain objects without imports; Node 24 loads them as they are, as `check-public-text.mjs` already does with a TypeScript file).

`state` in the file has three values the sessions set while a section is tested: `building` (the list is a draft, warnings only), `ready` (handed over, strict) and `approved` (strict, and backed by the ledger). "In test" and "fixes needed" are not written anywhere; the page derives them from the results. A fourth value, `archived`, marks testing that predates the hub (section 9, D18): the check looks at its shape only, nothing in it is due for a retest, and the page lists it under History as "Earlier testing", read-only.

The hand-over gate is `node tools/test-hub/check.mjs --ready <id>`: it runs the strict rules on a section still marked `building`, so a session sees what is missing before it flips the state. `finish-task.mjs` already runs the checks; the flip to `ready` is one line in the same branch as the code.

This is what ends "steps that were never driven": a step cannot reach the founder without naming the test or the run that drove it, and the named test must exist on the commit he tests.

## 5. The page

One self-contained HTML file: one page, one column, no tabs (founder, 4 Dec 2026, D42). The four views of the first version (Overview, Run, Retest, History) moved the step he had just answered off the screen, and he found that weird.

```
▾ Confined spaces           34 / 81 done
  ▾ 1. Before anything else    3 / 3 ✓
  ▾ 2. Import an export        2 / 6
     ✓ Pick a whole mission folder
     ▾ Your real export imports
       Go to  Projects
       Do     1. Drop your export folder on Projects
              2. Tick every inspection and the videos
              3. Click Import
       Check  • one row per inspection
              • videos prepare afterwards
       [✓ Works] [✗ Fails] [Skip]     Next step ↓
     ○ The counts match the export
  ▸ 3. Look around            0 / 9
▸ Volumetrics               approved
```

- **The bar** names the build under test and the processing tools version (the setup step compares them with the app), whether the answers are stored, **Save results file** and the theme. "About this build" folds open below it: the commit and its branch, the app version, where the build stands against the pushed `main` (D29: "On local main, not pushed" with the number of commits only for `main` ahead of the pushed `main`, "On origin main" when they are the same commit, and a feature branch by its name), the last pushed commit, when the page was made. "Waiting for you" folds there too: failed steps with the note, open `asks`, steps of approved sections never run; each opens its step or its section.
- **A section** is a header that folds: its name, its state (not ready, ready to test, in test, fixes needed, approved), its progress (`done / required`, or "approved"), how many steps wait for a later build, and the run track (one cell per step in working order). Opened, it shows the approval banner (**Approve section** once every step of his has an answer and none fails), "What changed: N steps to look at again" as a fold (each due step with its reason: failed last time, a fix arrived, its wording changed, the code under its `covers` changed since his pass, never run), its phase groups, and at the foot the quiet choice "Your steps / All steps" (founder decision F3: by default the `recheck` steps are marked as checked by tests).
- **A phase group** folds too, numbered, with its own count (`done / required`, a tick when every step works or was skipped). By default the groups up to the one with the next open step are open.
- **A step** is a row with its mark: ✓ works, ✗ fails, – skipped, ○ open (a dashed ring waits for a failed step or a later build). Clicking the row opens the step in place; one step is open at a time. Its body, in this order: **Go to** (`where`), **Do** (`do`, numbered when it is a list), **Check** (`expect`, bullets when it is a list), the question (`asks`), **You need** (data, demo project, processing tools in plain words), then **Works / Fails / Skip** (keys 1, 2, 3). A fail needs a note and a skip a reason; "Add a note" opens the note otherwise; a pasted or dropped screenshot attaches in the Artifact. The step id, why he is asked and what drove it before he got it sit in a closed "Details" fold.
- **Answering never moves him.** The answer is stored as before, the step stays open with "Your answer: Works" and the pressed button, its row mark and the counts change, and the page keeps the open step where it was on the screen. Pressing another answer changes it, the same one takes it back. **Next step ↓** (key N) opens the next step of his that wants an answer and scrolls it smoothly into view; J and K open the next and the previous step. What is folded and which step is open are kept in the browser, so a reload reopens where he was.
- **The foot** folds History and the known occasional test failures (from `known-flaky.json`) and lists the keys.

**History.** One line per run: date, section, build, tools version, counts, outcome. Below it, "Earlier testing": one closed row per archived section with its day, its outcome and the note that records it; opened, it shows the steps the note listed and what was recorded for each. Nothing there takes an answer.

**Look.** The app's own tokens from `packages/ui/src/tokens.css` (neutrals at hue 250, the mint accent, IBM Plex), dark and light, dense, readable at 1100 x 720 and narrower beside the app. The build writes the font files into the page as data, so the page asks no other computer for anything.

## 6. How results come back

```
founder answers on the page
        |  (db store of the Artifact, written per answer)
        v
runs/<run id>                 { section, build, app, pack, startedAt, scope, verdict, approvedAt }
runs/<run id>/steps/<step id> { s: pass|fail|skip, c: note, a: answer, t: time, rev: step text hash, assets: [ids] }
        |  a Claude session lists these with ArtifactData and saves the listing
        v
node tools/test-hub/record.mjs <listing.json> --private <folder>
        |- docs/testing/results/<section>.json   public ledger: step id, result, time, build, verdict
        |- <private folder>/runs/<run id>.json   the notes and screenshot ids, outside the repository
        '- prints one fix item per failed step
```

- **No retyping.** The coordinating session reads the store with `ArtifactData`; the founder says "done" or nothing at all. If the store cannot be reached (opened from disk, or the capability is refused), the page keeps answers in the browser and offers **Save results file**; `record.mjs` reads that file too.
- **A fix item** is the step id, its title, the founder's note, the proof it cites and the build it failed on. In the ledger it is `{ step, openedOn, build, fixedIn }` without the note. The session that fixes it names the step id in its commit body (`Test-step: cs-import-one`); when that commit is on the build, the step shows in Retest as "a fix landed", and a pass on a build that can hold the fix closes the item (D34). A fix is not closed by the fixer.
- **Approved** is a verdict on a run: the section, the date, the build commit, the app and tools versions, and the ids of steps that were skipped or never run. `record.mjs` writes it to the ledger and the section file's `state` goes to `approved` in the same commit. A verdict given in chat is recorded the same way (`record.mjs --approve <id> --build <sha> --not-run <ids>`), so the old habit still ends in the ledger. `/wrapup` reads the not-run list from the ledger instead of writing it from memory.
- **The ledger commit** is made on a docs branch by the session that records the results (the coordinator), and that branch lands through the queue like any other: it takes a slot. The order is fixed (D36): record, land, then rebuild and republish, because the page is built from the local `main` and must hold the ledger it shows.
- **Notes stay private.** The founder's notes can name a site, so they never enter the repository. The session that turns a note into a fix writes the commit and the session note in its own public words.

What the Artifact gives, checked against the runtime contract this session was served (0.2.99) and the old board's code:

| Need                               | Capability  | Limits that matter                                                                                                                        |
| ---------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Answers kept across republishes    | `db`        | Documents under access rules, live updates; Claude reads and writes them with `ArtifactData`. Signed-in viewers only.                     |
| Screenshots and files on a step    | `assets`    | Editors and the owner only; 20 MiB per file.                                                                                              |
| A results file out of the page     | `downloads` | The viewer confirms each save; never guaranteed.                                                                                          |
| The build's commit, the batch, git | none        | A published page cannot see the PC. These facts are written into the page at build time, so the page says which commit it was built from. |
| Staying current                    | none        | Someone with the Artifact tool has to republish. A script cannot.                                                                         |

## 7. Privacy

- The repository holds section files, the ledger and the tool. None of them names a client, a site, a tester or a person. `check-public-text.mjs` runs over `docs/testing/` in the hub's own test.
- The private folder (outside the repository, next to the test board's) holds `config.json` with what each data letter means on the founder's PC (which project, which folder) and the saved runs with his notes. The build merges it in with `--private`, exactly as the test board does (`--private`, then `QUADRION_TEST_HUB_PRIVATE`).
- Without the private folder the page builds with the generic words of the section file. That build is safe to show anyone.
- The Artifact stays private to the founder's account and is never shared by public link. Testers keep using the portal.
- Built pages go to the private folder's `dist`, or to `tools/test-hub/dist` (git-ignored) for the generic build.

## 8. Where it lives

**A fresh tool, `tools/test-hub`, not an extension of `tools/test-board`.** The test board's model is prose lines, hash ids, several testers and verticals placed by rules; its page is 2500 lines built around a tester matrix. The hub's model is structured steps with order, proof, dependencies, runs and verdicts for one person. Sharing a model would bend both. The hub copies the test board's proven parts (the private folder merge, the script-safe JSON embed, the write queue for the store, the results file) and leaves the test board as it is, since it still makes the portal's content file. `tools/review-board` is left alone too; it can be removed once the hub has carried one section.

**The Artifact first, the same file from disk as fallback.**

|                          | Private claude.ai Artifact                                     | Local page (`node tools/test-hub/serve.mjs`)       |
| ------------------------ | -------------------------------------------------------------- | -------------------------------------------------- |
| The founder's preference | He chose it on 10 Oct and asked for "this HTML artifact" again | He used the local review board for one day         |
| Results to the sessions  | Any session reads the store; nothing to send                   | A file on his PC; only sessions on that PC read it |
| Always current           | No: needs a republish after local `main` moves                 | Yes: reads the files on every request              |
| Build facts              | Frozen at build time                                           | Live                                               |
| Screenshots              | `assets`, 20 MiB each                                          | Files on disk, no limit                            |
| Open anywhere            | Yes: second monitor, laptop, phone                             | That PC only                                       |
| Works offline            | No                                                             | Yes                                                |

The one real weakness of the Artifact is the republish, which is what killed the test board. The answer is to give the step an owner and a guard:

- The merge coordinator rebuilds and republishes after every landing and before it tells the founder a section is ready (a line in `/coordinate`).
- The page prints the commit it was built from in its top bar, and the first step of every section has him compare that with the app's **About** line. A stale page is caught at step 1, not at step 14.
- `node tools/test-hub/build.mjs --check` exits 1 when the published build is older than the section files or the commit, for the coordinator and the SessionStart hook to call.

A local server is not built now. If the republish proves a nuisance in practice, `serve.mjs` is a small addition on the same model and page.

## 9. Backfill and the next sections

- **Volumetrics (36 steps) and telecom (23 steps)** become section files from section 5 of their finalize plans, with `state: "approved"`. Each "Checked by" line becomes proofs; a cited test that no longer exists under that title is found by the check during the backfill and corrected or replaced by a `run` proof with its date. The ledger gets one backfilled run each: approved 28 Nov 2026 on the pushed commit with tools 0.36.0, granularity "section" (the verdict is recorded, single steps are not), and the steps that were not run carried as not run: for telecom the three the notes list and the setup step that compares the commit with the page, for volumetrics the real-data volume check, the read of ADR 0013 and the same setup step (there was no page on 28 Nov 2026, so nobody can have compared its commit). They then show on the overview and in Retest until he runs or waives them. Both ledgers are marked as reconstructed from notes (D33).
- **Confined spaces** is the first section written natively. The hub ships a draft from section 5 of its plan with `state: "building"`, so the check only warns and cannot break that branch or `main`. The confined-space session owns the file from then on: its documents task rewrites the steps against the app as built, its proof task fills the proofs and flips the state to `ready`.
- **Vertical asset inspection** is on the overview as "Not ready" (D26): a stub section with its setup group only. It will need: its audit and finalize plan to write the section file instead of a section 5 in prose; a generated demo asset so that most steps run without client data; `own-data` steps for a real asset, named only in the private folder; screenshots on steps, since much of it is judged by eye; and its setup group to name the tools version its build needs.
- **Earlier testing** is shown as history (the founder asked for it on 29 Nov 2026). The session notes of October and November 2026 and `docs/TESTING.md` were swept for founder results that are actually recorded. Each tested area became an `archived` section that points to the note its steps came from: three with a recorded verdict (milestone 7, the layout spike of the UI revision, approved with conditions, and the notice in a Split), and seventeen problems he reported while testing, each with its note as the whole record and a title that says only what the note attributes to him. No result is recorded that a note does not state: where one sentence approves an area, the verdict stands for the section and no step is listed as passed, and a list of steps without a recorded outcome was left out. What is reconstructed, and marked so in the ledger and on the page (D33): the build, which is the commit that records the result and not a commit he is known to have tested, and the time of day, which no note gives.
- **Older stages of `docs/TESTING.md`** are not migrated (founder decision F4). Under the freeze they are not being tested, and moving 1300 lines of prose would bring the staleness along. A stage moves into the hub when its section comes into focus.

## 10. Beyond tests on the overview

Shown, because each is cheap and true at build time:

- the build under test (commit, app version, tools version, when built);
- the batch on local `main` (branches landed since the last push, from `git log origin/main..main`);
- known occasional e2e failures, from `docs/testing/known-flaky.json` (the coordinator adds a row when it reruns a job; the table moves out of the git-ignored handover file);
- what is owed by the founder: the not-run steps and open questions, which today sit in a long "Owed" sentence of the north star.

Left out:

- live CI status (the page cannot fetch it, and a frozen copy misleads);
- milestones and the roadmap (`docs/NORTH-STAR.md` and `/goal` own them);
- tester results (the portal owns them);
- what sessions are doing right now, test coverage figures, performance numbers.

## 11. Decisions

### Taken in this design

| #   | Decision                                                                                       | Why                                                                         |
| --- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| D1  | JSON section files under `docs/testing/sections/`                                              | No new dependency, no guessing parser, formatted by `prettier`              |
| D2  | Explicit step ids that never change; removed ids are retired                                   | Hash ids lost answers on every rewording                                    |
| D3  | Labels by catalogue key, printed at build time                                                 | Stronger than checking quoted text: the page always shows the app's wording |
| D4  | Nine fixed phases; dependencies only point backwards                                           | Order becomes checkable                                                     |
| D5  | Warnings while `building`, errors from `ready`                                                 | A draft list can exist during the build without breaking any branch         |
| D6  | A fresh `tools/test-hub`; the test board and the review board stay untouched                   | Different model; the test board still feeds the portal                      |
| D7  | The check rides in the `tools` Vitest project (two scripts were added at H9, D30)              | Nothing shared with running builds                                          |
| D8  | The public ledger carries ids, results and builds; notes and screenshots stay private          | The repository is public and notes can name a site                          |
| D9  | A fixer never closes its own fix item; the founder's pass on a later build does                | The portal design's rule, kept                                              |
| D10 | Retest is driven by text hash, `covers` paths and fix commits                                  | Coarse, but it can only over-ask                                            |
| D11 | The confined-space draft ships with planned proofs only and belongs to that session afterwards | No file shared with the running build                                       |
| D12 | The overview shows build, batch, occasional failures and what is owed; nothing live            | Only what is true at build time                                             |

### The founder's

Decided on 29 Nov 2026 by the lead session under the founder's delegation, each as recommended. He may still change the look after seeing the mock-up.

| #   | Question                                                                                                                        | Decided                                                                                                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | Where the page lives: the private Artifact with the file as fallback, or a local page on the PC                                 | The private Artifact, with the same file from disk as fallback. The coordinator republishes after each landing.                                                                              |
| F2  | How a section is approved: an **Approve section** button on the page, or his word in chat                                       | An **Approve section** button, shown only when every step has an answer and none failed. His word in chat is recorded the same way.                                                          |
| F3  | What a run walks by default: every step, or only the steps that need his eye or his data, with the proven ones listed as proven | By default a run walks only the steps that need his eye or his data, with a switch to all. Approval then means: his steps answered, the rest proven. The run records which it was (`scope`). |
| F4  | The older stages of `docs/TESTING.md`: bring them into the hub, or leave them                                                   | They stay in `docs/TESTING.md`. A stage moves when its section comes into focus.                                                                                                             |
| F5  | A fail needs a note and a skip needs a reason before the run moves on                                                           | A fail needs a note and a skip needs a reason. One line is enough; the store contract refuses an answer without it.                                                                          |
| F6  | Whether testers get these sections later through the portal                                                                     | Later, through the portal. The section files can produce the portal's content file.                                                                                                          |

### Taken while building the contract (H0)

| #   | Decision                                                                                           | Why                                                                                                   |
| --- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| D13 | A section names its `prefix`, and every step id starts with it                                     | "Ids carry the section's prefix" becomes checkable, and ids stay unique across sections               |
| D14 | A verdict lists the step ids it `passed`, `skipped` and left `notRun`                              | "Accounts for every current step" is then a plain comparison, also for a verdict recorded per section |
| D15 | A run records its `scope` (`mine` or `all`), and a step answer can carry `a`, the answer to `asks` | F3 makes the two kinds of run differ; an open question needs somewhere to be answered                 |
| D16 | The results file is `quadrion-test-hub-results/1`, not the test board's `quadrion-test-results/1`  | Two different shapes must not share a format name                                                     |
| D17 | Every shape rejects a field it does not know                                                       | It is what keeps free text out of the ledger, and a typo in a field name is caught at once            |

### Taken at assembly (H8)

| #   | Decision                                                                                                                                                                                                           | Why                                                                                                                                                |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| D18 | A section state `archived` for testing that predates the hub. It names its `note`, may have no steps, is skipped by the check's rules, by the retest list and by `record.mjs`, and shows only under History        | The founder wants to see previous tests on the page; they must not turn into steps that are due or into a list somebody has to keep true           |
| D19 | The conditions of an old approval stay in the note the section points to; the ledger gets no text field                                                                                                            | D8 and D17 hold: the public ledger carries ids, results and builds only                                                                            |
| D20 | A missing label key is tolerated in a `building` section only (a warning, and `[key]` in bold on the page); in every other state the check fails and the build stops                                               | The confined-space draft uses keys that exist on its branch only; a handed-over section must print the app's real words                            |
| D21 | A run belongs to one build. A pass that sits only in the store, given on another build than the page's, is due until it is recorded and the page rebuilt                                                           | Only the build can compare the code under a step between two commits; an unrecorded pass on an older build would otherwise hide a retest           |
| D22 | A verdict counts from the start of its run, or of its day when it names none; the retest list and the page share that one rule                                                                                     | The two were built apart and ordered a verdict differently against an answer of the same day                                                       |
| D23 | A fix item is closed only by a pass on a later build than the failing one (git: the passing build holds the failing one and a commit more). A pass on the failing build keeps the item open and the step in Retest | D9 says the founder's pass on a later build closes a fix. A pass on the build the step failed on cannot have seen the fix                          |
| D24 | A section says in `demos` which commit introduced each demo project its steps need. On a build without that commit the step waits, with that reason, and takes no answer                                           | A demo that is not in the build yet is not a failure of the step. Said once per section because every step of a section tends to use the same demo |
| D25 | The page holds its fonts as data and loads nothing from elsewhere; the capabilities it uses are `db`, `assets` and `downloads` (not `user`: one person tests, and nothing on the page reads who is viewing)        | The Artifact rules, and a page that also opens from disk without a network                                                                         |

### Taken with the workflow (H9)

| #   | Decision                                                                                                                                                                                                                                                         | Why                                                                                                                                                                                                                   |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D26 | The section that comes next is on the overview before its list exists: a stub in state `building` with its `setup` group only. Vertical asset inspection is the first. The schema keeps "at least one group, at least one step" for every section that is tested | The founder sees what comes next. An empty section would need a second set of rules in the schema, the check and the page; the two setup steps are the smallest valid form, and every section starts with them anyway |
| D27 | `record.mjs --approve` refuses while a fix item is open whose step is not named in `--not-run`, whatever the last answer of that step (a pass or a skip on the failing build included); `--skipped` does not lift it                                             | The page holds its approval back there (D23); his word in chat must not be the easier way                                                                                                                             |
| D28 | `check.mjs` asks git for every commit in `demos`: an error from `ready`, a warning on a draft. Where git cannot say (a shallow clone, as on CI, or no checkout) the commits are skipped with one warning                                                         | A mistyped commit made its steps wait on every build and showed only on the page                                                                                                                                      |
| D29 | The overview strip is worded from the build facts by one function (`buildStanding` in `logic.mjs`): the branch by its name, "On local main, not pushed" only for `main` ahead of the pushed `main`, "On origin main" when they are the same commit               | The strip said "On local main, not pushed" on a page built from a feature branch                                                                                                                                      |
| D30 | Three scripts in `package.json`: `test-hub:check`, `test-hub:build` and `test-hub:page` (the generic build, then the browser run). No dependency was added, so the lockfile is as it was                                                                         | The commands are run by every session and by the coordinator after each landing                                                                                                                                       |

### Taken after the independent review

| #   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Why                                                                                                                                                                                                      |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D31 | A new verdict is seeded with what earlier verdicts passed or skipped, for every step without a later answer of a run. The answers of an approval's own run do not count as something new after it                                                                                                                                                                                                                                                                                                                             | A verdict recorded per section holds no answers: an approval on the page after it listed its passed steps as never run, and a verdict known from the ledger alone made the page offer the approval again |
| D32 | An approval in the store is final. The page reads the run documents before it writes, never writes a run document over an approved one, puts an answer given after a stored approval into a new run, takes nothing back out of an approved run, and reads the store again when its window comes back to the front. The rule is `reconcile` and `staleAgainst` in `logic.mjs`                                                                                                                                                  | A window left open, or a second device, still held the run as open and could write `verdict: null` over the approval, and new answers into the approved run                                              |
| D33 | The contract has a flag `reconstructed` on a run and on a verdict: required on a `backfill` verdict and its run, refused on any other verdict. The page prints "Reconstructed from notes" and a day without a time for them. A backfilled verdict lists a step as passed only where a note says so of that step; an archived section points at the note its steps came from; its build is the commit that records the result. The two setup steps that compare the commit with the page are not run in the backfilled ledgers | The backfill had given builds, times and passes per step that no note states. A flag is not free text, so D8 and D17 hold                                                                                |
| D34 | A fix item closes on a pass on another build when that build holds the failing one and a commit more, or when the failing commit is in no line of the passing build and the passing build holds the fix the item names, if it names one. Never on the same build, never on an older one. The fix commits are noted before the items are settled. This replaces the rule of D23                                                                                                                                                | A step that failed on the build of a feature branch could never close: the branch is rebased before it lands, so no later build holds the failing commit                                                 |
| D35 | `check.mjs` asks whether a commit in `demos` is in the history of the build, not whether git has it. A demo a step needs and `demos` does not name is an error in every state, and so is a ledger file without a section. This sharpens D24 and D28                                                                                                                                                                                                                                                                           | A commit of another branch, or one rebased away, existed and still made its steps wait on every build                                                                                                    |
| D36 | One order after a landing: record the results on a docs branch, land it through the queue (it takes a slot), then rebuild and republish                                                                                                                                                                                                                                                                                                                                                                                       | The page is built from the local `main` and must hold the ledger it shows; two documents gave two orders                                                                                                 |
| D37 | Every step is driven before the hand-over: an `eye` or `data` step has an `e2e`, `unit` or `run` proof beside its `eye` sentence, and a `run` proof names its build. An error at the gate and from `ready`, a warning in a section approved before the rule                                                                                                                                                                                                                                                                   | The workflow said "every step has a proof" and the check took the sentence that says why a person must look as that proof                                                                                |
| D38 | The card of a step shows an answer only when it stands and was given on the build of the page (`draftFor`). The step list still shows the old result                                                                                                                                                                                                                                                                                                                                                                          | A note typed under a fail of an older build was stored as a new fail of this build                                                                                                                       |
| D39 | Documents that do not hold the contract are counted in a notice, for the store and for the browser's own storage, and the copy this browser holds of a run or an answer is kept when the stored one is unsound                                                                                                                                                                                                                                                                                                                | They were dropped without a word, and a local run went with its unsound stored copy                                                                                                                      |
| D40 | A step added to an approved section sets the section back to `ready` in the same commit; the next approval on the page accounts for it. `verdict-steps` says so                                                                                                                                                                                                                                                                                                                                                               | The check refused the section and did not say how to go on                                                                                                                                               |
| D41 | `--private` without a folder reads `QUADRION_TEST_HUB_PRIVATE`, and no document of the repository spells the private folder of a PC                                                                                                                                                                                                                                                                                                                                                                                           | The path of the private folder had been written into the repository                                                                                                                                      |
| D42 | One column without tabs: sections and phase groups fold, a step opens in place, an answer keeps the step open and the page still, and **Next step** moves on only when he asks. `do` and `expect` may be lists; `was` keeps answers across a rewording of the same meaning                                                                                                                                                                                                                                                    | The founder found that a step he answered vanished (4 Dec 2026). The step-per-screen variant was not chosen                                                                                              |

## 12. Open points

- The Artifact store's size limits are not stated in the contract. The old board read up to 1000 documents per tester in one query; the hub's runs stay far below that, and old runs can be folded into the ledger.
- Whether `assets` and `downloads` are granted on the founder's account is only known at the first publish. Without them the page still works: notes without screenshots, and the store as the only way back.
- The tools version of a build is read from `python/pyproject.toml` (0.36.0 today, matching the pack). The implementation confirms that this is the number the app shows under **Processing tools**.
- `covers` paths are written by hand. A step with too narrow a list misses a retest. The section-level list is the default for that reason.
- In a shallow clone (CI) the commits in `demos` are not checked (D28, D35); a full clone checks them, and every session works in one.
- Fifteen `run` proofs of the two approved sections name no build, and three of their steps (the read of ADR 0013, the coverage file in a GIS program, the figures on a real tower) have no test or run that drives them. The check warns about each (D37); they are cleared when the step is next touched or run.
- Between the read of the run documents and the write that follows it another window can still approve the run (D32). The window is one round trip wide; the store has no transaction the page could use.
